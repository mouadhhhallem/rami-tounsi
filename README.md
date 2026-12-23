# Dar Rami — Tunisian Rami

Tunisian Rami at a Sidi Bou Said table on a Ramadan night: a redesigned
landing page and fixed 1440×900 game shell, the confirmed rules with a pure
JS engine, local 1-human + 3-bot play, and accountless online rooms served by
a small Rust + Axum WebSocket server.

```
.
├── index.html, site.css, site.js  landing page + interactive "can you open?" hand
├── assets/                        card atlas/CSS, self-hosted fonts, table art
├── engine/
│   ├── rami-engine.js             pure card/meld/solver/Farcha/settlement rules
│   ├── rami-table.js              pure round/turn adapter (state + intents)
│   └── rami-engine.test.js        node --test suite (47 tests)
├── app/
│   ├── index.html                 game shell (#hero, #stage, #fx-layer, #ghost-layer)
│   ├── config.js                  runtime config: wsUrl for online rooms on static hosting
│   ├── style.css                  night/door/lime/brass/date theme, cards, online UI
│   ├── game.js                    UI, local bots, drag/drop, audio, online client
│   ├── sound.js                   synthesized Web Audio cues
│   └── music.js                   YouTube IFrame API radio + café ambience
├── server/
│   ├── Cargo.toml                 dar-rami-server (Axum 0.7, tokio, serde, tower-http)
│   ├── src/main.rs                WS protocol, rooms, timers, bots, static files
│   ├── src/room.rs                room model, per-viewer rotation & sanitising
│   ├── src/rules/cards.rs         Rust port of the pure rules
│   ├── src/rules/table.rs         Rust port of the stateful round/turn rules
│   ├── src/rules/tests.rs         Rust rule tests (16 tests)
│   ├── online.test.mjs            multi-client WebSocket integration test
│   └── dev-server.mjs             dependency-free static server (no /ws)
├── Dockerfile                     one container: static game + /ws server
├── render.yaml                    Render Blueprint (free plan) for the Rust server
├── .nojekyll                      serve raw files on GitHub Pages
├── RULEBOOK.md                    every rule: confirmed / implemented / questions
├── ARCHITECTURE.md                project assessment + online server architecture
└── package.json
```

## Play locally

```
npm start
```

Open http://127.0.0.1:4174/ (landing page) or
http://127.0.0.1:4174/app/ in a browser. No install step and no dependencies
(Node 18+); the server is only needed because the app loads ES modules and
shared assets.

Local play is one human against Sinek, Am Salah and Khalti Zohra: choose a
target (601, 1001, 1201, 1501), vote frich in every round, then drag and drop.
The table is a fixed 1440×900 landscape frame scaled to fit. Rules include
Man3a 71 then value+1 (Settings: thinking time 10–120 s, opening Man3a 30–150,
frich every round on/off, Ser9a stealing mode), draw to 15 cards before
throwing, laying or Farcha, one Joker per meld, melds extended only in their
canonical place (5-6-Joker takes 4, 7 or 8; nothing after a high Ace), Farcha
from 15 cards, taking the latest thrown card only when it opens Man3a or closes
Farcha, Deuxième locks with a table badge, el carta reshuffle from the pile,
per-player visible melds that any opened player can add to, leftover Joker
gifts, Kaf scoring and X marks. Number cards use clean SVG faces with the
right pip count (assets/cardface.js); J, Q, K and Jokers use the atlas. A turn
clock auto-draws if needed and throws a random normal card. Ser9a mode (local)
adds stealing from el carta, the thrown pile or a neighbour at any time (hands
14 → 15 → 16), giving cards to a neighbour, out-of-turn throws only after a
steal from el carta, a 1 ms steal flight per source, and private neighbour
chat with /Name. Sound is synthesized in
the browser and the house radio loads the Ramadan playlist and café ambience
through the official YouTube IFrame API (with a skip vote and an offline
fallback).

## Play online (2–4 humans, bots fill empty seats)

The Rust server serves the same files plus the WebSocket endpoint `/ws` and
`/api/health`.

```
npm run server
```

or build once and run the binary:

```
npm run build:server
server/target/release/dar-rami-server.exe
```

Defaults to port **4175** (`PORT=8080` overrides; `RAMI_STATIC=/path` overrides
the served directory). Open http://127.0.0.1:4175/ and choose **Open an online
table**, or go straight to http://127.0.0.1:4175/app/?new=1.

1. Enter a display name; the server creates a four-character room code and a private
   seat token. The waiting room shows the shareable link
   `http(s)://host/app/?room=CODE` and a Copy button.
2. Friends open the link (or enter the code under **Join with a room code**).
   They enter a name and are seated in the waiting room — no account.
3. The host picks the target and presses **Start the match**. Empty seats
   become house bots (2 humans + 2 bots, 3 humans + 1 bot, or 4 humans). A
   fifth visitor or a late joiner watches as a spectator with every hand
   hidden.
4. The server is authoritative: it rotates each viewer's table so their seat
   is bottom, hides other hands and el carta, runs turn/frich/Joker timers,
   plays bot turns, validates every action, and replays sounds/animations via
   per-viewer events. Reconnecting with the same browser session token takes
   the seat back; a player who leaves an in-progress match is replaced by a
   bot. Rooms are in memory and cleaned up when idle.

`server/dev-server.mjs` (`npm start`) is a static-only dev server on port 4174
and does not proxy WebSocket; use the Rust server for online play.

### Building the Rust server

Install Rust (stable) and build from `server/`:

```
cargo test
cargo build --release
```

On Windows with the `x86_64-pc-windows-gnu` toolchain, put a MinGW-w64
`bin` directory (for example WinLibs) together with `%USERPROFILE%\.cargo\bin`
on `PATH` so `dlltool.exe`/`as.exe`/the linker resolve.

## Publish the static game on GitHub Pages

GitHub Pages only serves static files. That is enough for the landing page and
**solo play** (1 human + 3 house bots), which need no server at all. Online
rooms need the Rust WebSocket server below.

1. Push this repository to GitHub (for example `rami-tounsi`).
2. In the repository open **Settings → Pages → Source: Deploy from a branch**,
   choose branch `main` and folder `/ (root)`, then **Save**.
3. The site appears at `https://<user>.github.io/<repo>/` and the game at
   `https://<user>.github.io/<repo>/app/`. `.nojekyll` is included and every
   path is relative, so the subpath works.
4. Solo play works immediately. To enable **online rooms** from the Pages
   copy, deploy the Rust server (next section), then put its address in
   `app/config.js`:

   ```js
   window.RAMI_CONFIG = { wsUrl: 'wss://dar-rami.onrender.com' };
   ```

   Commit and push again. The client appends `/ws` if needed, upgrades to
   `wss://` on https pages, and the invite link stays on your Pages URL
   (`https://<user>.github.io/<repo>/app/?room=CODE`).

## Host the Rust server online (Vercel is not needed)

Static hosts such as GitHub Pages cannot run WebSockets, and **Vercel is not a
fit for this server**: Vercel Functions are short-lived request handlers that
do not hold persistent WebSocket connections or keep in-memory rooms between
requests, and they do not run the Rust binary. Use a host that runs a
long-lived container with WebSocket support:

- **Render** — this repo includes `Dockerfile` and `render.yaml`. In the Render
  dashboard choose **New + → Blueprint**, pick this repo and deploy. The server
  reads Render's `PORT`, health-checks at `/api/health`, and serves the game at
  its own root. The free plan sleeps after ~15 minutes idle, so the first
  visitor waits for a cold start (ping `/api/health` periodically to keep it
  warm, or use a paid instance).
- **Railway / Koyeb / Fly.io** — deploy this repo with the included
  `Dockerfile` (container listens on `PORT`, default `8080`; health check
  `/api/health`).
- **Any VPS with Docker**:
  `docker build -t dar-rami . && docker run -p 8080:8080 dar-rami`.
- **Just for tonight** — run `npm run server` on your PC and expose port 4175
  with a tunnel (for example `cloudflared tunnel --url http://127.0.0.1:4175`),
  then put the `wss://…` address in `app/config.js` (the tunnel also serves the
  static game, so that URL alone can be shared too).

Once the Rust server is deployed it serves both the static game and `/ws` from
the same origin, so you can also share `https://<service>/app/` directly and
leave `wsUrl` empty. The split setup (GitHub Pages + remote server) is only
needed if you want friends to open your `github.io` link.

## Tests

```
npm test                       # JS engine + adapter: 47 tests
npm run test:server            # Rust rules: 16 tests
```

For the online integration test, start the server on port 4175 first
(`npm run server`) and then:

```
npm run test:online            # multi-client WS test (Node 22+ built-in WebSocket)
```

It exercises 2/3/4-human rooms, bot fill, frich, draw/throw sync, hand
privacy, token reconnect, spectators, reactions and error cases.

## Docs

- `RULEBOOK.md` — confirmed rules and where each is implemented/tested.
- `ARCHITECTURE.md` — original assessment plus the online server/client design
  and WebSocket protocol.
