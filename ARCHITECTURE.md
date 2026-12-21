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
