# TUNISIAN RAMI — RULEBOOK

Extracted from the two existing game files and completed with the owner's answers
(2026-12-21):

- **v1** = `original/Rami_el_Houma_v1_portrait.html` (portrait, 1 human + 3 bots)
- **v2** = `original/Rami_el_Houma_Landscape_v2.html` (landscape layout + polish, 1 human + 3 bots)
- **Owner** = answers given in the chat by the owner of the rules.

Legend:

- **[C]** = confirmed by the owner. These are the rules to implement.
- **[X]** = found in the existing code. Not confirmed by the owner. Not a rule yet.
- **[Q]** = unconfirmed / missing. Asked to the owner, answer pending.
- **[T]** = covered by an automated test in `engine/rami-engine.test.js`.

The code in `engine/rami-engine.js` implements the [C] rules only.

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
- Sprite atlas: `assets/cards-spritesheet.jpeg` (1232 x 1280, 6 rows x 10 columns) with
  the position tables `X`, `W`, `Y`, `H` from the HTML code. The 5th row holds
  J♠ Q♠ K♠ + 2 Jokers. The atlas has one extra 7♦ slot (index 19, a duplicate cell) that
  the HTML skips with `+ (k >= 19)`.
- Card back: Bondin reference in `assets/reference/card-back-bondin.webp`.

## 2. Players and seats — [C][X]

- Exactly 4 players.
- Seats: bottom = seat 0 (local player), right = seat 1, top = seat 2, left = seat 3.
- Turn order: 0 -> 1 -> 2 -> 3 -> 0. The next player is the player on the right.
- Existing names: You (seat 0), Sinek (seat 1), Am Salah (seat 2), Khalti Zohra (seat 3).
- v1 and v2 have 1 human + 3 local bots. No online play yet.

## 3. El Jarey and dealing — [C][T]

- **El Jarey** = the player who deals the round. He gives **himself 3 cards first**,
  then 2-card batches around the table until he has **15 cards** and each other player
  has **14 cards**. 57 cards are dealt; **51 cards stay in el carta** (the stock).
- **El Jarey plays first: he throws one card before drawing.** He now has 14 cards.
- **The player to his right takes one card from el carta (the stock) and throws one card.**
  Then the next player, and so on.
- The Jarey moves to the next seat each round: `(dealer + 1) % 4` [X], direction still [Q].

## 4. Turn structure — [C][X]

- Normal turn: **draw 1 card from el carta** -> lay melds / add to table melds (optional)
  -> **throw exactly one normal card**.
- **Latest thrown card for Man3a / Farcha (owner, added):** before drawing, the player may
  take the **latest card thrown on the table** (the top card of the pile) instead of
  drawing from el carta, **only** when that card lets him immediately declare Man3a or
  Farcha. The hand grows to 15 cards and the turn continues normally (lay melds and/or
  close with one normal card). The pile is not a general draw source: there is no ordinary
  discard-pile draw. [C]
- **Deuxième (owner, added):** if the thrower still holds an identical card (same rank
  and suit — e.g. a second J♥ after throwing J♥), he announces **deuxième**. The next
  player cannot take that thrown card for Man3a or Farcha; he draws from el carta as
  usual. The lock is cleared by the next throw (a new pile card) or when the pile is
  reshuffled. [C]
- Thrown cards otherwise stay in the pile. **When el carta is empty (owner, added),** the
  cards in the centre pile are taken, shuffled and made the new el carta that players
  draw from; the Deuxième lock is cleared by that reshuffle. If both el carta and the
  pile are empty there is nothing to draw. [C]
- A player who has opened (Man3a) may add cards to **any** table meld of **any** player
  who opened, as long as the player adding has opened too. **Every opened player's melds
  are shown in front of that player** so every card laid is visible and reachable as a
  drop target. [C]
- **The centre is for throwing only (owner, added):** if cards dropped in the middle
  could be placed on a table meld (or form a meld), the placement is refused and the
  cards return to the hand, and the seat takes an immediate **+50** score penalty. Each
  attempt costs another +50 (repeatable), the turn and drawn state are kept, and the
  player must still throw a card to end the turn. A card that fits no meld is just
  thrown normally. [C][T]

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
- **Jokers**: no maximum number of Jokers in a meld ("he can put as many jokers as he
  wants in other melds"). A Joker fills a missing card in a run or a missing suit in a
  set. **Two Jokers cannot be next to each other**: 1-2-J-J-5-6 is refused. [C]
- One meld cannot contain only Jokers: it needs at least one normal card. [Q-5]
- **Opening (Man3a or Farcha) must contain at least one pure trise: a run with no Joker.** [C]
- Value of a run = sum of its cards (A low = 1, J/Q/K = 10, Joker = replaced card).
  Value of a set = number of cards x rank value (Joker = rank value).
- The longest run is 13 cards (A..K). [C][T]

## 6. Opening — Man3a — [C][T]

- First Man3a of a round: **at least 71 points**.
- **Next Man3a = value laid + 1**: after an opening with 85, the next requirement is 86.
  The old v2 rule (+1 on the requirement, 71 -> 72) is dropped.
- Opening melds must include **at least one pure trise** (no Joker).
- A Man3a player must keep at least one card in his hand after laying. [C]
- After opening, the player may lay more melds and add cards to table melds, now and in
  later turns.
- The next round starts again at 71 [X] — still [Q-4].

## 7. Farcha (closing the round) — [C][T]

- **Farcha = put melds on the table, then close with one normal card (never a Joker).**
  "It doesn't matter which melds."
- **Farcha needs no Man3a first.** A player whose hand can close may lay his melds
  without having opened (no 71-point minimum) and then throw the closing card. The
  melds still need at least one pure trise. [C]
- A player can Farcha from his 14-card hand at the start of his turn, or from a 15-card
  hand after drawing or taking the latest thrown card: lay the meld cards and throw the
  closing card. With leftover Jokers: e.g. 11 cards in melds + 1 closing card + 2
  leftover Jokers. [C]
- **Partial lay-down:** the Farcha melds may be laid one complete meld at a time (whole
  groups), keeping the closing card and any leftover Jokers in hand. A single dragged
  card lays the whole remaining plan. Once the first Farcha meld is laid, the closing
  card is reserved: the player must lay the remaining Farcha melds before throwing it,
  and cannot throw a different card. [C][T]
- **Taking the latest thrown card to Farcha:** if the top thrown card completes a
  Farcha hand, the player may take it instead of drawing from el carta. The 15-card hand
  lays 14 cards in melds and closes with the last normal card. [C]
- Leftover cards can only be Jokers. A Joker is never the closing card and is never
  thrown to the pile. [C]
- The winner scores **0 points**. [C]
- A player who did not open scores **100**. [C]
- A player who opened scores **the sum of the cards left in his Kaf**: 2..9 = face value,
  10/J/Q/K = 10, A = 10, Joker = 20. [C][T]
- **End of the round lay-off (owner, added):** when the round closes, every other
  player's leftover cards that fit a table meld are laid off automatically (each player
  keeps at least one card). These lay-offs are **silent and hidden**: a rival's lay-off
  is not revealed unless that player is the Farcha winner. An unopened hand still
  counts 100. [C][T]

## 8. Leftover Jokers when closing — [C][T]

- Each leftover Joker of the winner (in his Kaf at the moment of Farcha) is either:
  - **given to one opponent: +100 for that opponent**, or
  - **put in the centre: +50 for each opponent**.
- Example: 2 Jokers given to one player = +200 for him. 2 Jokers in the centre = +100
  for each opponent.
- The winner stays at 0. [Q-1: does the winner also get +50 from the centre?]
- Gift total cannot be more than the leftover Jokers. [C]

## 9. Frich (vote to cancel the deal) — [C][Q]

- **In the first round**, after all players see their cards (45-second countdown),
  the players vote **frich** or **no**.
- **If one player says no, the game is played.** If all 4 say frich, the deal is
  cancelled (standard frich). [Q-6]
- Frich vote vs. target vote: the **target vote** (601/1001/1201/1501) is also made in
  the first round, before play starts. [C]
- Still unconfirmed: every round or only round 1 of the match; who deals after a
  cancelled deal; is there a penalty for a player who says "no" and does not open. [Q-6]

## 10. Target vote and match — [C][X]

- Target choices: **601, 1001, 1201, 1501**, voted in the first round. [C]
- **The lowest score always wins**; then the next lower, etc. [C]
- The match ends when at least one score reaches the target. [X] — needs confirmation
  for "reaches or passes"; tie-break still [Q-7].
- 1 X = 100 points: display = `floor(score / 100)` X marks. [C][T]

## 11. Score example

- Winner (Farcha): 0.
- Opened player with 10♥, 5♦ left: 15 points.
- Opened player with A♣ left: 10 points (A = 10).
- Player who did not open: 100 points.
- Winner gives his 1 leftover Joker to player 2: player 2 gets +100.

---

## 12. Rule status

### CONFIRMED RULES (owner)
- 108 cards = 2 copies of 52 + 4 Jokers; 4 players; portrait only.
- El Jarey gives himself 3 cards first, then 2-card batches: 15 for him, 14 for each
  other player; he throws one card first, then the player on his right draws from el carta.
- Latest thrown card: on his turn, before drawing from el carta, a player may take the top
  thrown card only if it lets him immediately lay Man3a or declare Farcha (hand becomes
  15 cards). Otherwise there is no discard-pile draw: the normal draw source is el carta.
- **Timeout (45 s):** if a player does not play in time, the table draws from el carta for
  him if his turn still needs a draw, then throws a random normal card (never a Joker and
  never the smart bot choice). [C]
- **Deuxième:** throwing one copy while still holding an identical card (rank + suit)
  locks that thrown card for the next player's Man3a/Farcha take. [C]
- **El carta at 0:** the centre pile is reshuffled into a fresh el carta on the next
  draw; the Deuxième lock resets. [C]
- **Visible melds:** every opened player's melds are displayed in front of their seat;
  any opened player can add to any opened player's melds. [C]
- Card values: A = 10 except in A-2-3 (Ace low = 1); 10/J/Q/K = 10; Joker in Kaf = 20;
  Joker in a meld = the card it replaces.
- Melds: runs 3+ same suit in a row (Ace low or high, never K-A-2); sets 3 or 4 cards;
  unlimited Jokers per meld; no two adjacent Jokers (1-2-J-J-5-6 refused).
- Opening (Man3a) needs at least one pure trise (a run with no Joker).
- First Man3a = 71; next Man3a = value laid + 1 (85 -> 86).
- A Man3a player keeps at least one card in hand.
- Farcha: lay melds (13 cards when no Joker leftover; e.g. 11 + 1 closing card + 2
  leftover Jokers), close with a normal card; no minimum; pure trise needed; winner 0.
- Leftover Jokers: +100 per Joker to one opponent, or +50 per Joker to each opponent
  in the centre.
- Score: opened = Kaf sum; not opened = 100; 1 X = 100.
- After opening, add cards to any meld of any opened player.
- Farcha needs no Man3a first: lay melds (partially if wanted), keep the closing card,
  then throw it. A single card lays the remaining plan.
- End-of-round lay-off: everyone's fitting leftover cards are laid off silently; a rival's
  lay-off is only revealed if they win. Unopened hands still count 100.
- A placement attempted in the centre is refused (+50 each attempt, repeatable) and the
  turn stays; only throwing puts cards in the centre.
- Meld display: Joker inside its run, Ace only at a natural run end (A-2-3 or 10-J-Q-K-A).
- Lowest total wins; target vote in the first round; frich vote in the first round with
  a 45 s countdown (one "no" = play).
- Targets: 601, 1001, 1201, 1501.

### UNCONFIRMED RULES (questions sent, answers pending)
- **Q-1**: when a Joker goes to the centre, does the winner also get +50, or only the
  other 3 players?
- **Q-2** *(resolved by owner)*: Farcha needs no prior Man3a, can be laid partially with
  the closing card reserved, and works from 14 or 15 cards.
- **Q-3** *(resolved by owner)*: el carta empty reshuffles the centre pile into a new el
  carta; if both are empty there is nothing to draw. What happens when both are empty
  mid-turn is still handled by drawing only when possible.
- **Q-4**: next round: Man3a restarts at 71 or keeps the last requirement?
- **Q-5**: can a meld contain only 1 normal card + Jokers (e.g. 5♥ + 2 Jokers = set)?
  Can a Joker be thrown on a normal turn (not at Farcha)?
- **Q-6**: frich: every round or only round 1 of the match? Who deals after a cancelled
  deal? Any +50 for a player who says "no" and does not open?
- **Q-7**: match ends at ">= target" or "> target"? Tie-break for lowest score? Tie-break
  for the target vote with 4 real players? Jarey rotation direction to confirm.

### IMPLEMENTED IN THE EXISTING FILES (v1 / v2) — reference only
Deck, deal, turn loop, draw, take top discard (now limited to Man3a/Farcha), return
taken card, meld validation, best meld solver, Man3a, add to melds, throw, closing,
Joker +50 popup, settlement, X marks, target vote, match end, 3 bots, local cups/stats,
animations toggle. Known old bugs: A = 11 in score, Joker closing allowed, 100 points
flat for unopened in v1 only, next Man3a in v2 = need + 1, one Joker max per meld.

### IMPLEMENTED IN THE ENGINE + TESTED (`engine/`) — [T]
`buildDeck`, `shuffle`, `deal`, `cardPoints`, `runPoints`, `kafPoints`, `scoreMeld`,
`isPureTrise`, `hasPureTrise`, `findBestMeldSplit`, `canOpen`, `findBestOpening`,
`nextMan3a`, `findFarcha`, `resolveFrich`, `jokerGiftsValid`, `settlement`, `layOffCards`,
`orderMeldCards`, `resolveTarget`, `xMarks`, `isMatchOver`, `matchChampion`.
Run `npm test` in the repo root.

### NOT BUILT YET
Round state machine (turn loop, el Jarey throw first, frich vote, Farcha button,
Joker gift screen), playable UI with visible cards (the old HTML shows empty card
places: card display must be rebuilt with the atlas), server multiplayer, profiles,
leaderboard, tutorial, AR/TN/FR/EN, native packaging.

---

## 13. Cards not showing (old files)

The owner reported: "the cards are not showing, they show as an empty place".
Both old HTML files draw every card as a `div.c` with an inline
`background-image:url(data:image/jpeg;base64,...)`. The base64 image is valid (identical
to `assets/cards-spritesheet.jpeg`, 1232 x 1280) and the crop tables are correct, so the
cause is likely the very large inline data URI in the style attribute on every card
(repeated ~60 times per screen). The new UI will use the external file
`assets/cards-spritesheet.jpeg` and one CSS class per card, not repeated data URIs.
Not yet verified in a browser. [Q-8]
