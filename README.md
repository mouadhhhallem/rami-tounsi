# Tunisian Rami — project

Extraction of the two existing "Rami el Houma" HTML game files, the confirmed
rulebook, a tested rule engine, and a local portrait prototype (1 human + 3 bots).

```
D:/TunisianRami
├── original/
│   ├── Rami_el_Houma_v1_portrait.html     existing file, portrait
│   └── Rami_el_Houma_Landscape_v2.html    existing file, landscape + polish
├── assets/
│   ├── cards-spritesheet.jpeg             extracted from the HTML files (1232x1280 atlas)
│   ├── tapis-mat.jpeg                     extracted from the HTML files (Bondin tapis)
│   └── reference/                         the 3 supplied reference images
├── engine/
│   ├── rami-engine.js                     confirmed rules (pure functions)
│   └── rami-engine.test.js                automated tests (node --test)
├── app/
│   ├── index.html                         portrait prototype
│   ├── style.css
│   └── game.js                            1 human + 3 bots, cards from assets/
├── server/
│   └── dev-server.mjs                     static server (no dependency)
├── RULEBOOK.md                            every rule: confirmed / unconfirmed / questions
├── ARCHITECTURE.md                        phase 1 report of the existing project
└── package.json
```

## Play the prototype

In `D:/TunisianRami`:

```
npm start
```

Then open http://127.0.0.1:4173/app/ in a browser (use a narrow portrait window or a
phone). It needs a server because the app loads ES modules and `assets/` files.
The old HTML files used huge inline base64 images on every card; the prototype uses one
image file instead, so cards show correctly.

Prototype scope: target vote, frich vote on round 1 (45 s), deal 15/14/14/14, El Jarey
throws first, draw only from el carta, Man3a 71 then value+1 with a pure trise, Farcha
from 14 cards with leftover Jokers (+100 to one player / +50 each in the centre), score
100 for not opened and Kaf sum for opened, X marks, next round and match end. Local play
only (no online server, no profiles, no leaderboard yet).

## Run the rule tests

```
npm test
```

No dependencies are needed (Node 18+).
