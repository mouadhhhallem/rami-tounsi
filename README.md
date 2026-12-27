# Tunisian Rami

Tunisian Rami at a Sidi Bou Said table on a Ramadan night: a redesigned landing
page and a full-viewport game table, the confirmed rules with a pure JS engine,
local 1-human + 3-bot play, and accountless online rooms (2–4 humans, bots fill
empty seats, spectators) served by a small Rust + Axum WebSocket server.

```
.
├── index.html, site.css, site.js  landing page + interactive "can you open?" hand
├── assets/                        card atlas/CSS, SVG number faces, fonts, table art
├── engine/
│   ├── rami-engine.js             pure card/meld/solver/Farcha/settlement rules
│   ├── rami-table.js              pure round/turn adapter (state + intents + Ser9a)
│   └── rami-engine.test.js        node --test suite (51 tests)
├── app/
│   ├── index.html                 game shell (#hero, #stage, #fx-layer, #ghost-layer)
│   ├── config.js                  runtime config: wsUrl for online rooms on static hosting
│   ├── style.css                  night/door/lime/brass/date theme, cards, online UI
│   ├── game.js                    UI, local bots, drag/drop, audio, online client
│   ├── sound.js                   synthesized Web Audio cues
│   └── music.js                   YouTube IFrame API radio + café ambience
├── server/
│   ├── Cargo.toml                 tunisian-rami-server (Axum 0.7, tokio, serde, tower-http)
│   ├── src/main.rs                WS protocol, rooms, timers, bots, static files
│   ├── src/room.rs                room model, per-viewer rotation & sanitising
│   ├── src/rules/cards.rs         Rust port of the pure rules
│   ├── src/rules/table.rs         Rust port of the stateful round/turn rules
│   ├── src/rules/tests.rs         Rust rule tests (24 tests)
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

Open http://127.0.0.1:4173/ (landing page) or
http://127.0.0.1:4173/app/ in a browser. No install step and no dependencies
(Node 18+); the server is only needed because the app loads ES modules and
shared assets.

## Developer tools

Open the local game page and choose **Dev tools** at the top right, or press
Ctrl+Shift+D. The Layout tab adjusts Man3a cards, opponent fans and your hand.
Visuals provides a click editor, panel controls and settings export/import.
Changes are saved in that browser. **Auto-save to project** also writes changes
to `app/table-design.css` and `app/table-design.js` after editing. Turn it off
to save manually with **Save to project code**. Commit those files to publish
the design. Developer tools are unavailable on the
production site. To use another port, run `node server/dev-server.mjs 4297`
and open http://127.0.0.1:4297/app/.

Local play is one human against Sinek, Am Salah and Khalti Zohra: pick a target
(601, 1001, 1201, 1501), vote frich, then drag and drop. The table scales to fill
the viewport. Rules: Man3a 71 by default then value+1 (resets each round), draw to
15 before laying, throwing or closing Farcha, one Joker per meld, melds extended
only in their canonical place (5-6-Joker takes 4, 7 or 8; nothing after a high
Ace), taking the latest thrown card only when it opens Man3a or closes Farcha,
Deuxième locks with a table badge, the deck reshuffle from the pile, per-player
visible melds that any opened player can add to, centre placement +50 repeatable
only when the cards fit a meld (closing throws are never penalised), Farcha from
a 15-card hand with partial lay-down, leftover Joker gifts (+100 to one opponent
or +50 each in the centre), Kaf scoring and X marks. A turn clock auto-draws if
needed and throws a random normal card. Openings and melds stay visible in front
of each player, including Khalti Zohra's melds beside the chat dock.

Settings (main menu or pause): thinking time 10–120 s (default 45), opening
Man3a 30–150 (default 71), Frich vote every round on/off (default on; off starts
play straight away), and Ser9a stealing mode. Ser9a is optional: hand cap 18
normal / 19 El Jarey; on your turn you may steal from the deck, the thrown pile
or a neighbour instead of drawing (once; it counts as the draw, so you can lay,
throw or close Farcha right away); out of turn you get one steal per round; you
throw only on your own turn — no free-for-all take/throw. Private Direct chat is
neighbour-only (right or left) and supports card asks: the asked player drags
the matching card to the asker or presses Show card, it floats "in the air" in
front of the asker, and the asker accepts (Give it to me) or declines / the giver
takes it back. Give All hands over all matching copies up to the cap. Bots reply
honestly in private chat, show a matching card in the air and hand over a card
on `give 7♥` / `give random`. Vote-to-kick is for offline bot games only: one
click kicks immediately, never twice, and the last remaining opponent cannot be
kicked. Number cards use clean SVG faces (`assets/cardface.js`); J, Q, K and
Jokers use the external atlas `assets/cards-spritesheet.jpeg`. Sound is
synthesized in the browser and the house radio loads the Ramadan playlist and
café ambience through the official YouTube IFrame API (with an offline fallback).

## Play online (2–4 humans, bots fill empty seats)

The Rust server serves the same files plus the WebSocket endpoint `/ws` and
`/api/health`.

```
npm run server
```

or build once and run the binary:

```
npm run build:server
server/target/release/tunisian-rami-server.exe
```

Defaults to port **4175** (`PORT=8080` overrides; `RAMI_STATIC=/path` overrides
the served directory). Open http://127.0.0.1:4175/ and choose **Open an online
table**, or go straight to http://127.0.0.1:4175/app/?new=1. Local pages always
use the same-origin `/ws`, even though `app/config.js` points static hosting at
the deployed Render server.

1. Enter a display name; the server creates a four-character room code and a private
   seat token. The waiting room shows the shareable link
   `http(s)://host/app/?room=CODE` and a Copy button.
2. Friends open the link (or enter the code under **Join with a room code**).
   They enter a name and are seated in the waiting room — no account.
3. The host picks the target, thinking time, opening Man3a, frich-every-round and
   Ser9a mode, then presses **Start the match**. Empty seats become house bots
   (2 humans + 2 bots, 3 humans + 1 bot, or 4 humans). A fifth visitor or a late
   joiner watches as a spectator with every hand hidden.
4. The server is authoritative: it rotates each viewer's table so their seat
   is bottom, hides other hands and the deck, runs turn/frich/Joker timers,
   plays bot turns, validates every action, and replays sounds/animations via
   per-viewer events. In Ser9a rooms, private Direct chat is neighbour-only,
   card questions create one private ask, cards can be shown in the air and
   handed over, and bots answer/give privately. Vote-to-kick is refused online
   (`kick_bots_only`). Reconnecting with the same browser session token takes the
   seat back; a player who leaves an in-progress match is replaced by a bot.
   Rooms are in memory and cleaned up when idle.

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

   The checked-in config currently points at
   `wss://rami-tounsi-6xnm.onrender.com`. Commit and push again after changing it.
   The client appends `/ws` if needed, upgrades to `wss://` on https pages, and
   the invite link stays on your Pages URL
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
  warm, or use a paid instance). Push or manually redeploy after changes to the
  server or app.
- **Railway / Koyeb / Fly.io** — deploy this repo with the included
  `Dockerfile` (container listens on `PORT`, default `8080`; health check
  `/api/health`).
- **Any VPS with Docker**:
  `docker build -t tunisian-rami . && docker run -p 8080:8080 tunisian-rami`.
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
npm test                       # JS engine + adapter: 51 tests
npm run test:server            # Rust rules: 24 tests
```

For the online integration test, start the server on port 4175 first
(`npm run server`) and then:

```
npm run test:online            # multi-client WS test (Node 22+ built-in WebSocket)
```

It exercises 2/3/4-human rooms, bot fill, frich, draw/throw sync, centre
penalty, hand privacy, token reconnect, spectators, reactions, error cases,
chat rotation/history, online settings and clocks, private neighbour whispers,
bot replies/gives, and 4-human Ser9a: steal limits, no out-of-turn throws,
kick off, give/give_all neighbour checks, ask/show-in-air/accept/decline,
duplicate-ask prevention and Deuxième.

## Docs

- `RULEBOOK.md` — confirmed rules and where each is implemented/tested.
- `ARCHITECTURE.md` — original assessment plus the online server/client design
  and WebSocket protocol.
