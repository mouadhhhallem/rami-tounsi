# TUNISIAN RAMI — RULEBOOK

Extracted from the two existing game files and completed with the owner's answers
(2026-12-21), then updated for the current table rules and builds (2026-12-23/25):

- **v1** = `original/Rami_el_Houma_v1_portrait.html` (portrait, 1 human + 3 bots)
- **v2** = `original/Rami_el_Houma_Landscape_v2.html` (landscape layout + polish, 1 human + 3 bots)
- **Owner** = answers given in the chat by the owner of the rules.
- **Current build** = `app/` (UI), `engine/` (JS rules), `server/` (Rust WebSocket server).

Legend:

- **[C]** = confirmed by the owner. These are the rules to implement.
- **[X]** = found in the existing code or current implementation. Not confirmed by the owner. Not a rule yet.
- **[Q]** = unconfirmed / missing. Asked to the owner, answer pending.
- **[T]** = covered by an automated test in `engine/rami-engine.test.js` (JS) and/or `server/src/rules/tests.rs` (Rust).

The JS engine implements the [C] rules and the current table updates; the Rust
server mirrors the same rules for online rooms.

---

## 1. Cards (Karta) — [C][T]

- Deck = 108 cards: 2 copies of each of the 52 standard cards + 4 Jokers.
- Ranks: A, 2, 3, 4, 5, 6, 7, 8, 9, 10, J, Q, K. Suits: hearts, diamonds, clubs, spades.
- Card values:
  - **Kaf / set / Ace high: A = 10, 10/J/Q/K = 10, 2..9 = face value.** (The owner
    changed the old code value A = 11: "A can be 10 or 1 ... in the score they all
    count 10, J=10 etc, but the A in A23 = 1".)
  - **Run with the Ace low (A-2-3): the Ace counts 1.** [C][T]
  - **Joker in the Kaf = 20.** [C][T]
  - **Joker in a meld counts the card it replaces.** [C][T]
- Card faces: the current UI uses clean SVG faces for number cards
  (`assets/cardface.js`, `assets/cards.css`) and the external atlas
  `assets/cards-spritesheet.jpeg` (1232 x 1280, 6 rows x 10 columns) for J, Q, K and
  Jokers. The atlas has one extra 7♦ slot (index 19, a duplicate cell) that is skipped
  with `+ (k >= 19)`.
- Card back: Bondin reference in `assets/reference/card-back-bondin.webp`.

## 2. Players and seats — [C][X]

- Exactly 4 players.
- Seats: bottom = seat 0 (local player), right = seat 1, top = seat 2, left = seat 3.
- Turn order: 0 -> 1 -> 2 -> 3 -> 0. The next player is the player on the right.
- Local names: You (seat 0), Sinek (seat 1), Am Salah (seat 2), Khalti Zohra (seat 3).
- Local play is 1 human + 3 house bots. Online play is 2–4 humans with house bots
  filling empty seats; a fifth or later visitor watches as a spectator.

## 3. El Jarey and dealing — [C][T]

- **El Jarey** = the player who deals the round. He gives **himself 3 cards first**,
  then 2-card batches around the table until he has **15 cards** and each other player
  has **14 cards**. 57 cards are dealt; **51 cards stay in el carta** (the stock).
- **El Jarey plays first: he throws one card before drawing.** He now has 14 cards.
- **The player to his right takes one card from el carta (the stock) and throws one card.**
  Then the next player, and so on.
- The Jarey moves to the next seat each round: `(dealer + 1) % 4` [X][T]. A cancelled
  frich deal also moves the dealer to the next seat and deals again without a second
  frich vote.

## 4. Turn structure — [C][T]

- Normal turn: **draw 1 card from el carta** -> lay melds / add to table melds (optional)
  -> **throw exactly one normal card**. On an ordinary turn you must draw before you
  throw, lay melds or close with Farcha: **draw to 15 first** (the old 14-card Farcha is
  gone). El Jarey's first throw is the exception.
- The thrown card is never a Joker. A Joker is never the closing card either.
- **Latest thrown card for Man3a / Farcha:** before drawing, the player may take the
  **latest card thrown on the table** (the top card of the pile) instead of drawing from
  el carta, **only** when that card lets him immediately declare Man3a or Farcha. The
  hand grows to 15 cards and the turn continues normally (lay melds and/or close with one
  normal card). The pile is not a general draw source: there is no ordinary discard-pile
  draw. [C][T]
- **Deuxième:** if the thrower still holds an identical card (same rank and suit — e.g. a
  second J♥ after throwing J♥), he announces **deuxième**. The next player cannot take
  that thrown card for Man3a or Farcha; he draws from el carta as usual. The lock is
  cleared by the next throw (a new pile card) or when the pile is reshuffled. [C][T]
- Thrown cards otherwise stay in the pile. **When el carta is empty, the cards in the
  centre pile are taken, shuffled and made the new el carta that players draw from; the
  Deuxième lock is cleared by that reshuffle.** If both el carta and the pile are empty
  there is nothing to draw. [C][T]
- A player who has opened (Man3a) may add cards to **any** table meld of **any** player
  who opened, as long as the player adding has opened too. **Every opened player's melds
  are shown in front of that player** so every card laid is visible and reachable as a
  drop target. [C]
- **The centre is for throwing only:** if cards dropped in the middle could be placed on
  a table meld (or form a meld), the placement is refused and the cards return to the
  hand, and the seat takes an immediate **+50** score penalty. Each attempt costs another
  +50 (repeatable), the turn and drawn state are kept, and the player must still throw a
  card to end the turn. A card that fits no meld is just thrown normally. Throwing your
  last normal card to close the round is a normal throw and never takes the +50. [C][T]
- **Timeout (house clock):** if a player does not act in time (45 s by default, set in
  Settings while local or by the host online), the table draws from el carta for him if
  his turn still needs a draw, then throws a random normal card (never a Joker and never
  the smart bot choice). [C]
- **Ser9a mode (optional)** changes steals/draw and chat; see section 12. Throwing is
  still only on your own turn, and a full 18/19-card Ser9a hand plays without drawing.

## 5. Melds (Bakou) — [C][T]

A meld is 3 or more cards laid face up on the Tapis.

- **Trise (tierce / run)**: 3 or more cards of the same suit in a row:
  5♥ 6♥ 7♥, A♥ 2♥ 3♥, Q♠ K♠ A♠, 1-2-3-...-K. [C]
- **Brelan / carré (set)**: 3 or 4 cards of the same rank, in different suits. [C][X]
- **Ace** is before the 2 (A-2-3, counts 1) or after the K (Q-K-A, counts 10).
  K-A-2 is refused. An Ace only ends a run when it is the natural last card
  (10-J-Q-K-A) and never sits after a Joker. [C]
- **Display order of a meld:** a Joker sits inside its consecutive run at the missing
  rank (J-Joker-K, 10-Joker-Q, Joker-K-A is refused), and a run is shown in order
  A-2-3 … or … 10-J-Q-K-A. The engine's `orderMeldCards` is the single source for every
  displayed meld. [C][T]
- **Jokers (owner rule, 2026-12-23): at most ONE Joker per meld.** Two Jokers in one
  meld do not count and are refused; a meld needs at least one natural card. A Joker
  fills the one missing card in a run or the one missing suit in a set and counts the
  card it replaces. [C][T]
- **Canonical extension (`canExtendMeld`):** a meld has one reading only, so cards are
  added only in their canonical place. On 5-6-Joker (the Joker is 7): 4 goes before 5,
  7 takes the Joker's seat, 8 goes after the Joker. No card goes after a high Ace: on
  J-Q-K-A nothing can be added, and no Joker goes after the Ace. [C][T]
- **Opening (Man3a or Farcha) must contain at least one pure trise: a run with no Joker.** [C]
- Value of a run = sum of its cards (A low = 1, J/Q/K = 10, Joker = replaced card).
  Value of a set = number of cards x rank value (Joker = rank value).
- The longest run is 13 cards (A..K). [C][T]

## 6. Opening — Man3a — [C][T]

- First Man3a of a round: **at least 71 points** by default; the local/online opening
  Man3a setting can choose 30–150.
- **Next Man3a = value laid + 1**: after an opening with 85, the next requirement is 86.
  The old v2 rule (+1 on the requirement, 71 -> 72) is dropped.
- Opening melds must include **at least one pure trise** (no Joker).
- A Man3a player must keep at least one card in his hand after laying. [C]
- After opening, the player may lay more melds and add cards to table melds, now and in
  later turns.
- **Each new round resets the opening score** to the match's opening setting (71 by
  default), not the previous round's last requirement. [X][T]

## 7. Farcha (closing the round) — [C][T]

- **Farcha = put melds on the table, then close with one normal card (never a Joker).**
  "It doesn't matter which melds."
- **Farcha needs no Man3a first.** A player whose 15-card hand can close may lay his
  melds without having opened (no 71-point minimum) and then throw the closing card. The
  melds still need at least one pure trise. [C]
- **Draw to 15 first:** Farcha is played from a 15-card hand, after drawing from el carta,
  taking the latest thrown card when it lets you close, or stealing on your own turn in
  Ser9a. A 14-card hand cannot lay Farcha melds or close before drawing. With leftover
  Jokers: e.g. 11 cards in melds + 1 closing card + 2 leftover Jokers (15 cards total). [C][T]
- **Partial lay-down:** the Farcha melds may be laid one complete meld at a time (whole
  groups), keeping the closing card and any leftover Jokers in hand. A single dragged
  card lays the whole remaining plan. Once the first Farcha meld is laid, the closing
  card is reserved: the player must lay the remaining Farcha melds before throwing it,
  and cannot throw a different card. [C][T]
- **Taking the latest thrown card to Farcha:** if the top thrown card completes a
  Farcha hand, the player may take it instead of drawing from el carta. The resulting
  15-card hand lays 14 cards in melds and closes with the last normal card. [C][T]
- Leftover cards can only be Jokers. A Joker is never the closing card and is never
  thrown to the pile. [C]
- The winner scores **0 points**. [C]
- A player who did not open scores **100**. [C]
- A player who opened scores **the sum of the cards left in his Kaf**: 2..9 = face value,
  10/J/Q/K = 10, A = 10, Joker = 20. [C][T]
- **End of the round lay-off:** when the round closes, every other player's leftover cards
  that fit a table meld are laid off automatically (each player keeps at least one card).
  These lay-offs are **silent and hidden**: a rival's lay-off is not revealed unless that
  player is the Farcha winner. An unopened hand still counts 100. [C][T]

## 8. Leftover Jokers when closing — [C][T]

- Each leftover Joker of the winner (in his Kaf at the moment of Farcha) is either:
  - **given to one opponent: +100 for that opponent**, or
  - **put in the centre: +50 for each opponent** (the three other players).
- Example: 2 Jokers given to one player = +200 for him. 2 Jokers in the centre = +100
  for each opponent.
- The winner stays at 0. [Owner 2026-12-23, resolving Q-1]
- Gift total cannot be more than the leftover Jokers. [C]

## 9. Frich (vote to cancel the deal) — [C][T]

- **After every deal** (all players have seen their cards, 45-second countdown), the
  players vote **frich** or **no**. Bots vote automatically.
- **If one player says no, the game is played.** If all 4 say frich, the deal is
  cancelled: the cards are shuffled and dealt again with the next player as dealer, the
  round number stays the same, and there is no second frich vote for that deal.
- The local setting **Frich vote every round** is on by default. Turned off, the frich
  vote is skipped and play starts straight after the deal. The online host can set the
  same room option before the deal.
- The target (601/1001/1201/1501) is chosen before play starts: in local play with the
  target picker, online by the host in the waiting room. `resolveTarget` remains in the
  engine for the original four-player vote.

## 10. Target and match — [C][X][T]

- Target choices: **601, 1001, 1201, 1501**.
- **The lowest score always wins**; then the next lower, etc. `matchChampion` returns
  the lowest seat index on a tie.
- **The match ends when at least one score reaches or passes the target** (`>=`). [X][T]
- 1 X = 100 points: display = `floor(score / 100)` X marks. [C][T]

## 11. Score example

- Winner (Farcha): 0.
- Opened player with 10♥, 5♦ left: 15 points.
- Opened player with A♣ left: 10 points (A = 10).
- Player who did not open: 100 points.
- Winner gives his 1 leftover Joker to player 2: player 2 gets +100.

---

## 12. Ser9a mode, chat, show-card and vote-to-kick — [C][X][T]

### Ser9a stealing mode (optional)

- Turned on in local **Settings** or by the online host before the deal. Off in normal
  Rami.
- **Hand caps:** 18 cards for a normal player, **19 for El Jarey** (the dealer). A hand
  at its cap cannot draw or steal; it may lay melds or throw without drawing. Giving
  cards never pushes a hand past its cap.
- **Steal sources:** top of el carta, top of the thrown pile, or a random card from the
  **neighbour on your right or left**. The opposite player is never a steal target.
- **On your own turn:** you may steal once **instead of drawing** (not on El Jarey's
  opening throw, not after Farcha melds are laid). That steal counts as the turn's draw:
  the turn does not move and you may lay, throw or close Farcha right away.
- **Out of turn:** you get **one steal per round**, from el carta, the pile or a
  neighbour (if you have not yet drawn that turn, hand not full, etc.). An out-of-turn
  steal adds the card to your hand and **never moves the turn**.
- **Throwing is strictly only on your own turn.** A steal never allows an out-of-turn
  throw. `ser9aThrow` / the server's `ser9a-throw` refuse `not_your_turn`, and the UI
  offers no free-for-all take/throw.
- **Giving:** a player may give one card, or all matching copies (`give_all`), only to a
  neighbour (right or left). The recipient's hand cap is enforced.
- **Kicked players** cannot steal, give, ask, show or throw and are skipped in turn order.

### Dual chat and private neighbour whispers

- The chat dock has two tabs: **Table (4)** and **Direct**. No `/name` prefix is needed.
- **Table** messages go to all seats and spectators (spectators can also send table
  chat). **Direct** messages go only to the sender and target.
- In Ser9a mode **Direct is neighbour-only** (right or left seat). The opposite seat is
  refused with `not_neighbor` in local play, on the server and over WebSocket. Outside
  Ser9a, Direct can target any of the other three seats.
- Typing a card such as `7♥`, `Q♠`, `7 of hearts` or `7h` in Direct in Ser9a asks the
  neighbour for that card. The server creates exactly one private ask for both players;
  the client does not send a second ask. Whispers are stored in room history for the two
  participants.

### Showing the asked card in the air

- When asked for a card, the target sees a private ask banner (and may drag the matching
  card to the asker's name plate or press **Show card**).
- The matching card then **floats in the air in front of the asker** — it has not been
  transferred yet. The asker chooses **Give it to me** (the server runs `ser9a_give_all`
  up to the hand cap and slides the card out of the air) or **No thanks / Close** (the
  card flies back). The target may drag the floating card back or press **Take back**
  before the asker accepts.
- In local bot games the bot's matching card automatically floats in the air with
  **Give it to me / No thanks**.
- **Bot whispers:** house bots answer direct messages honestly in Ser9a. A card question
  gets a yes/no reply, and a matching card is shown in the air; `give 7♥` or
  `give random` asks a bot to hand over a card (subject to the cap). Replies are stored
  privately before the state is committed.

### Vote-to-kick (bots-only)

- Available **only in offline bot games**. One click immediately kicks the target; you
  cannot vote twice for the same player.
- Kicking the last remaining opponent is refused, so the human never ends up playing
  alone with no turn order. Kicked seats are skipped and their chips show the kicked
  state; melds remain visible.
- **Online rooms never allow vote-kick:** the server's `vote_kick` / `vote-kick` action
  always returns the `kick_bots_only` error.

### Settings, pause and presentation

- **Local Settings** (saved in `localStorage`): thinking time 10–120 s (default 45 s),
  Man3a opening score 30–150 (default 71), Frich vote every round on/off, Ser9a stealing
  mode off/on. Online the host sets the same options for the room before starting.
- **Presentation:** the table scales to fill the viewport instead of a fixed 1440×900
  frame. Every opened player's melds (including Khalti Zohra's) stay visible beside the
  panels after Man3a; the chat dock does not cover her chip or melds. No helper/status
  strips or cream staging tray. Fullscreen, sound toggle and the café radio are in the
  table controls/pause menu.
- **Audio:** synthesized Web Audio cues in `app/sound.js`; Ramadan playlist and café
  ambience through the YouTube IFrame API with an offline fallback (`app/music.js`).

## 13. Rule status

### CONFIRMED RULES (owner)

- 108 cards = 2 copies of 52 + 4 Jokers; 4 players. Local 1 human + 3 bots; online
  2–4 humans with bot fill and spectators.
- El Jarey gives himself 3 cards first, then 2-card batches: 15 for him, 14 for each
  other player; he throws one card first, then the player on his right draws from el carta.
- Draw to 15 first: no throw, meld or Farcha from 14 cards before drawing (or taking the
  latest thrown card only when it opens Man3a or closes Farcha). El Jarey throws first.
- Latest thrown card: on his turn, before drawing from el carta, a player may take the top
  thrown card only if it lets him immediately lay Man3a or declare Farcha (hand becomes
  15 cards). Otherwise there is no discard-pile draw.
- **Timeout (45 s default):** the table draws from el carta for him if his turn still
  needs a draw, then throws a random normal card (never a Joker and never the smart bot
  choice).
- **Deuxième:** throwing one copy while still holding an identical card (rank + suit)
  locks that thrown card for the next player's Man3a/Farcha take.
- **El carta at 0:** the centre pile is reshuffled into a fresh el carta on the next
  draw; the Deuxième lock resets.
- **Visible melds:** every opened player's melds are displayed in front of their seat;
  any opened player can add to any opened player's melds.
- Card values: A = 10 except in A-2-3 (Ace low = 1); 10/J/Q/K = 10; Joker in Kaf = 20;
  Joker in a meld = the card it replaces.
- Melds: runs 3+ same suit in a row (Ace low or high, never K-A-2); sets 3 or 4 cards;
  **one Joker per meld at most**; only canonical extensions (5-6-Joker takes 4, 7 or 8;
  nothing after a high Ace).
- Opening (Man3a) needs at least one pure trise (a run with no Joker).
- First Man3a = 71 by default (30–150 setting); next Man3a = value laid + 1 (85 -> 86);
  resets each round to the opening score. A Man3a player keeps at least one card in hand.
- Farcha: lay melds from a 15-card hand, close with a normal card; no minimum; pure trise
  needed; winner 0; leftover Jokers only; partial lay-down allowed with the closing card
  reserved.
- Leftover Jokers: +100 per Joker to one opponent, or +50 per Joker to each opponent in
  the centre; the winner stays at 0.
- Score: opened = Kaf sum; not opened = 100; 1 X = 100; lowest total wins; match ends at
  `>= target`.
- End-of-round lay-off: everyone's fitting leftover cards are laid off silently; a
  rival's lay-off is only revealed if they win. Unopened hands still count 100.
- A placement attempted in the centre is refused (+50 each attempt, repeatable) and the
  turn stays; only throwing puts cards in the centre; closing throws never take the +50.
- Meld display: Joker inside its run, Ace only at a natural run end (A-2-3 or 10-J-Q-K-A).
- Frich vote every round by default, 45 s countdown, all four yes cancels the deal,
  next dealer redeals without a second vote; setting can turn the frich vote off.
- Targets: 601, 1001, 1201, 1501.
- Ser9a: hand caps 18 normal / 19 El Jarey; own-turn steal counts as the draw (once);
  one out-of-turn steal per round; throwing only on your own turn; neighbour-only
  steal/give/ask/show/private chat; show-card-in-air flow with accept/decline/take-back.
- Vote-to-kick: offline bot games only, one click kicks immediately, never twice, never
  the last opponent, and always refused online (`kick_bots_only`).

### RESOLVED / REMAINING QUESTIONS

- **Q-1** *(resolved)*: a Joker in the centre gives +50 to each of the three opponents;
  the winner stays at 0.
- **Q-2** *(resolved, updated 2026-12-23)*: Farcha needs no prior Man3a and can be laid
  partially with the closing card reserved, but it is played from a 15-card hand after
  drawing/taking/stealing. The earlier 14-card Farcha answer was superseded by "draw to 15
  first".
- **Q-3** *(resolved)*: el carta empty reshuffles the centre pile into a new el carta; if
  both are empty there is nothing to draw and the player throws. A Joker is never thrown.
- **Q-4** *(resolved)*: each round's Man3a resets to the opening setting (71 default).
- **Q-5** *(resolved)*: one Joker per meld at most; a meld needs a natural card, and a
  Joker is never thrown or used as the closing card.
- **Q-6** *(resolved for current table)*: frich every round by default, configurable off;
  a cancelled deal moves the dealer to the next seat and keeps the round number.
- **Q-7** *(partly resolved)*: match ends at `>= target`; champion is the lowest score
  (`matchChampion`, lowest seat index on a tie). Jarey rotates `(dealer + 1) % 4`.
  Target voting is not used in the current local/online UI (local picker / online host
  setting); `resolveTarget` remains in the engine. A tie-break rule for an equal lowest
  score is still unconfirmed.
- **Q-8** *(resolved)*: the old empty-card issue is fixed in the current UI; cards render
  from the external atlas and SVG faces and were verified in a browser.

### CURRENT BUILD — implemented and tested

- **JS engine + adapter (`engine/`)**: `buildDeck`, `shuffle`, `deal`, `cardPoints`,
  `kafPoints`, `scoreMeld`, `isPureTrise`, `hasPureTrise`, `findBestMeldSplit`, `canOpen`,
  `findBestOpening`, `nextMan3a`, `findFarcha`, `resolveFrich`, `jokerGiftsValid`,
  `settlement`, `layOffCards`, `orderMeldCards`, `canExtendMeld`, `resolveTarget`,
  `xMarks`, `isMatchOver`, `matchChampion`, plus the stateful round/turn adapter
  (`createMatch`, `beginRound`, `finishDealing`, `frichVote`, `draw`, `takeDiscard`,
  `stageMeld`, `addToMeld`, `throwCard`, `passTurn`, `giftJoker`, `nextRound`, bots) and
  Ser9a (`ser9aStealDeck`, `ser9aStealPile`, `ser9aStealNeighbor`, `ser9aGiveCard`,
  `ser9aGiveAll`, `ser9aThrow`).
- **Local UI (`app/`)**: landing/menu, target picker, settings, help, full-viewport
  table, drag/drop cards and melds, hand reorder, timers, Farcha partial/full, Joker
  centre/gift plan, score X marks and history arrows, pause, fullscreen, sound/music,
  local bots, Ser9a steals/ask/show-air/chat, bot whispers, bots-only vote-kick.
- **Online server (`server/`)**: Rust + Axum WebSocket rooms (2–4 humans, bot fill,
  spectators, reconnect tokens, room codes/links, host settings, clocks, chat history
  rotation, private whispers, bot replies/gives, Ser9a actions and show-card protocol,
  authoritative rules; kick always `kick_bots_only`).
- **Tests**: `node --test engine/rami-engine.test.js` (51 tests), `cargo test
  --manifest-path server/Cargo.toml` (24 tests), `node server/online.test.mjs` (multi-
  client WebSocket integration).

---

## 14. Cards not showing (old files) — historical

The owner reported on the old v1/v2 files: "the cards are not showing, they show as an
empty place". Both old HTML files drew every card as a `div.c` with an inline base64
`background-image`; the base64 image was valid (identical to
`assets/cards-spritesheet.jpeg`, 1232 x 1280) and the crop tables were correct, so the
cause was the very large inline data URI repeated on every card. The current UI uses the
external file `assets/cards-spritesheet.jpeg` via CSS and clean SVG number faces, and
cards were verified in a browser. Not an open issue.
