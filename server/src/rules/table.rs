#![allow(dead_code)]
// Authoritative round/turn state for the online server. Ported from
// engine/rami-table.js; every intent validates the rules and clones the state.

use crate::rules::cards::*;

use rand::Rng;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Meld {
    pub owner: usize,
    pub cards: Vec<Card>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FarchaOption {
    pub seat: usize,
    pub value: i32,
    pub groups: Vec<Vec<Card>>,
    pub closing_card: Card,
    pub leftover_jokers: Vec<Card>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub via_take: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub after_draw: Option<bool>,
}

impl FarchaOption {
    fn from_farcha(seat: usize, f: Farcha, via_take: bool, after_draw: bool) -> Self {
        FarchaOption {
            seat,
            value: f.value,
            groups: f.groups,
            closing_card: f.closing_card,
            leftover_jokers: f.leftover_jokers,
            via_take: if via_take { Some(true) } else { None },
            after_draw: if after_draw { Some(true) } else { None },
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JokerPlan {
    pub remaining: u32,
    pub gifts: BTreeMap<String, u32>,
    pub seat: usize,
}

#[derive(Clone, Debug)]
pub struct MatchSettings {
    pub goal: u32,
    pub initial_need: i32,
    pub frich_every_round: bool,
    pub ser9a: bool,
}

impl Default for MatchSettings {
    fn default() -> Self {
        MatchSettings {
            goal: TARGETS[0],
            initial_need: INITIAL_MAN3A,
            frich_every_round: true,
            ser9a: false,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameState {
    pub goal: u32,
    pub scores: [i32; 4],
    pub dealer: usize,
    pub round: u32,
    pub phase: String,
    pub hands: [Vec<Card>; 4],
    pub stock: Vec<Card>,
    pub pile: Vec<Card>,
    pub melds: Vec<Meld>,
    pub opened: [bool; 4],
    pub need: i32,
    pub initial_need: i32,
    pub frich_every_round: bool,
    pub ser9a: bool,
    pub ser9a_stole: Option<usize>,
    #[serde(default, skip_serializing)]
    pub ser9a_cheated: [bool; 4],
    #[serde(default)]
    pub ser9a_out: [u32; 4],
    #[serde(default)]
    pub kicked: [bool; 4],
    pub turn: usize,
    pub jarey_first: bool,
    pub drawn: bool,
    pub farcha_laid: bool,
    pub farcha_option: Option<FarchaOption>,
    pub deuxieme: bool,
    pub frich: bool,
    pub frich_cancelled: bool,
    pub joker_plan: Option<JokerPlan>,
    pub over: bool,
    pub winner: Option<usize>,
    pub gifts: Option<BTreeMap<String, u32>>,
    pub add: Option<[i32; 4]>,
    pub match_over: bool,
    pub champion: i32,
    pub deal: Option<serde_json::Value>,
    #[serde(default)]
    pub deadline: u64,
    #[serde(default)]
    pub timer_total: u32,
    #[serde(default)]
    pub msg: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct EngineError {
    pub code: &'static str,
    pub message: String,
}

fn fail(code: &'static str, message: &str) -> EngineError {
    EngineError { code, message: message.to_string() }
}

type EResult<T> = Result<T, EngineError>;

#[derive(Clone, Debug)]
pub struct DrawOut {
    pub state: GameState,
    pub card: Card,
    pub reshuffled: bool,
}

#[derive(Clone, Debug)]
pub struct TakeOut {
    pub state: GameState,
    pub card: Card,
    pub opens: bool,
    pub farcha: bool,
}

#[derive(Clone, Debug)]
pub struct StageOut {
    pub state: GameState,
    pub action: &'static str,
    pub value: i32,
    pub groups: Vec<Vec<Card>>,
    pub closing_card: Option<Card>,
    pub leftover_jokers: Vec<Card>,
    pub need: Option<i32>,
    pub laid_value: i32,
    pub remaining_groups: Vec<Vec<Card>>,
    pub complete: bool,
}

#[derive(Clone, Debug)]
pub struct CenterPenaltyOut {
    pub state: GameState,
    pub penalty: i32,
    pub score: i32,
}

#[derive(Clone, Debug)]
pub struct AddOut {
    pub state: GameState,
    pub added: Vec<Card>,
    pub rejected: Vec<Card>,
    pub meld_index: usize,
}

#[derive(Clone, Debug)]
pub struct ThrowOut {
    pub state: GameState,
    pub card: Card,
    pub was_jarey: bool,
    pub closed: bool,
    pub winner: Option<usize>,
    pub deuxieme: bool,
}

#[derive(Clone, Debug)]
pub struct GiftOut {
    pub state: GameState,
    pub kind: String,
    pub remaining: u32,
    pub done: bool,
}

#[derive(Clone, Debug)]
pub struct AutoAction {
    pub kind: String,
    pub card: Option<Card>,
    pub reshuffled: bool,
}

#[derive(Clone, Debug)]
pub struct AutoOut {
    pub state: GameState,
    pub actions: Vec<AutoAction>,
    pub passed: bool,
    pub closed: bool,
}

// ---------- Small pure helpers ----------

// Cards that can still be drawn: the deck, or the thrown pile reshuffled as a
// new deck when empty. Reshuffling the pile clears its Deuxième lock.
fn pick_draw_card(s: &mut GameState, rng: &mut impl Rng) -> Option<Card> {
    if !s.stock.is_empty() {
        return s.stock.pop();
    }
    if !s.pile.is_empty() {
        let pile = std::mem::take(&mut s.pile);
        s.stock = shuffle(pile, rng);
        s.deuxieme = false;
        return s.stock.pop();
    }
    None
}

// Ser9a stealing mode lets hands grow by 4 stolen cards:
//   - normal player: 14 + 4 = 18
//   - El Jarey (dealer / first player): 15 + 4 = 19
pub const SER9A_HAND_MAX: usize = 18;
pub const SER9A_JAREY_MAX: usize = 19;

pub fn ser9a_hand_max(state: &GameState, seat: usize) -> usize {
    if seat == state.dealer { SER9A_JAREY_MAX } else { SER9A_HAND_MAX }
}

pub fn next_active_seat(kicked: &[bool; 4], from: usize) -> usize {
    for step in 1..=SEATS {
        let s = (from + step) % SEATS;
        if !kicked[s] {
            return s;
        }
    }
    (from + 1) % SEATS
}

pub fn is_player_cheating(state: &GameState, seat: usize) -> bool {
    if seat >= SEATS {
        return false;
    }
    if state.ser9a_cheated[seat] {
        return true;
    }
    if !state.ser9a {
        return false;
    }
    let base = if seat == state.dealer { HAND_SIZE_DEALER } else { HAND_SIZE_OTHER };
    let legal = if state.turn == seat && state.drawn { base + 1 } else { base };
    state.hands[seat].len() > legal
}

fn must_draw(s: &GameState) -> bool {
    if s.ser9a && s.hands[s.turn].len() >= ser9a_hand_max(s, s.turn) {
        return false;
    }
    !s.jarey_first && !s.drawn && !s.farcha_laid && (!s.stock.is_empty() || !s.pile.is_empty())
}

fn lay_groups(s: &mut GameState, seat: usize, groups: &[Vec<Card>]) {
    for group in groups {
        let ordered = order_meld_cards(group);
        let ids: Vec<u32> = ordered.iter().map(|c| c.id).collect();
        s.melds.push(Meld { owner: seat, cards: ordered });
        s.hands[seat].retain(|c| !ids.contains(&c.id));
    }
}

fn worst_card(hand: &[Card]) -> Option<Card> {
    let normals: Vec<&Card> = hand.iter().filter(|c| !c.is_joker()).collect();
    if normals.is_empty() {
        return None;
    }
    let val = |c: &Card| -> i32 {
        let links = hand
            .iter()
            .filter(|o| {
                o.id != c.id
                    && !o.is_joker()
                    && ((o.rank() == c.rank() && o.suit() != c.suit())
                        || (o.suit() == c.suit() && (o.rank() as i32 - c.rank() as i32).abs() == 1))
            })
            .count() as i32;
        card_points(c.rank()) - 8 * links
    };
    normals
        .iter()
        .min_by_key(|c| (val(c), c.rank()))
        .map(|c| (*c).clone())
}

fn bot_add_cards(s: &mut GameState, seat: usize) -> usize {
    let mut added = 0usize;
    let mut progress = true;
    let mut guard = 0;
    while progress && guard < 40 && s.hands[seat].len() > 1 {
        guard += 1;
        progress = false;
        let hand = s.hands[seat].clone();
        let mut candidates = hand.clone();
        candidates.sort_by_key(|c| if c.is_joker() { 99 } else { card_points(c.rank()) });
        'outer: for c in candidates {
            let left_normals = s.hands[seat]
                .iter()
                .filter(|x| x.id != c.id && !x.is_joker())
                .count();
            if left_normals == 0 {
                continue;
            }
            for m in s.melds.iter_mut() {
                let mut test = m.cards.clone();
                test.push(c.clone());
                if can_extend_meld(&m.cards, &c) {
                    m.cards = order_meld_cards(&test);
                    s.hands[seat].retain(|x| x.id != c.id);
                    added += 1;
                    progress = true;
                    break 'outer;
                }
            }
        }
    }
    added
}

fn begin_turn(s: &mut GameState) {
    s.drawn = false;
    s.farcha_laid = false;
    s.farcha_option = None;
    if s.phase != "play" || s.over {
        return;
    }
    // No 14-card Farcha offer here: Farcha is offered on the 15-card hand
    // after the draw or the take, same as the JS table adapter.
}

fn close_round(s: &mut GameState, winner: usize) {
    s.over = true;
    s.phase = "roundOver".to_string();
    s.winner = Some(winner);
    s.farcha_option = None;
    s.farcha_laid = false;
    let leftovers: Vec<Card> = s.hands[winner].iter().filter(|c| c.is_joker()).cloned().collect();
    s.hands[winner] = leftovers;
    let total = s.hands[winner].len() as u32;
    if total > 0 {
        s.joker_plan = Some(JokerPlan { remaining: total, gifts: BTreeMap::new(), seat: winner });
    } else {
        s.joker_plan = None;
        finish_round(s, &BTreeMap::new());
    }
}

fn finish_round(s: &mut GameState, gifts: &BTreeMap<String, u32>) {
    s.joker_plan = None;
    s.gifts = Some(gifts.clone());
    let winner = s.winner.unwrap_or(0);
    let add = settlement(&s.hands, &s.opened, winner, gifts);
    s.add = Some(add);
    for i in 0..4 {
        s.scores[i] += add[i];
    }
    s.match_over = is_match_over(&s.scores, s.goal);
    s.champion = if s.match_over { match_champion(&s.scores) } else { -1 };
    s.phase = "roundOver".to_string();
    s.over = true;
}

// ---------- Match and deal ----------

pub fn create_match(goal: u32, rng: &mut impl Rng) -> GameState {
    create_match_with(
        MatchSettings { goal, ..MatchSettings::default() },
        rng,
    )
}

pub fn create_match_with(settings: MatchSettings, rng: &mut impl Rng) -> GameState {
    let dealer = rng.gen_range(0..4usize);
    let need = settings.initial_need.max(1);
    GameState {
        goal: settings.goal,
        scores: [0; 4],
        dealer,
        round: 0,
        phase: "idle".to_string(),
        hands: std::array::from_fn(|_| Vec::new()),
        stock: Vec::new(),
        pile: Vec::new(),
        melds: Vec::new(),
        opened: [false; 4],
        need,
        initial_need: need,
        frich_every_round: settings.frich_every_round,
        ser9a: settings.ser9a,
        ser9a_stole: None,
        ser9a_cheated: [false; 4],
        ser9a_out: [0; 4],
        kicked: [false; 4],
        turn: dealer,
        jarey_first: true,
        drawn: false,
        farcha_laid: false,
        farcha_option: None,
        deuxieme: false,
        frich: false,
        frich_cancelled: false,
        joker_plan: None,
        over: false,
        winner: None,
        gifts: None,
        add: None,
        match_over: false,
        champion: -1,
        deal: None,
        deadline: 0,
        timer_total: 45,
        msg: String::new(),
    }
}

pub fn begin_round(m: &GameState, rng: &mut impl Rng) -> GameState {
    let mut s = m.clone();
    s.round += 1;
    let deck = shuffle(build_deck(), rng);
    let (hands, stock) = deal(deck, s.dealer);
    s.hands = hands;
    s.stock = stock;
    s.pile = Vec::new();
    s.melds = Vec::new();
    s.opened = [false; 4];
    s.need = s.initial_need.max(1);
    s.turn = s.dealer;
    s.jarey_first = true;
    s.ser9a_stole = None;
    s.ser9a_cheated = [false; 4];
    s.ser9a_out = [0; 4];
    s.kicked = [false; 4];
    s.drawn = false;
    s.farcha_laid = false;
    s.farcha_option = None;
    s.deuxieme = false;
    s.frich = false;
    s.joker_plan = None;
    s.over = false;
    s.winner = None;
    s.gifts = None;
    s.add = None;
    s.match_over = false;
    s.champion = -1;
    s.phase = "dealing".to_string();
    s.deal = None;
    s
}

pub fn finish_dealing(state: &GameState) -> EResult<GameState> {
    if state.phase != "dealing" {
        return Err(fail("not_dealing", "The cards are not being dealt."));
    }
    let mut s = state.clone();
    s.deal = None;
    if s.frich_every_round && !s.frich_cancelled {
        s.phase = "frich".to_string();
        s.frich = true;
        return Ok(s);
    }
    s.frich_cancelled = false;
    s.frich = false;
    s.phase = "play".to_string();
    begin_turn(&mut s);
    Ok(s)
}

// Online rounds skip the client dealing animation: deal then jump straight to
// the frich vote (round 1) or play.
pub fn begin_round_online(m: &GameState, rng: &mut impl Rng) -> EResult<GameState> {
    let dealt = begin_round(m, rng);
    finish_dealing(&dealt)
}

pub struct FrichOut {
    pub state: GameState,
    pub cancelled: bool,
}

pub fn frich_vote(state: &GameState, votes: &[bool; 4], rng: &mut impl Rng) -> EResult<FrichOut> {
    if state.phase != "frich" || !state.frich {
        return Err(fail("not_frich", "There is no frich vote now."));
    }
    if resolve_frich(votes) {
        let mut s = state.clone();
        s.frich = false;
        s.frich_cancelled = true;
        s.dealer = (s.dealer + 1) % 4;
        s.round = s.round.saturating_sub(1);
        s.phase = "idle".to_string();
        let next = begin_round(&s, rng);
        Ok(FrichOut { state: next, cancelled: true })
    } else {
        let mut s = state.clone();
        s.frich = false;
        s.phase = "play".to_string();
        begin_turn(&mut s);
        Ok(FrichOut { state: s, cancelled: false })
    }
}

pub fn next_round(state: &GameState, rng: &mut impl Rng) -> EResult<GameState> {
    if state.match_over {
        return Err(fail("match_over", "The match is over."));
    }
    if state.phase != "roundOver" || state.joker_plan.is_some() {
        return Err(fail("round_not_over", "The round is not over."));
    }
    let mut s = state.clone();
    s.dealer = (s.dealer + 1) % 4;
    Ok(begin_round(&s, rng))
}

// ---------- Draw ----------

pub fn draw(state: &GameState, seat: usize, rng: &mut impl Rng) -> EResult<DrawOut> {
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if state.kicked[seat] {
        return Err(fail("kicked", "You have been kicked from this round."));
    }
    if state.turn != seat {
        return Err(fail("not_your_turn", "It is not your turn."));
    }
    if state.jarey_first {
        return Err(fail("jarey_throw_first", "You are El Jarey: throw one card first (no draw)."));
    }
    if state.farcha_laid {
        return Err(fail("farcha_close", "Throw your closing card to finish the Farcha."));
    }
    if state.drawn {
        return Err(fail("already_drawn", "You already drew from the deck. Throw one card or lay melds."));
    }
    if state.ser9a && state.hands[seat].len() >= ser9a_hand_max(state, seat) {
        return Err(fail("hand_full", &format!("Your hand is full ({} cards). Lay melds or throw.", ser9a_hand_max(state, seat))));
    }
    let mut s = state.clone();
    let reshuffled = s.stock.is_empty() && !s.pile.is_empty();
    let card = pick_draw_card(&mut s, rng)
        .ok_or_else(|| fail("stock_empty", "The deck is empty. Throw a card."))?;
    s.hands[seat].push(card.clone());
    s.drawn = true;
    // A drawn card can turn the hand into a closable Farcha hand (15 cards =
    // 14 meld cards + closing card). The option is only an offer until the
    // player actually lays a Farcha meld; otherwise a normal throw stays legal.
    s.farcha_option =
        find_farcha(&s.hands[seat], true).map(|f| FarchaOption::from_farcha(seat, f, false, true));
    Ok(DrawOut { state: s, card, reshuffled })
}

// ---------- Take latest thrown card ----------

struct TakeCheck {
    card: Card,
    opening: Option<Split>,
    farcha: Option<Farcha>,
}

fn take_check(state: &GameState, seat: usize) -> EResult<TakeCheck> {
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if state.kicked[seat] {
        return Err(fail("kicked", "You have been kicked from this round."));
    }
    if state.turn != seat {
        return Err(fail("not_your_turn", "It is not your turn."));
    }
    if state.jarey_first {
        return Err(fail("jarey_throw_first", "You are El Jarey: throw one card first (no draw)."));
    }
    if state.farcha_laid {
        return Err(fail("farcha_close", "Throw your closing card to finish the Farcha."));
    }
    if state.drawn {
        return Err(fail("already_drawn", "You already drew this turn. Throw one card or lay melds."));
    }
    if state.ser9a && state.hands[seat].len() >= ser9a_hand_max(state, seat) {
        return Err(fail("hand_full", &format!("Your hand is full ({} cards). Lay melds or throw.", ser9a_hand_max(state, seat))));
    }
    let card = state
        .pile
        .last()
        .cloned()
        .ok_or_else(|| fail("no_discard", "There is no thrown card to take."))?;
    if state.deuxieme {
        return Err(fail("deuxieme", "Deuxième: the thrower still holds the twin card, so it cannot be taken."));
    }
    let mut new_hand = state.hands[seat].clone();
    new_hand.push(card.clone());
    let opening = if !state.opened[seat] {
        find_best_opening(&new_hand, state.need)
    } else {
        None
    };
    let farcha = find_farcha(&new_hand, true);
    if opening.is_none() && farcha.is_none() {
        return Err(fail(
            "take_not_useful",
            "Take the last thrown card only when it lets you lay Man3a or declare Farcha.",
        ));
    }
    Ok(TakeCheck { card, opening, farcha })
}

pub fn take_discard(state: &GameState, seat: usize) -> EResult<TakeOut> {
    let r = take_check(state, seat)?;
    let mut s = state.clone();
    let card = s.pile.pop().unwrap_or_else(|| r.card.clone());
    s.hands[seat].push(card.clone());
    s.drawn = true;
    s.deuxieme = false;
    let opens = r.opening.is_some();
    let farcha = r.farcha.is_some();
    s.farcha_option = r.farcha.map(|f| FarchaOption::from_farcha(seat, f, true, false));
    Ok(TakeOut { state: s, card, opens, farcha })
}

// ---------- Melds, Man3a, Farcha ----------

pub fn stage_meld(state: &GameState, seat: usize, card_ids: &[u32]) -> EResult<StageOut> {
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if state.kicked[seat] {
        return Err(fail("kicked", "You have been kicked from this round."));
    }
    if state.turn != seat {
        return Err(fail("not_your_turn", "It is not your turn."));
    }

    // Farcha: no Man3a minimum is needed. Melds can be laid partially, one
    // complete meld at a time, while the closing card (and any leftover
    // Jokers) stay in hand.
    if let Some(f) = state.farcha_option.clone() {
        if f.seat == seat {
            let hand = state.hands[seat].clone();
            let ids: HashSet<u32> = card_ids.iter().copied().collect();
            let cards: Vec<Card> = hand.iter().filter(|c| ids.contains(&c.id)).cloned().collect();
            if cards.is_empty() {
                return Err(fail("no_cards", "No cards selected."));
            }
            let plan_ids: HashSet<u32> = f.groups.iter().flatten().map(|c| c.id).collect();
            let closing_id = f.closing_card.id;
            // Only intercept selections drawn entirely from the Farcha meld
            // plan. Anything else (e.g. a different opening or a normal meld
            // using the closing card) falls through to regular staging.
            let only_plan = !ids.contains(&closing_id) && ids.iter().all(|id| plan_ids.contains(id));
            if only_plan {
                let mut laid_groups: Vec<Vec<Card>> = Vec::new();
                let mut rest_groups: Vec<Vec<Card>> = Vec::new();
                let mut partial = false;
                for group in &f.groups {
                    let picked = group.iter().filter(|c| ids.contains(&c.id)).count();
                    if picked == 0 {
                        rest_groups.push(group.clone());
                    } else if picked == group.len() {
                        laid_groups.push(group.clone());
                    } else {
                        partial = true;
                    }
                }
                let mut groups_to_lay = laid_groups.clone();
                let mut remaining = rest_groups.clone();
                if partial && cards.len() > 1 {
                    return Err(fail("farcha_group", "Lay a complete meld from the Farcha hand."));
                }
                // Dragging a single card to the Tapis lays the whole remaining
                // Farcha plan; selecting whole meld(s) lays those melds only.
                if partial && laid_groups.is_empty() && cards.len() == 1 {
                    groups_to_lay = f.groups.clone();
                    remaining = Vec::new();
                }
                if !groups_to_lay.is_empty() {
                    let mut s = state.clone();
                    lay_groups(&mut s, seat, &groups_to_lay);
                    s.opened[seat] = true;
                    s.farcha_laid = true;
                    if let Some(opt) = s.farcha_option.as_mut() {
                        opt.groups = remaining.clone();
                    }
                    let complete = remaining.is_empty();
                    let laid_value: i32 = groups_to_lay.iter().map(|g| score_meld(g)).sum();
                    return Ok(StageOut {
                        state: s,
                        action: "farcha",
                        value: f.value,
                        groups: groups_to_lay,
                        closing_card: Some(f.closing_card),
                        leftover_jokers: f.leftover_jokers,
                        need: None,
                        laid_value,
                        remaining_groups: remaining,
                        complete,
                    });
                }
            }
        }
    }

    if state.turn == seat && state.jarey_first {
        return Err(fail("jarey_throw_first", "You are El Jarey: throw one card first."));
    }
    if state.turn == seat && state.farcha_laid {
        return Err(fail("farcha_close", "Throw your closing card to finish the Farcha."));
    }
    if must_draw(state) {
        return Err(fail("must_draw", "Draw from the deck first: drag its top card into your hand."));
    }

    let mut s = state.clone();
    let hand = s.hands[seat].clone();
    let ids: HashSet<u32> = card_ids.iter().copied().collect();
    let cards: Vec<Card> = hand.iter().filter(|c| ids.contains(&c.id)).cloned().collect();
    if cards.is_empty() {
        return Err(fail("no_cards", "No cards selected."));
    }
    if cards.len() >= hand.len() {
        return Err(fail("keep_one_card", "Keep at least one card in hand to close."));
    }

    let opened = s.opened[seat];
    let r = find_best_meld_split(
        &cards,
        SplitOpts { exact: true, require_pure_trise: !opened, must_keep: false },
    );
    if r.value <= 0 {
        return Err(fail("not_a_meld", "No valid meld yet."));
    }
    if !opened {
        if r.value < s.need {
            return Err(fail(
                "below_man3a",
                &format!(
                    "Staged {} pts. You need {} more to open (Man3a {}, pure trise).",
                    r.value,
                    s.need - r.value,
                    s.need
                ),
            ));
        }
        lay_groups(&mut s, seat, &r.groups);
        s.opened[seat] = true;
        s.need = next_man3a(r.value);
        let need = s.need;
        return Ok(StageOut {
            state: s,
            action: "man3a",
            value: r.value,
            groups: r.groups,
            closing_card: None,
            leftover_jokers: vec![],
            need: Some(need),
            laid_value: 0,
            remaining_groups: vec![],
            complete: false,
        });
    }
    lay_groups(&mut s, seat, &r.groups);
    Ok(StageOut {
        state: s,
        action: "melds",
        value: r.value,
        groups: r.groups,
        closing_card: None,
        leftover_jokers: vec![],
        need: None,
        laid_value: 0,
        remaining_groups: vec![],
        complete: false,
    })
}

pub fn add_to_meld(state: &GameState, seat: usize, meld_index: usize, card_ids: &[u32]) -> EResult<AddOut> {
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if state.kicked[seat] {
        return Err(fail("kicked", "You have been kicked from this round."));
    }
    if state.turn != seat {
        return Err(fail("not_your_turn", "It is not your turn."));
    }
    if state.farcha_laid {
        return Err(fail("farcha_close", "Throw your closing card to finish the Farcha."));
    }
    if must_draw(state) {
        return Err(fail("must_draw", "Draw from the deck first."));
    }
    if !state.opened[seat] {
        return Err(fail("must_open", "Do Man3a first. Then you can add cards to any meld on the Tapis."));
    }
    if meld_index >= state.melds.len() {
        return Err(fail("no_meld", "No meld there."));
    }
    let mut s = state.clone();
    let ids: HashSet<u32> = card_ids.iter().copied().collect();
    let cards: Vec<Card> = s.hands[seat].iter().filter(|c| ids.contains(&c.id)).cloned().collect();
    let mut added = Vec::new();
    let mut rejected = Vec::new();
    for card in cards {
        if s.hands[seat].len() < 2 {
            rejected.push(card);
            continue;
        }
        let base = s.melds[meld_index].cards.clone();
        let mut test = base.clone();
        test.push(card.clone());
        if !can_extend_meld(&base, &card) {
            rejected.push(card);
            continue;
        }
        s.melds[meld_index].cards = order_meld_cards(&test);
        s.hands[seat].retain(|c| c.id != card.id);
        added.push(card);
    }
    if added.is_empty() {
        return Err(fail("card_does_not_fit", "That card does not fit this meld."));
    }
    Ok(AddOut { state: s, added, rejected, meld_index })
}

// A placement attempted in the centre of the table (instead of on a meld):
// the cards are refused and returned; the seat takes an immediate repeatable
// +50 score penalty and must still throw a card to end the turn.
pub fn center_penalty(state: &GameState, seat: usize) -> EResult<CenterPenaltyOut> {
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if state.kicked[seat] {
        return Err(fail("kicked", "You have been kicked from this round."));
    }
    if state.turn != seat {
        return Err(fail("not_your_turn", "It is not your turn."));
    }
    if state.joker_plan.is_some() {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if state.jarey_first {
        return Err(fail("jarey_throw_first", "You are El Jarey: throw one card first."));
    }
    if state.farcha_laid {
        return Err(fail("farcha_close", "Throw your closing card to finish the Farcha."));
    }
    if must_draw(state) {
        return Err(fail("must_draw", "Draw from the deck first."));
    }
    let mut s = state.clone();
    s.scores[seat] += CENTER_PLACEMENT_PENALTY;
    let score = s.scores[seat];
    Ok(CenterPenaltyOut { state: s, penalty: CENTER_PLACEMENT_PENALTY, score })
}

// ---------- Throw, pass, close ----------

pub fn throw_card(state: &GameState, seat: usize, card_id: u32) -> EResult<ThrowOut> {
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if state.kicked[seat] {
        return Err(fail("kicked", "You have been kicked from this round."));
    }
    if state.turn != seat {
        return Err(fail("not_your_turn", "It is not your turn."));
    }
    let card = state.hands[seat]
        .iter()
        .find(|c| c.id == card_id)
        .cloned()
        .ok_or_else(|| fail("not_in_hand", "That card is not in your hand."))?;
    if card.is_joker() {
        return Err(fail("joker_cannot_throw", "A Joker cannot be thrown. Close with a normal card."));
    }
    // Once Farcha melds have started, finish laying them and close with the
    // planned closing card. Before that point the Farcha option is only an
    // offer, so a normal throw remains legal after drawing.
    if state.turn == seat && state.farcha_laid {
        if let Some(f) = &state.farcha_option {
            if f.seat == seat {
                if !f.groups.is_empty() {
                    return Err(fail("farcha_unlaid", "Lay the remaining Farcha melds first."));
                }
                if card_id != f.closing_card.id {
                    return Err(fail("farcha_closing", "Farcha: throw the closing card to close the round."));
                }
            }
        }
    }
    let own_turn = state.turn == seat;
    if own_turn && must_draw(state) {
        return Err(fail("must_draw", "Draw from the deck first: drag its top card into your hand."));
    }
    let mut s = state.clone();
    let was_jarey = own_turn && s.jarey_first;
    s.hands[seat].retain(|c| c.id != card_id);
    s.pile.push(card.clone());
    let rest = s.hands[seat].clone();
    s.deuxieme = !card.is_joker()
        && rest
            .iter()
            .any(|c| !c.is_joker() && c.suit() == card.suit() && c.rank() == card.rank());
    if own_turn {
        s.drawn = false;
        s.farcha_laid = false;
        s.farcha_option = None;
    }
    if own_turn && s.jarey_first {
        s.jarey_first = false;
    }
    let deuxieme = s.deuxieme;
    if !rest.iter().any(|c| !c.is_joker()) {
        close_round(&mut s, seat);
        return Ok(ThrowOut {
            state: s,
            card,
            was_jarey,
            closed: true,
            winner: Some(seat),
            deuxieme,
        });
    }
    if own_turn {
        s.turn = next_active_seat(&s.kicked, s.turn);
        begin_turn(&mut s);
    }
    Ok(ThrowOut { state: s, card, was_jarey, closed: false, winner: None, deuxieme })
}

pub fn pass_turn(state: &GameState) -> EResult<GameState> {
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    let mut s = state.clone();
    s.turn = next_active_seat(&s.kicked, s.turn);
    begin_turn(&mut s);
    Ok(s)
}

// ---------- Ser9a mode (stealing mode) ----------
//
// Ser9a turns the table into a stealing table with clear limits:
//   - on your own turn you may steal the deck, the thrown pile or a neighbour
//     card INSTEAD of your normal draw (once per turn, never before El Jarey
//     throws first, never after Farcha melds are laid),
//   - out of turn you may steal at most ONE card per round (`ser9a_out`),
//   - a steal never lets you throw out of turn: throwing is only on your turn,
//   - neighbours may hand cards to each other at any time (hand caps apply).
// The normal turn order keeps running; steals never move the turn.

fn hand_full(s: &GameState, seat: usize) -> bool {
    s.hands[seat].len() >= ser9a_hand_max(s, seat)
}

fn ser9a_steal_block(state: &GameState, seat: usize) -> Result<(), EngineError> {
    if state.turn == seat {
        if state.jarey_first {
            return Err(fail("jarey_throw_first", "El Jarey throws first."));
        }
        if state.farcha_laid {
            return Err(fail("farcha_close", "Throw your closing card to finish the Farcha."));
        }
        if state.drawn {
            return Err(fail("already_drew", "You already drew or stole this turn."));
        }
        return Ok(());
    }
    if state.ser9a_out.get(seat).copied().unwrap_or(0) >= 1 {
        return Err(fail("ser9a_limit", "You can steal only once out of turn each round."));
    }
    Ok(())
}

fn note_ser9a_steal(s: &mut GameState, seat: usize) {
    if s.turn != seat {
        let out = s.ser9a_out.get_mut(seat);
        if let Some(n) = out {
            *n = n.saturating_add(1);
        }
    }
}

pub fn is_neighbour(a: usize, b: usize) -> bool {
    a < SEATS && b < SEATS && ((a + 1) % SEATS == b || (a + SEATS - 1) % SEATS == b)
}

// Any steal made on the thief's own turn counts as that turn's draw, so the
// thief may lay melds, throw, or close a Farcha from the stolen card.
fn apply_ser9a_turn_steal(s: &mut GameState, seat: usize) {
    if s.turn != seat || s.jarey_first || s.farcha_laid {
        return;
    }
    s.drawn = true;
    s.farcha_option =
        find_farcha(&s.hands[seat], true).map(|f| FarchaOption::from_farcha(seat, f, false, true));
}

#[derive(Clone, Debug)]
pub struct Ser9aStealOut {
    pub state: GameState,
    pub card: Card,
    pub reshuffled: bool,
}

pub fn ser9a_steal_deck(state: &GameState, seat: usize, rng: &mut impl Rng) -> EResult<Ser9aStealOut> {
    if !state.ser9a {
        return Err(fail("not_ser9a", "Stealing is only allowed in Ser9a mode."));
    }
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if seat >= SEATS {
        return Err(fail("bad_seat", "No such seat."));
    }
    if state.kicked[seat] {
        return Err(fail("kicked", "You have been kicked from this round."));
    }
    ser9a_steal_block(state, seat)?;
    if hand_full(state, seat) {
        return Err(fail("hand_full", &format!("That hand is full ({} cards).", ser9a_hand_max(state, seat))));
    }
    let mut s = state.clone();
    let reshuffled = s.stock.is_empty() && !s.pile.is_empty();
    let card = pick_draw_card(&mut s, rng)
        .ok_or_else(|| fail("stock_empty", "The deck is empty."))?;
    s.hands[seat].push(card.clone());
    s.ser9a_stole = Some(seat);
    s.ser9a_cheated[seat] = true;
    note_ser9a_steal(&mut s, seat);
    apply_ser9a_turn_steal(&mut s, seat);
    Ok(Ser9aStealOut { state: s, card, reshuffled })
}

pub fn ser9a_steal_pile(state: &GameState, seat: usize) -> EResult<Ser9aStealOut> {
    if !state.ser9a {
        return Err(fail("not_ser9a", "Stealing is only allowed in Ser9a mode."));
    }
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if seat >= SEATS {
        return Err(fail("bad_seat", "No such seat."));
    }
    if state.kicked[seat] {
        return Err(fail("kicked", "You have been kicked from this round."));
    }
    ser9a_steal_block(state, seat)?;
    if hand_full(state, seat) {
        return Err(fail("hand_full", &format!("That hand is full ({} cards).", ser9a_hand_max(state, seat))));
    }
    let card = state
        .pile
        .last()
        .cloned()
        .ok_or_else(|| fail("no_discard", "There is no thrown card to take."))?;
    let mut s = state.clone();
    s.pile.pop();
    s.hands[seat].push(card.clone());
    s.deuxieme = false;
    s.ser9a_cheated[seat] = true;
    note_ser9a_steal(&mut s, seat);
    apply_ser9a_turn_steal(&mut s, seat);
    Ok(Ser9aStealOut { state: s, card, reshuffled: false })
}

#[derive(Clone, Debug)]
pub struct Ser9aNeighborOut {
    pub state: GameState,
    pub card: Card,
    pub from: usize,
}

pub fn ser9a_steal_neighbor(
    state: &GameState,
    thief: usize,
    victim: usize,
    rng: &mut impl Rng,
) -> EResult<Ser9aNeighborOut> {
    if !state.ser9a {
        return Err(fail("not_ser9a", "Stealing is only allowed in Ser9a mode."));
    }
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if thief >= SEATS || victim >= SEATS || thief == victim || !is_neighbour(thief, victim) {
        return Err(fail("not_neighbor", "You can only take from the player on your right or your left."));
    }
    if state.kicked[thief] {
        return Err(fail("kicked", "You have been kicked from this round."));
    }
    if state.kicked[victim] {
        return Err(fail("kicked", "That player has been kicked."));
    }
    ser9a_steal_block(state, thief)?;
    if hand_full(state, thief) {
        return Err(fail("hand_full", &format!("That hand is full ({} cards).", ser9a_hand_max(state, thief))));
    }
    if state.hands[victim].is_empty() {
        return Err(fail("no_cards", "That player has no cards."));
    }
    let mut s = state.clone();
    let hand = &s.hands[victim];
    let idx = ((rng.gen::<f64>() * hand.len() as f64) as usize).min(hand.len() - 1);
    let card = s.hands[victim].remove(idx);
    s.hands[thief].push(card.clone());
    s.ser9a_cheated[thief] = true;
    note_ser9a_steal(&mut s, thief);
    apply_ser9a_turn_steal(&mut s, thief);
    Ok(Ser9aNeighborOut { state: s, card, from: victim })
}

#[derive(Clone, Debug)]
pub struct Ser9aGiveOut {
    pub state: GameState,
    pub card: Card,
    pub to: usize,
}

pub fn ser9a_give_card(state: &GameState, from: usize, to: usize, card_id: u32) -> EResult<Ser9aGiveOut> {
    if !state.ser9a {
        return Err(fail("not_ser9a", "Giving cards is only allowed in Ser9a mode."));
    }
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if from >= SEATS || to >= SEATS || from == to || !is_neighbour(from, to) {
        return Err(fail("not_neighbor", "You can only give a card to the player on your right or your left."));
    }
    if state.kicked[from] || state.kicked[to] {
        return Err(fail("kicked", "A kicked player cannot exchange cards."));
    }
    if hand_full(state, to) {
        return Err(fail("hand_full", &format!("That hand is full ({} cards).", ser9a_hand_max(state, to))));
    }
    let card = state.hands[from]
        .iter()
        .find(|c| c.id == card_id)
        .cloned()
        .ok_or_else(|| fail("not_in_hand", "That card is not in your hand."))?;
    let mut s = state.clone();
    s.hands[from].retain(|c| c.id != card_id);
    s.hands[to].push(card.clone());
    s.ser9a_cheated[from] = true;
    Ok(Ser9aGiveOut { state: s, card, to })
}

#[derive(Clone, Debug)]
pub struct Ser9aGiveAllOut {
    pub state: GameState,
    pub cards: Vec<Card>,
    pub to: usize,
}

pub fn ser9a_give_all(
    state: &GameState,
    from: usize,
    to: usize,
    suit: u8,
    rank: u8,
) -> EResult<Ser9aGiveAllOut> {
    if !state.ser9a {
        return Err(fail("not_ser9a", "Giving cards is only allowed in Ser9a mode."));
    }
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if from >= SEATS || to >= SEATS || from == to {
        return Err(fail("bad_seat", "Invalid target seat."));
    }
    if !is_neighbour(from, to) {
        return Err(fail(
            "not_neighbor",
            "You can only give cards to the player on your right or your left.",
        ));
    }
    if state.kicked[from] || state.kicked[to] {
        return Err(fail("kicked", "A kicked player cannot exchange cards."));
    }
    let cap = ser9a_hand_max(state, to);
    let avail = cap.saturating_sub(state.hands[to].len());
    if avail == 0 {
        return Err(fail("hand_full", &format!("That hand is full ({cap} cards).")));
    }
    let matching: Vec<Card> = state.hands[from]
        .iter()
        .filter(|c| !c.is_joker() && c.suit() == suit && c.rank() == rank)
        .cloned()
        .collect();
    if matching.is_empty() {
        return Err(fail("no_matching_cards", "You do not have that card."));
    }
    let transfer: Vec<Card> = matching.into_iter().take(avail).collect();
    let ids: HashSet<u32> = transfer.iter().map(|c| c.id).collect();
    let mut s = state.clone();
    s.hands[from].retain(|c| !ids.contains(&c.id));
    s.hands[to].extend(transfer.iter().cloned());
    s.ser9a_cheated[from] = true;
    s.ser9a_cheated[to] = true;
    Ok(Ser9aGiveAllOut { state: s, cards: transfer, to })
}

// Throwing is only allowed on your own turn, in Ser9a too. A steal never lets
// you throw out of turn.
pub fn ser9a_throw(state: &GameState, seat: usize, card_id: u32) -> EResult<ThrowOut> {
    if !state.ser9a {
        return Err(fail("not_ser9a", "Ser9a throws are only allowed in Ser9a mode."));
    }
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if seat >= SEATS {
        return Err(fail("bad_seat", "No such seat."));
    }
    if state.kicked[seat] {
        return Err(fail("kicked", "You have been kicked from this round."));
    }
    if state.turn != seat {
        return Err(fail("not_your_turn", "It is not your turn."));
    }
    throw_card(state, seat, card_id)
}

// ---------- Leftover Jokers ----------

pub fn gift_joker(state: &GameState, kind: &str) -> EResult<GiftOut> {
    let plan = state
        .joker_plan
        .clone()
        .ok_or_else(|| fail("no_joker_plan", "There is no Joker to give."))?;
    let mut s = state.clone();
    let winner = s.winner.unwrap_or(0);
    let mut gifts = plan.gifts.clone();
    *gifts.entry(kind.to_string()).or_insert(0) += 1;
    let leftover = s.hands[winner].iter().filter(|c| c.is_joker()).count();
    if !joker_gifts_valid(leftover, &gifts, winner) {
        return Err(fail("invalid_gift", "That Joker gift is not valid."));
    }
    let remaining = plan.remaining.saturating_sub(1);
    let done = remaining == 0;
    if done {
        finish_round(&mut s, &gifts);
    } else {
        if let Some(p) = s.joker_plan.as_mut() {
            p.gifts = gifts;
            p.remaining = remaining;
        }
    }
    Ok(GiftOut { state: s, kind: kind.to_string(), remaining, done })
}

// Server bot policy (not a table rule): give to the lowest-score opponent.
pub fn auto_gift_joker(state: &GameState) -> EResult<GiftOut> {
    if state.joker_plan.is_none() {
        return Err(fail("no_joker_plan", "There is no Joker to give."));
    }
    let winner = state.winner.unwrap_or(0);
    let mut others: Vec<usize> = (0..4).filter(|i| *i != winner).collect();
    others.sort_by_key(|i| (state.scores[*i], *i));
    gift_joker(state, &others[0].to_string())
}

// ---------- Bot choices (pure, engine-driven) ----------

pub fn bot_farcha(state: &GameState, seat: usize) -> EResult<StageOut> {
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if state.turn != seat {
        return Err(fail("not_your_turn", "It is not your turn."));
    }
    let f = match &state.farcha_option {
        Some(f) if f.seat == seat => f.clone(),
        _ => return Err(fail("no_farcha", "Farcha is not possible.")),
    };
    let mut s = state.clone();
    lay_groups(&mut s, seat, &f.groups);
    s.hands[seat] = f.leftover_jokers.clone();
    s.pile.push(f.closing_card.clone());
    s.opened[seat] = true;
    s.farcha_option = None;
    s.farcha_laid = false;
    close_round(&mut s, seat);
    Ok(StageOut {
        state: s,
        action: "farcha",
        value: f.value,
        groups: f.groups,
        closing_card: Some(f.closing_card),
        leftover_jokers: f.leftover_jokers,
        need: None,
        laid_value: 0,
        remaining_groups: vec![],
        complete: true,
    })
}

pub struct BotLayOut {
    pub state: GameState,
    pub opened: bool,
    pub laid: bool,
    pub added: usize,
    pub value: i32,
}

pub fn bot_lay(state: &GameState, seat: usize) -> EResult<BotLayOut> {
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if state.turn != seat {
        return Err(fail("not_your_turn", "It is not your turn."));
    }
    if state.jarey_first {
        return Err(fail("jarey_throw_first", "El Jarey throws first."));
    }
    if must_draw(state) {
        return Err(fail("must_draw", "Draw from the deck first."));
    }
    let mut s = state.clone();
    let mut opened = false;
    let mut laid = false;
    let mut value = 0i32;
    if !s.opened[seat] {
        if let Some(open) = find_best_opening(&s.hands[seat], s.need) {
            lay_groups(&mut s, seat, &open.groups);
            s.opened[seat] = true;
            s.need = next_man3a(open.value);
            opened = true;
            laid = true;
            value = open.value;
        }
    } else {
        let extra = find_best_meld_split(
            &s.hands[seat],
            SplitOpts { exact: false, require_pure_trise: false, must_keep: true },
        );
        if extra.value > 0 {
            let laid_ids: HashSet<u32> = extra.groups.iter().flatten().map(|c| c.id).collect();
            let left_normal = s.hands[seat]
                .iter()
                .any(|c| !laid_ids.contains(&c.id) && !c.is_joker());
            if left_normal {
                lay_groups(&mut s, seat, &extra.groups);
                laid = true;
                value = extra.value;
            }
        }
    }
    let added = if s.opened[seat] { bot_add_cards(&mut s, seat) } else { 0 };
    Ok(BotLayOut { state: s, opened, laid, added, value })
}

pub struct BotDiscardOut {
    pub state: GameState,
    pub card_id: Option<u32>,
    pub card: Option<Card>,
    pub passed: bool,
}

pub fn bot_discard(state: &GameState, seat: usize) -> EResult<BotDiscardOut> {
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if state.turn != seat {
        return Err(fail("not_your_turn", "It is not your turn."));
    }
    if must_draw(state) {
        return Err(fail("must_draw", "Draw from the deck first."));
    }
    let mut s = state.clone();
    let mut card = worst_card(&s.hands[seat]);
    if card.is_none() {
        let hand = s.hands[seat].clone();
        for c in hand {
            let mut placed = false;
            for m in s.melds.iter_mut() {
                let mut test = m.cards.clone();
                test.push(c.clone());
                if can_extend_meld(&m.cards, &c) {
                    m.cards = order_meld_cards(&test);
                    s.hands[seat].retain(|x| x.id != c.id);
                    placed = true;
                    break;
                }
            }
            if placed {
                break;
            }
        }
        card = worst_card(&s.hands[seat]);
    }
    if let Some(c) = card {
        Ok(BotDiscardOut { state: s, card_id: Some(c.id), card: Some(c), passed: false })
    } else {
        Ok(BotDiscardOut { state: s, card_id: None, card: None, passed: true })
    }
}

// Timeout: draw if needed, then throw a random normal card (never smart play).
pub fn auto_play(state: &GameState, seat: usize, rng: &mut impl Rng) -> EResult<AutoOut> {
    if state.phase != "play" || state.over {
        return Err(fail("not_playing", "The round is not in play."));
    }
    if state.turn != seat {
        return Err(fail("not_your_turn", "It is not your turn."));
    }
    let actions: Vec<AutoAction> = Vec::new();
    let mut actions = actions;
    let mut s = state.clone();
    // Timeout during a partially laid Farcha: finish the remaining melds and
    // close with the planned closing card instead of leaving the seat stuck.
    if s.farcha_laid && s.farcha_option.as_ref().is_some_and(|f| f.seat == seat) {
        if let Ok(f) = bot_farcha(&s, seat) {
            if let Some(card) = f.closing_card {
                return Ok(AutoOut {
                    state: f.state,
                    actions: vec![AutoAction {
                        kind: "throw".to_string(),
                        card: Some(card),
                        reshuffled: false,
                    }],
                    closed: true,
                    passed: false,
                });
            }
        }
    }
    if !s.jarey_first
        && !s.drawn
        && !s.farcha_laid
        && s.joker_plan.is_none()
        && !(s.ser9a && s.hands[seat].len() >= ser9a_hand_max(&s, seat))
        && (!s.stock.is_empty() || !s.pile.is_empty())
    {
        match draw(&s, seat, rng) {
            Ok(d) => {
                s = d.state;
                actions.push(AutoAction { kind: "draw".to_string(), card: Some(d.card), reshuffled: d.reshuffled });
            }
            Err(e) => {
                if e.code != "stock_empty" && e.code != "hand_full" {
                    return Err(e);
                }
            }
        }
    }
    let normals: Vec<Card> = s.hands[seat].iter().filter(|c| !c.is_joker()).cloned().collect();
    let picked: Card;
    if !normals.is_empty() {
        let idx = ((rng.gen::<f64>() * normals.len() as f64) as usize).min(normals.len() - 1);
        picked = normals[idx].clone();
    } else {
        // Only Jokers left: pass without smart play (timeout never lays melds
        // or gifts Jokers away for the player).
        let p = pass_turn(&s)?;
        return Ok(AutoOut { state: p, actions, passed: true, closed: false });
    }
    let t = throw_card(&s, seat, picked.id)?;
    actions.push(AutoAction { kind: "throw".to_string(), card: Some(t.card.clone()), reshuffled: false });
    Ok(AutoOut { state: t.state, actions, passed: false, closed: t.closed })
}
