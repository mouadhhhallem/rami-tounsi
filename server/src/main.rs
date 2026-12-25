// Dar Rami online server: Rust + Axum WebSocket rooms, authoritative game state,
// server-side turn clocks, house bots for empty seats, and static file serving.

mod room;
mod rules;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::IntoResponse;
use axum::routing::get;
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use rand::{Rng, SeedableRng};
use room::*;
use rules::*;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, Mutex};
use tower_http::services::ServeDir;

const FRICH_SECONDS: u64 = 45;
const GIFT_TIMEOUT_MS: u64 = 45_000;

struct AppState {
    rooms: Mutex<HashMap<String, Room>>,
    next_conn: AtomicU64,
}

type Shared = Arc<AppState>;

#[derive(Clone, Copy)]
enum SchedKind {
    Bot,
    TurnTimeout,
    FrichTimeout,
    GiftTimeout,
}

struct Commit {
    outbox: Vec<(Tx, String)>,
    epoch: u64,
    sched: Option<(Duration, SchedKind)>,
}

fn send_outbox(outbox: Vec<(Tx, String)>) {
    for (tx, text) in outbox {
        let _ = tx.send(text);
    }
}

fn finish_commit(state: &Shared, code: &str, commit: Commit) {
    send_outbox(commit.outbox);
    if let Some((delay, kind)) = commit.sched {
        spawn_schedule(state.clone(), code.to_string(), commit.epoch, delay, kind);
    }
}

fn send_json(tx: &Tx, value: Value) {
    let _ = tx.send(value.to_string());
}

fn send_err(tx: &Tx, code: &str, message: &str) {
    send_json(tx, json!({"type":"error","code":code,"message":message}));
}

fn commit_state(room: &mut Room, bump: bool) -> Commit {
    let outbox = state_outbox(room);
    if bump {
        room.epoch += 1;
        let sched = next_schedule(room);
        Commit { outbox, epoch: room.epoch, sched }
    } else {
        Commit { outbox, epoch: room.epoch, sched: None }
    }
}

#[allow(dead_code)]
fn commit_lobby(room: &mut Room) -> Commit {
    Commit { outbox: lobby_outbox(room), epoch: room.epoch, sched: None }
}

fn arm_clock_secs(g: &mut GameState, think_seconds: u32) {
    let secs = if g.phase == "frich" {
        FRICH_SECONDS
    } else {
        think_seconds.max(1) as u64
    };
    g.timer_total = secs as u32;
    if g.phase == "frich" || (g.phase == "play" && !g.over) {
        g.deadline = now_ms() + secs * 1000;
    } else {
        g.deadline = 0;
    }
}

fn arm_clock(g: &mut GameState, room: &Room) {
    arm_clock_secs(g, room.think_seconds);
}

// Can this seat steal right now? Own turn: only before the draw (counts as the
// draw). Out of turn: one steal per round (`ser9a_out`).
fn ser9a_steal_allowed(g: &GameState, seat: usize) -> bool {
    if g.turn == seat {
        !g.jarey_first && !g.farcha_laid && !g.drawn
    } else {
        g.ser9a_out.get(seat).copied().unwrap_or(0) == 0
    }
}

// Any house bot with a legal Ser9a steal left? (Strict turn enforcement: no out-of-turn throws.)
fn bot_ser9a_possible(room: &Room, g: &GameState) -> bool {
    if !g.ser9a || g.phase != "play" || g.over || g.joker_plan.is_some() {
        return false;
    }
    for seat in 0..4 {
        if !room.is_bot_seat(seat) || g.kicked[seat] {
            continue;
        }
        if ser9a_steal_allowed(g, seat) && g.hands[seat].len() < ser9a_hand_max(g, seat) {
            if !g.stock.is_empty() || !g.pile.is_empty() {
                return true;
            }
            let l = (seat + 3) % 4;
            let r = (seat + 1) % 4;
            if (!g.kicked[l] && !g.hands[l].is_empty()) || (!g.kicked[r] && !g.hands[r].is_empty()) {
                return true;
            }
        }
    }
    false
}

fn next_schedule(room: &Room) -> Option<(Duration, SchedKind)> {
    if !room.started {
        return None;
    }
    let g = room.game.as_ref()?;
    if g.phase == "frich" {
        let left = g.deadline.saturating_sub(now_ms());
        return Some((Duration::from_millis(left.max(1)), SchedKind::FrichTimeout));
    }
    if g.joker_plan.is_some() {
        return Some((Duration::from_millis(GIFT_TIMEOUT_MS), SchedKind::GiftTimeout));
    }
    if g.phase == "play" && !g.over {
        if room.is_bot_seat(g.turn) {
            let ms = 700 + (room.epoch % 4) * 130;
            return Some((Duration::from_millis(ms), SchedKind::Bot));
        }
        let left = g.deadline.saturating_sub(now_ms());
        if g.ser9a && bot_ser9a_possible(room, g) && left > 2600 {
            return Some((Duration::from_millis(2200), SchedKind::Bot));
        }
        return Some((Duration::from_millis(left.max(1)), SchedKind::TurnTimeout));
    }
    None
}

fn spawn_schedule(state: Shared, code: String, epoch: u64, delay: Duration, kind: SchedKind) {
    tokio::spawn(async move {
        tokio::time::sleep(delay).await;
        run_schedule(state, code, epoch, kind).await;
    });
}

fn auto_gift_if_bot_winner(room: &mut Room) {
    let mut guard = 0;
    loop {
        guard += 1;
        if guard > 8 {
            break;
        }
        let Some(g) = room.game.clone() else { break };
        let Some(plan) = &g.joker_plan else { break };
        if !room.is_bot_seat(plan.seat) {
            break;
        }
        match auto_gift_joker(&g) {
            Ok(out) => room.game = Some(out.state),
            Err(_) => break,
        }
    }
}

fn resolve_frich_room(room: &mut Room, rng: &mut impl Rng) -> Result<(), EngineError> {
    let mut votes = [false; 4];
    for i in 0..4 {
        votes[i] = match room.frich_votes[i] {
            Some(v) => v,
            None if room.is_bot_seat(i) => rng.gen::<f64>() < 0.2,
            None => false,
        };
    }
    let g = room.game.clone().ok_or_else(|| EngineError { code: "no_game", message: "No game.".into() })?;
    let out = frich_vote(&g, &votes, rng)?;
    let mut next = out.state;
    if out.cancelled {
        if let Ok(done) = finish_dealing(&next) {
            next = done;
        }
    }
    arm_clock(&mut next, room);
    room.game = Some(next);
    room.frich_votes = [None; 4];
    room.last_event = Some(json!({"kind":"frich","cancelled":out.cancelled}));
    Ok(())
}

// One Ser9a action by a house bot: steal from el carta, the thrown pile or a neighbour.
// (Strict turn enforcement: bots never throw out of turn.)
fn bot_ser9a_action(room: &mut Room, rng: &mut impl Rng) -> Option<Value> {
    let g = room.game.clone()?;
    if !g.ser9a || g.phase != "play" || g.over || g.joker_plan.is_some() {
        return None;
    }

    let stealers: Vec<usize> = (0..4)
        .filter(|s| {
            room.is_bot_seat(*s)
                && !g.kicked[*s]
                && ser9a_steal_allowed(&g, *s)
                && g.hands[*s].len() < ser9a_hand_max(&g, *s)
        })
        .filter(|s| {
            let l = (*s + 3) % 4;
            let r = (*s + 1) % 4;
            !g.stock.is_empty()
                || !g.pile.is_empty()
                || (!g.kicked[l] && !g.hands[l].is_empty())
                || (!g.kicked[r] && !g.hands[r].is_empty())
        })
        .collect();
    if stealers.is_empty() {
        return None;
    }
    let seat = if room.is_bot_seat(g.turn) && stealers.contains(&g.turn) && rng.gen::<f64>() < 0.65 {
        g.turn
    } else {
        stealers[rng.gen_range(0..stealers.len())]
    };
    let neighbours: Vec<usize> = [(seat + 3) % 4, (seat + 1) % 4]
        .into_iter()
        .filter(|v| !g.kicked[*v] && !g.hands[*v].is_empty())
        .collect();
    let can_deck = !g.stock.is_empty() || !g.pile.is_empty();
    let can_pile = !g.pile.is_empty();
    let roll = rng.gen::<f64>();
    if !neighbours.is_empty() && roll < 0.38 {
        let victim = neighbours[rng.gen_range(0..neighbours.len())];
        if let Ok(out) = ser9a_steal_neighbor(&g, seat, victim, rng) {
            room.game = Some(out.state);
            return Some(json!({"kind":"ser9a-neighbor","seat":seat,"from":victim,"card":out.card}));
        }
    }
    if can_deck && roll < 0.8 {
        if let Ok(out) = ser9a_steal_deck(&g, seat, rng) {
            room.game = Some(out.state);
            return Some(json!({
                "kind": "ser9a-deck",
                "seat": seat,
                "card": out.card,
                "reshuffled": out.reshuffled
            }));
        }
    }
    if can_pile {
        if let Ok(out) = ser9a_steal_pile(&g, seat) {
            room.game = Some(out.state);
            return Some(json!({"kind":"ser9a-pile","seat":seat,"card":out.card}));
        }
    }
    if can_deck {
        if let Ok(out) = ser9a_steal_deck(&g, seat, rng) {
            room.game = Some(out.state);
            return Some(json!({
                "kind": "ser9a-deck",
                "seat": seat,
                "card": out.card,
                "reshuffled": out.reshuffled
            }));
        }
    }
    None
}

fn perform_bot_turn(room: &mut Room, rng: &mut impl Rng) -> Option<Value> {
    let g = room.game.clone()?;
    if g.phase != "play" || g.over {
        return None;
    }
    let seat = g.turn;
    if !room.is_bot_seat(seat) || g.kicked[seat] {
        return None;
    }
    if g.farcha_option.as_ref().is_some_and(|f| f.seat == seat) {
        if let Ok(out) = bot_farcha(&g, seat) {
            room.game = Some(out.state);
            auto_gift_if_bot_winner(room);
            return Some(json!({"kind":"farcha","seat":seat,"value":out.value,"groups":out.groups}));
        }
    }
    let mut state = g.clone();
    let mut took = false;
    if let Ok(t) = take_discard(&state, seat) {
        state = t.state;
        took = true;
        if t.farcha && state.farcha_option.is_some() {
            if let Ok(f) = bot_farcha(&state, seat) {
                let mut next = f.state;
                arm_clock(&mut next, room);
                room.game = Some(next);
                auto_gift_if_bot_winner(room);
                return Some(json!({"kind":"farcha","seat":seat,"value":f.value,"groups":f.groups,"took":true}));
            }
        }
    } else if let Ok(d) = draw(&state, seat, rng) {
        state = d.state;
    }
    if let Ok(l) = bot_lay(&state, seat) {
        state = l.state;
    }
    let pick = match bot_discard(&state, seat) {
        Ok(p) => p,
        Err(_) => {
            room.game = Some(state);
            return Some(json!({"kind":"pass","seat":seat,"took":took}));
        }
    };
    if pick.card_id.is_none() {
        if let Ok(mut next) = pass_turn(&pick.state) {
            arm_clock(&mut next, room);
            room.game = Some(next);
            return Some(json!({"kind":"pass","seat":seat,"took":took}));
        }
        return None;
    }
    let thrown = match throw_card(&pick.state, seat, pick.card_id.unwrap()) {
        Ok(t) => t,
        Err(_) => return None,
    };
    let mut next = thrown.state;
    arm_clock(&mut next, room);
    room.game = Some(next);
    if thrown.closed {
        auto_gift_if_bot_winner(room);
    }
    Some(json!({
        "kind": "throw",
        "seat": seat,
        "card": thrown.card,
        "deuxieme": thrown.deuxieme,
        "closed": thrown.closed,
        "took": took,
        "winner": thrown.winner
    }))
}

async fn run_schedule(state: Shared, code: String, epoch: u64, kind: SchedKind) {
    let commit: Option<Commit> = {
        let mut rooms = state.rooms.lock().await;
        let Some(room) = rooms.get_mut(&code) else { return };
        if room.epoch != epoch || !room.started {
            return;
        }
        let mut rng = rand::rngs::StdRng::from_entropy();
        match kind {
            SchedKind::FrichTimeout => {
                let in_frich = room
                    .game
                    .as_ref()
                    .is_some_and(|g| g.phase == "frich" && g.frich);
                if !in_frich {
                    return;
                }
                if resolve_frich_room(room, &mut rng).is_err() {
                    return;
                }
                Some(commit_state(room, true))
            }
            SchedKind::TurnTimeout => {
                let Some(g) = room.game.clone() else { return };
                if g.phase != "play" || g.over || !room.is_human_seat(g.turn) {
                    return;
                }
                let seat = g.turn;
                let Ok(out) = auto_play(&g, seat, &mut rng) else { return };
                let thrown = out
                    .actions
                    .iter()
                    .find(|a| a.kind == "throw")
                    .and_then(|a| a.card.clone());
                let deux = !out.passed && out.state.deuxieme;
                let mut next = out.state.clone();
                arm_clock(&mut next, room);
                room.game = Some(next);
                let event = if out.passed {
                    json!({"kind":"timeout","seat":seat,"passed":true})
                } else {
                    json!({
                        "kind": "timeout",
                        "seat": seat,
                        "passed": false,
                        "card": thrown,
                        "deuxieme": deux,
                        "closed": out.closed
                    })
                };
                room.last_event = Some(event);
                Some(commit_state(room, true))
            }
            SchedKind::Bot => loop {
                let bot_turn = room.game.as_ref().is_some_and(|g| {
                    g.phase == "play" && !g.over && room.is_bot_seat(g.turn)
                });
                // In Ser9a mode a house bot may first steal or use its
                // out-of-turn throw license, then take its normal turn on a
                // later tick.
                if room.game.as_ref().is_some_and(|g| {
                    g.ser9a && g.phase == "play" && !g.over && g.joker_plan.is_none()
                }) && rng.gen::<f64>() < 0.5
                {
                    if let Some(ev) = bot_ser9a_action(room, &mut rng) {
                        room.last_event = Some(ev);
                        break Some(commit_state(room, true));
                    }
                }
                if !bot_turn {
                    // Human turn with Ser9a bots: nothing to do this tick;
                    // reschedule without touching the turn clock.
                    let sched = next_schedule(room);
                    break Some(Commit { outbox: Vec::new(), epoch: room.epoch, sched });
                }
                let mut event = perform_bot_turn(room, &mut rng);
                if event.is_none() {
                    if let Some(g) = room.game.clone() {
                        if g.phase == "play" && !g.over && room.is_bot_seat(g.turn) {
                            let seat = g.turn;
                            if let Ok(out) = auto_play(&g, seat, &mut rng) {
                                let thrown = out
                                    .actions
                                    .iter()
                                    .find(|a| a.kind == "throw")
                                    .and_then(|a| a.card.clone());
                                let mut next = out.state.clone();
                                arm_clock(&mut next, room);
                                room.game = Some(next);
                                event = Some(if out.passed {
                                    json!({"kind":"timeout","seat":seat,"passed":true})
                                } else {
                                    json!({
                                        "kind": "timeout",
                                        "seat": seat,
                                        "passed": false,
                                        "card": thrown,
                                        "closed": out.closed,
                                        "timeoutBot": true
                                    })
                                });
                            }
                        }
                    }
                }
                let Some(ev) = event else {
                    let sched = next_schedule(room);
                    break Some(Commit { outbox: Vec::new(), epoch: room.epoch, sched });
                };
                room.last_event = Some(ev);
                break Some(commit_state(room, true));
            },
            SchedKind::GiftTimeout => {
                let Some(g) = room.game.clone() else { return };
                let Some(plan) = &g.joker_plan else { return };
                if room.is_bot_seat(plan.seat) {
                    auto_gift_if_bot_winner(room);
                    return;
                }
                let seat = plan.seat;
                let mut guard = 0;
                let mut cur = g;
                while cur.joker_plan.is_some() && guard < 8 {
                    guard += 1;
                    match auto_gift_joker(&cur) {
                        Ok(out) => cur = out.state,
                        Err(_) => break,
                    }
                }
                room.game = Some(cur);
                room.last_event = Some(json!({"kind":"giftTimeout","seat":seat}));
                Some(commit_state(room, true))
            }
        }
    };
    if let Some(c) = commit {
        finish_commit(&state, &code, c);
    }
}

// ---------- Client connection state ----------

struct Conn {
    id: u64,
    tx: Tx,
    room: Option<String>,
    seat: Option<usize>,
    token: Option<String>,
}

fn err(code: &'static str, message: &str) -> EngineError {
    EngineError { code, message: message.to_string() }
}

fn clean_name(v: Option<&Value>) -> String {
    let raw = v.and_then(|x| x.as_str()).unwrap_or("").trim();
    let cleaned: String = raw.chars().filter(|c| !c.is_control()).take(18).collect();
    let cleaned = cleaned.trim().to_string();
    if cleaned.is_empty() { "Guest".to_string() } else { cleaned }
}

fn valid_goal(v: Option<&Value>) -> u32 {
    let g = v.and_then(|x| x.as_u64()).unwrap_or(TARGETS[0] as u64) as u32;
    if TARGETS.contains(&g) { g } else { TARGETS[0] }
}

fn valid_think_seconds(v: Option<&Value>) -> u32 {
    let n = v.and_then(|x| x.as_i64()).unwrap_or(DEFAULT_THINK_SECONDS as i64);
    n.clamp(MIN_THINK_SECONDS as i64, MAX_THINK_SECONDS as i64) as u32
}

fn valid_initial_need(v: Option<&Value>) -> i32 {
    let n = v.and_then(|x| x.as_i64()).unwrap_or(INITIAL_MAN3A as i64);
    n.clamp(MIN_OPENING_MAN3A as i64, MAX_OPENING_MAN3A as i64) as i32
}

fn apply_room_settings(room: &mut Room, v: &Value) {
    if let Some(gv) = v.get("goal") {
        room.goal = valid_goal(Some(gv));
    }
    if let Some(x) = v.get("thinkSeconds") {
        room.think_seconds = valid_think_seconds(Some(x));
    }
    if let Some(x) = v.get("man3a").or_else(|| v.get("initialNeed")) {
        room.initial_need = valid_initial_need(Some(x));
    }
    if let Some(x) = v.get("frichEveryRound").and_then(|x| x.as_bool()) {
        room.frich_every_round = x;
    }
    if let Some(x) = v.get("ser9a").and_then(|x| x.as_bool()) {
        room.ser9a = x;
    }
}

fn room_settings(room: &Room) -> MatchSettings {
    MatchSettings {
        goal: room.goal,
        initial_need: room.initial_need,
        frich_every_round: room.frich_every_round,
        ser9a: room.ser9a,
    }
}

fn random_token() -> String {
    let mut rng = rand::rngs::StdRng::from_entropy();
    (0..24).map(|_| format!("{:x}", rng.gen_range(0..16u8))).collect()
}

fn random_code() -> String {
    const CH: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut rng = rand::rngs::StdRng::from_entropy();
    (0..4).map(|_| CH[rng.gen_range(0..CH.len())] as char).collect()
}

fn clean_chat_text(v: Option<&Value>) -> String {
    let raw = v.and_then(|x| x.as_str()).unwrap_or("");
    let stripped: String = raw.chars().filter(|c| !c.is_control()).collect();
    let trimmed = stripped.trim();
    let capped: String = trimmed.chars().take(240).collect();
    capped.trim().to_string()
}

// ---------- Private neighbour whisper helpers (Ser9a) ----------

fn card_ref_label(rank: u8, suit: u8) -> String {
    let ranks = ["", "A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
    let suits = ["♥", "♦", "♣", "♠"];
    format!(
        "{}{}",
        ranks.get(rank as usize).copied().unwrap_or("?"),
        suits.get(suit as usize).copied().unwrap_or("?")
    )
}

fn card_ref_code(rank: u8, suit: u8) -> String {
    let ranks = ["", "A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
    let suits = ["H", "D", "C", "S"];
    format!(
        "{}{}",
        ranks.get(rank as usize).copied().unwrap_or("?"),
        suits.get(suit as usize).copied().unwrap_or("?")
    )
}

fn card_ref_json(rank: u8, suit: u8) -> Value {
    json!({
        "s": suit,
        "r": rank,
        "suit": suit,
        "rank": rank,
        "code": card_ref_code(rank, suit),
        "label": card_ref_label(rank, suit),
    })
}

fn parse_card_payload(v: &Value) -> Option<(u8, u8)> {
    let parse_obj = |obj: &Value| -> Option<(u8, u8)> {
        if let Some(code) = obj.get("code").and_then(|x| x.as_str()) {
            if let Some((r, s, _)) = parse_card_ref(code) {
                return Some((r, s));
            }
        }
        let r = obj.get("r").or_else(|| obj.get("rank")).and_then(|x| x.as_u64())? as u8;
        let s = match obj.get("s").or_else(|| obj.get("suit"))? {
            Value::Number(n) => n.as_u64()? as u8,
            Value::String(str_s) => match str_s.to_lowercase().as_str() {
                "h" | "heart" | "hearts" | "♥" => 0,
                "d" | "diamond" | "diamonds" | "♦" => 1,
                "c" | "club" | "clubs" | "♣" => 2,
                "s" | "spade" | "spades" | "♠" => 3,
                _ => return None,
            },
            _ => return None,
        };
        if (1..=13).contains(&r) && s < 4 { Some((r, s)) } else { None }
    };
    if let Some(card_v) = v.get("card") {
        if let Some(s) = card_v.as_str() {
            return parse_card_ref(s).map(|(r, s, _)| (r, s));
        }
        if let Some(pair) = parse_obj(card_v) {
            return Some(pair);
        }
    }
    if let Some(code) = v.get("code").and_then(|x| x.as_str()) {
        return parse_card_ref(code).map(|(r, s, _)| (r, s));
    }
    parse_obj(v)
}

fn give_anim_outbox(room: &Room, from: usize, to: usize, count: usize, ts: u64) -> Vec<(Tx, String)> {
    let mut out = Vec::new();
    for s in 0..4 {
        if let Some(p) = &room.seats[s] {
            if !p.is_bot && p.connected {
                if let Some(tx) = &p.tx {
                    out.push((
                        tx.clone(),
                        json!({
                            "type": "ser9a_give_anim",
                            "from": local_seat(s, from),
                            "to": local_seat(s, to),
                            "count": count,
                            "ts": ts,
                        })
                        .to_string(),
                    ));
                }
            }
        }
    }
    for sp in &room.spectators {
        out.push((
            sp.tx.clone(),
            json!({
                "type": "ser9a_give_anim",
                "from": from,
                "to": to,
                "count": count,
                "ts": ts,
            })
            .to_string(),
        ));
    }
    out
}

// "Show the asked card in the air" goes only to the giver and the asker.
fn ser9a_show_outbox(room: &Room, show: &CardShow) -> Vec<(Tx, String)> {
    let mut out = Vec::new();
    for viewer in [show.from, show.to] {
        let Some(p) = room.seats.get(viewer).and_then(|s| s.as_ref()) else { continue };
        if p.is_bot || !p.connected {
            continue;
        }
        let Some(tx) = &p.tx else { continue };
        out.push((
            tx.clone(),
            json!({
                "type": "ser9a_show",
                "from": local_seat(viewer, show.from),
                "to": local_seat(viewer, show.to),
                "card": card_ref_json(show.card.rank(), show.card.suit()),
                "cardId": show.card.id,
                "askId": show.ask_id,
                "name": seat_label(room, show.from),
                "toName": seat_label(room, show.to),
                "ts": show.ts,
            })
            .to_string(),
        ));
    }
    out
}

fn ser9a_show_cancel_outbox(room: &Room, from: usize, to: usize, ts: u64) -> Vec<(Tx, String)> {
    let mut out = Vec::new();
    for viewer in [from, to] {
        let Some(p) = room.seats.get(viewer).and_then(|s| s.as_ref()) else { continue };
        if p.is_bot || !p.connected {
            continue;
        }
        let Some(tx) = &p.tx else { continue };
        out.push((
            tx.clone(),
            json!({
                "type": "ser9a_show_cancel",
                "from": local_seat(viewer, from),
                "to": local_seat(viewer, to),
                "ts": ts,
            })
            .to_string(),
        ));
    }
    out
}

fn emit_ser9a_ask(room: &mut Room, from: usize, to: usize, rank: u8, suit: u8) -> (PendingAsk, Vec<(Tx, String)>) {
    let ts = now_ms();
    let ask_id = format!("ask-{}", room.next_ask_id);
    room.next_ask_id += 1;
    let code = card_ref_code(rank, suit);
    let label = card_ref_label(rank, suit);
    let ask = PendingAsk {
        id: ask_id.clone(),
        from,
        to,
        suit,
        rank,
        code: code.clone(),
        label: label.clone(),
        ts,
    };
    room.pending_asks.push(ask.clone());
    if room.pending_asks.len() > 60 {
        let excess = room.pending_asks.len() - 60;
        room.pending_asks.drain(0..excess);
    }
    let match_count = room
        .game
        .as_ref()
        .map(|g| {
            g.hands[to]
                .iter()
                .filter(|c| !c.is_joker() && c.suit() == suit && c.rank() == rank)
                .count()
        })
        .unwrap_or(0);
    let card_json = card_ref_json(rank, suit);
    let from_name = seat_label(room, from);
    let to_name = seat_label(room, to);
    let mut out = Vec::new();
    for viewer in [from, to] {
        let Some(p) = room.seats.get(viewer).and_then(|s| s.as_ref()) else { continue };
        if p.is_bot || !p.connected {
            continue;
        }
        let Some(tx) = &p.tx else { continue };
        let is_target = viewer == to;
        let payload = json!({
            "type": "ser9a_ask",
            "askId": ask_id,
            "from": local_seat(viewer, from),
            "to": local_seat(viewer, to),
            "fromName": if viewer == from { "You".to_string() } else { from_name.clone() },
            "toName": if viewer == to { "You".to_string() } else { to_name.clone() },
            "card": card_json,
            "role": if is_target { "target" } else { "asker" },
            "canGiveAll": is_target && match_count > 0,
            "matchCount": if is_target { match_count } else { 0 },
            "ts": ts,
        });
        out.push((tx.clone(), payload.to_string()));
    }
    (ask, out)
}

fn kick_vote_update_outbox(room: &Room, target: usize, ts: u64) -> Vec<(Tx, String)> {
    let voters = &room.kick_votes[target];
    let mut out = Vec::new();
    for s in 0..4 {
        if let Some(p) = &room.seats[s] {
            if !p.is_bot && p.connected {
                if let Some(tx) = &p.tx {
                    let local_voters: Vec<usize> = voters.iter().map(|&v| local_seat(s, v)).collect();
                    out.push((
                        tx.clone(),
                        json!({
                            "type": "kick_vote_update",
                            "targetSeat": local_seat(s, target),
                            "votes": voters.len(),
                            "needed": 2,
                            "voters": local_voters,
                            "ts": ts,
                        })
                        .to_string(),
                    ));
                }
            }
        }
    }
    for sp in &room.spectators {
        out.push((
            sp.tx.clone(),
            json!({
                "type": "kick_vote_update",
                "targetSeat": target,
                "votes": voters.len(),
                "needed": 2,
                "voters": voters,
                "ts": ts,
            })
            .to_string(),
        ));
    }
    out
}

fn player_kicked_outbox(
    room: &Room,
    target: usize,
    name: &str,
    was_cheating: bool,
    voters: &[usize],
    remaining: &[usize],
    ts: u64,
) -> Vec<(Tx, String)> {
    let mut out = Vec::new();
    for s in 0..4 {
        if let Some(p) = &room.seats[s] {
            if !p.is_bot && p.connected {
                if let Some(tx) = &p.tx {
                    let local_voters: Vec<usize> = voters.iter().map(|&v| local_seat(s, v)).collect();
                    let local_rem: Vec<usize> = remaining.iter().map(|&v| local_seat(s, v)).collect();
                    out.push((
                        tx.clone(),
                        json!({
                            "type": "player_kicked",
                            "targetSeat": local_seat(s, target),
                            "name": name,
                            "wasCheating": was_cheating,
                            "voters": local_voters,
                            "remainingSeats": local_rem,
                            "ts": ts,
                        })
                        .to_string(),
                    ));
                }
            }
        }
    }
    for sp in &room.spectators {
        out.push((
            sp.tx.clone(),
            json!({
                "type": "player_kicked",
                "targetSeat": target,
                "name": name,
                "wasCheating": was_cheating,
                "voters": voters,
                "remainingSeats": remaining,
                "ts": ts,
            })
            .to_string(),
        ));
    }
    out
}

// Parse a card mention like "7♥", "7h", "7 of hearts", "Q♠".
fn parse_card_ref(text: &str) -> Option<(u8, u8, String)> {
    let mut norm = String::new();
    for ch in text.chars() {
        match ch {
            '♥' => norm.push_str(" h "),
            '♦' => norm.push_str(" d "),
            '♣' => norm.push_str(" c "),
            '♠' => norm.push_str(" s "),
            _ => norm.push(ch),
        }
    }
    let tokens: Vec<String> = norm
        .to_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty())
        .map(|t| t.to_string())
        .collect();
    let rank_of = |t: &str| -> Option<u8> {
        match t {
            "a" | "ace" => Some(1),
            "j" | "jack" => Some(11),
            "q" | "queen" => Some(12),
            "k" | "king" => Some(13),
            "2" => Some(2),
            "3" => Some(3),
            "4" => Some(4),
            "5" => Some(5),
            "6" => Some(6),
            "7" => Some(7),
            "8" => Some(8),
            "9" => Some(9),
            "10" => Some(10),
            _ => None,
        }
    };
    let suit_of = |t: &str| -> Option<u8> {
        match t {
            "h" | "heart" | "hearts" => Some(0),
            "d" | "diamond" | "diamonds" => Some(1),
            "c" | "club" | "clubs" => Some(2),
            "s" | "spade" | "spades" => Some(3),
            _ => None,
        }
    };
    // Combined tokens like "7h", "10s", "qs" (but not English words like "as").
    for t in &tokens {
        if t.len() >= 2 {
            let (head, tail) = t.split_at(t.len() - 1);
            let numeric = head.chars().all(|c| c.is_ascii_digit());
            if (numeric || matches!(head, "j" | "q" | "k")) && rank_of(head).is_some() {
                if let Some(s) = suit_of(tail) {
                    let r = rank_of(head).unwrap();
                    return Some((r, s, card_ref_label(r, s)));
                }
            }
        }
    }
    for i in 0..tokens.len() {
        if let Some(r) = rank_of(&tokens[i]) {
            let mut j = i + 1;
            if j < tokens.len() && tokens[j] == "of" {
                j += 1;
            }
            if j < tokens.len() {
                if let Some(s) = suit_of(&tokens[j]) {
                    return Some((r, s, card_ref_label(r, s)));
                }
            }
        }
    }
    None
}

// "give 7♥", "send me random", "hand me one": returns the rest of the request.
fn give_command_rest(text: &str) -> Option<String> {
    let trimmed = text.trim();
    let split_at = trimmed.find(char::is_whitespace).unwrap_or(trimmed.len());
    let verb = trimmed[..split_at].to_lowercase();
    if !matches!(verb.as_str(), "give" | "send" | "hand") {
        return None;
    }
    let mut rest = trimmed[split_at..].trim();
    if rest.eq_ignore_ascii_case("me") {
        rest = "";
    } else if rest.len() > 3 && rest[..3].eq_ignore_ascii_case("me ") {
        rest = rest[3..].trim();
    }
    Some(rest.to_string())
}

fn is_random_request(rest: &str) -> bool {
    let lower = rest
        .trim()
        .trim_matches(|c: char| !c.is_alphanumeric())
        .to_lowercase();
    if lower.is_empty() {
        return true;
    }
    let words: Vec<&str> = lower.split_whitespace().collect();
    let allowed = ["random", "any", "anything", "one", "a", "card", "me"];
    words.iter().all(|w| allowed.contains(w)) && words.iter().any(|w| !matches!(*w, "a" | "me"))
}

fn ids_from(msg: &Value) -> Vec<u32> {
    let raw = msg
        .get("ids")
        .or_else(|| msg.get("cardIds"))
        .cloned()
        .unwrap_or(json!([]));
    serde_json::from_value::<Vec<u32>>(raw).unwrap_or_default()
}

fn promote_host(room: &mut Room) {
    let host_present = room
        .seats
        .iter()
        .any(|s| s.as_ref().is_some_and(|p| !p.is_bot && p.token == room.host_token));
    if !host_present {
        if let Some(p) = room.seats.iter().flatten().find(|p| !p.is_bot) {
            room.host_token = p.token.clone();
        }
    }
}

fn keep_or_arm(room: &Room, old: &GameState, next: &mut GameState, reset: bool) {
    if reset || next.phase != old.phase || next.round != old.round || next.turn != old.turn {
        arm_clock(next, room);
    } else {
        next.deadline = old.deadline;
        next.timer_total = old.timer_total;
    }
}

// ---------- Actions inside a started room ----------

fn apply_action(
    room: &mut Room,
    seat: usize,
    msg: &Value,
    rng: &mut impl Rng,
) -> Result<Commit, EngineError> {
    if !room.started {
        return Err(err("not_started", "The match has not started yet."));
    }
    if room.is_bot_seat(seat) {
        return Err(err("bot_seat", "That seat is played by the house."));
    }
    let action = msg.get("action").and_then(|v| v.as_str()).unwrap_or("");
    if action == "reaction" {
        let idx = msg.get("idx").and_then(|v| v.as_u64()).unwrap_or(0) % 5;
        let mut out = Vec::new();
        for s in 0..4 {
            if let Some(p) = &room.seats[s] {
                if !p.is_bot && p.connected {
                    if let Some(tx) = &p.tx {
                        out.push((
                            tx.clone(),
                            json!({"type": "reaction", "seat": local_seat(s, seat), "idx": idx}).to_string(),
                        ));
                    }
                }
            }
        }
        for spec in &room.spectators {
            out.push((
                spec.tx.clone(),
                json!({"type": "reaction", "seat": seat, "idx": idx}).to_string(),
            ));
        }
        return Ok(Commit { outbox: out, epoch: room.epoch, sched: None });
    }
    let g = room
        .game
        .clone()
        .ok_or_else(|| err("no_game", "No game is running."))?;
    if g.kicked[seat] && !matches!(action, "newMatch" | "nextRound") {
        return Err(err("kicked", "You have been kicked from this round."));
    }
    room.last_active = now_ms();

    match action {
        "frich" => {
            if g.phase != "frich" || !g.frich {
                return Err(err("not_frich", "There is no frich vote now."));
            }
            let vote = msg.get("vote").and_then(|v| v.as_bool()).unwrap_or(false);
            room.frich_votes[seat] = Some(vote);
            let human_seats: Vec<usize> = (0..4).filter(|i| room.is_human_seat(*i)).collect();
            let all_humans_voted = human_seats.iter().all(|i| room.frich_votes[*i].is_some());
            let any_no = human_seats.iter().any(|i| room.frich_votes[*i] == Some(false));
            if !any_no && !all_humans_voted {
                room.last_event = Some(json!({"kind": "frich", "waiting": true, "seat": seat}));
                return Ok(Commit { outbox: state_outbox(room), epoch: room.epoch, sched: None });
            }
            // Any human "no" ends the vote for play; all-human-yes lets the house seats roll.
            let mut votes = [false; 4];
            for i in 0..4 {
                votes[i] = match room.frich_votes[i] {
                    Some(v) => v,
                    None => {
                        if room.is_bot_seat(i) {
                            rng.gen::<f64>() < 0.2
                        } else {
                            false
                        }
                    }
                };
            }
            let out = frich_vote(&g, &votes, rng)?;
            let mut next = out.state;
            if out.cancelled {
                if let Ok(done) = finish_dealing(&next) {
                    next = done;
                }
            }
            keep_or_arm(room, &g, &mut next, true);
            room.game = Some(next);
            room.frich_votes = [None; 4];
            room.last_event = Some(json!({"kind": "frich", "cancelled": out.cancelled}));
            Ok(commit_state(room, true))
        }
        "gift" => {
            let plan = g
                .joker_plan
                .clone()
                .ok_or_else(|| err("no_joker_plan", "There is no Joker to give."))?;
            if plan.seat != seat {
                return Err(err("not_your_joker", "Only the Farcha winner gives the leftover Jokers."));
            }
            let raw_kind = msg.get("kind").and_then(|v| v.as_str()).unwrap_or("centre");
            // Clients see seats rotated (local 0 is themselves); gifts use the
            // winner's local seat numbers, so map them back to actual seats.
            let kind = if raw_kind == "centre" {
                "centre".to_string()
            } else if let Ok(local) = raw_kind.parse::<usize>() {
                if local < 4 {
                    ((seat + local) % 4).to_string()
                } else {
                    raw_kind.to_string()
                }
            } else {
                raw_kind.to_string()
            };
            let out = gift_joker(&g, &kind)?;
            let mut next = out.state;
            keep_or_arm(room, &g, &mut next, false);
            room.game = Some(next);
            room.last_event = Some(json!({
                "kind": "gift",
                "seat": seat,
                "giftKind": raw_kind,
                "remaining": out.remaining,
                "done": out.done
            }));
            Ok(commit_state(room, true))
        }
        "nextRound" => {
            if g.joker_plan.is_some() {
                return Err(err("round_not_over", "Give the leftover Jokers first."));
            }
            if g.phase != "roundOver" {
                return Err(err("round_not_over", "The round is not over yet."));
            }
            if g.match_over {
                return Err(err("match_over", "The match is over. Start a new match."));
            }
            let dealt = next_round(&g, rng)?;
            let mut next = finish_dealing(&dealt)?;
            keep_or_arm(room, &g, &mut next, true);
            room.game = Some(next);
            room.frich_votes = [None; 4];
            room.kick_votes = Default::default();
            room.pending_asks.clear();
            room.show = None;
            room.last_event = Some(json!({"kind": "nextRound"}));
            Ok(commit_state(room, true))
        }
        "newMatch" => {
            if room.host_seat() != Some(seat) {
                return Err(err("not_host", "Only the host deals a new match."));
            }
            apply_room_settings(room, msg);
            let m = create_match_with(room_settings(room), rng);
            let mut next = begin_round_online(&m, rng)?;
            arm_clock(&mut next, room);
            room.game = Some(next);
            room.frich_votes = [None; 4];
            room.kick_votes = Default::default();
            room.pending_asks.clear();
            room.show = None;
            room.last_event = Some(json!({"kind": "newMatch"}));
            Ok(commit_state(room, true))
        }
        "draw" => {
            let out = draw(&g, seat, rng)?;
            let mut next = out.state;
            keep_or_arm(room, &g, &mut next, false);
            room.game = Some(next);
            room.last_event = Some(json!({
                "kind": "draw",
                "seat": seat,
                "card": out.card,
                "reshuffled": out.reshuffled
            }));
            Ok(commit_state(room, true))
        }
        "take" => {
            let out = take_discard(&g, seat)?;
            let mut next = out.state;
            keep_or_arm(room, &g, &mut next, false);
            room.game = Some(next);
            room.last_event = Some(json!({
                "kind": "take",
                "seat": seat,
                "card": out.card,
                "farcha": out.farcha
            }));
            Ok(commit_state(room, true))
        }
        "stage" => {
            let ids = ids_from(msg);
            let out = stage_meld(&g, seat, &ids)?;
            let mut next = out.state;
            keep_or_arm(room, &g, &mut next, false);
            room.game = Some(next);
            let mut ev = json!({
                "kind": "stage",
                "seat": seat,
                "action": out.action,
                "value": out.value,
                "groups": out.groups
            });
            if let Some(c) = &out.closing_card {
                ev["card"] = json!(c);
            }
            if let Some(n) = out.need {
                ev["need"] = json!(n);
            }
            if out.action == "farcha" {
                ev["complete"] = json!(out.complete);
            }
            room.last_event = Some(ev);
            Ok(commit_state(room, true))
        }
        "add" => {
            let idx = msg.get("meldIndex").and_then(|v| v.as_u64()).unwrap_or(9999) as usize;
            let ids = ids_from(msg);
            let out = add_to_meld(&g, seat, idx, &ids)?;
            let owner = out.state.melds[idx].owner;
            let mut next = out.state;
            keep_or_arm(room, &g, &mut next, false);
            room.game = Some(next);
            room.last_event = Some(json!({
                "kind": "add",
                "seat": seat,
                "owner": owner,
                "meldIndex": idx,
                "added": out.added
            }));
            Ok(commit_state(room, true))
        }
        "throw" => {
            let card_id = msg
                .get("cardId")
                .and_then(|v| v.as_u64())
                .ok_or_else(|| err("no_card", "No card chosen."))? as u32;
            let out = throw_card(&g, seat, card_id)?;
            let mut next = out.state;
            let closed = out.closed;
            let deuxieme = out.deuxieme;
            let reset = closed;
            keep_or_arm(room, &g, &mut next, reset);
            room.game = Some(next);
            if closed {
                auto_gift_if_bot_winner(room);
            }
            room.last_event = Some(json!({
                "kind": "throw",
                "seat": seat,
                "card": out.card,
                "deuxieme": deuxieme,
                "closed": closed,
                "winner": out.winner
            }));
            Ok(commit_state(room, true))
        }
        "pass" => {
            if g.phase != "play" || g.over {
                return Err(err("not_playing", "The round is not in play."));
            }
            if g.turn != seat {
                return Err(err("not_your_turn", "It is not your turn."));
            }
            if g.hands[seat].iter().any(|c| !c.is_joker()) {
                return Err(err("must_play", "You still hold normal cards — draw and throw one."));
            }
            let mut next = pass_turn(&g)?;
            keep_or_arm(room, &g, &mut next, true);
            room.game = Some(next);
            room.last_event = Some(json!({"kind": "pass", "seat": seat}));
            Ok(commit_state(room, true))
        }
        "centerPenalty" => {
            let out = center_penalty(&g, seat)?;
            let mut next = out.state;
            keep_or_arm(room, &g, &mut next, false);
            room.game = Some(next);
            room.last_event = Some(json!({"kind": "centerPenalty", "seat": seat, "penalty": out.penalty}));
            Ok(commit_state(room, true))
        }
        "ser9a-steal-deck" => {
            let out = ser9a_steal_deck(&g, seat, rng)?;
            let mut next = out.state;
            keep_or_arm(room, &g, &mut next, false);
            room.game = Some(next);
            room.last_event = Some(json!({
                "kind": "ser9a-deck",
                "seat": seat,
                "card": out.card,
                "reshuffled": out.reshuffled
            }));
            Ok(commit_state(room, true))
        }
        "ser9a-steal-pile" => {
            let out = ser9a_steal_pile(&g, seat)?;
            let mut next = out.state;
            keep_or_arm(room, &g, &mut next, false);
            room.game = Some(next);
            room.last_event = Some(json!({
                "kind": "ser9a-pile",
                "seat": seat,
                "card": out.card
            }));
            Ok(commit_state(room, true))
        }
        "ser9a-steal-neighbor" | "ser9a-steal-neighbour" => {
            let local = msg
                .get("from")
                .or_else(|| msg.get("seat"))
                .and_then(|v| v.as_u64())
                .ok_or_else(|| err("no_seat", "Choose the neighbour to take from."))? as usize;
            if local >= 4 {
                return Err(err("not_neighbor", "You can only take from the player on your right or your left."));
            }
            let victim = (seat + local) % 4;
            let out = ser9a_steal_neighbor(&g, seat, victim, rng)?;
            let mut next = out.state;
            keep_or_arm(room, &g, &mut next, false);
            room.game = Some(next);
            room.last_event = Some(json!({
                "kind": "ser9a-neighbor",
                "seat": seat,
                "from": victim,
                "card": out.card
            }));
            Ok(commit_state(room, true))
        }
        "ser9a-give" | "ser9a-give-card" => {
            let local = msg
                .get("to")
                .or_else(|| msg.get("seat"))
                .and_then(|v| v.as_u64())
                .ok_or_else(|| err("no_seat", "Choose the neighbour to give to."))? as usize;
            if local >= 4 {
                return Err(err("not_neighbor", "You can only give to the player on your right or your left."));
            }
            let to = (seat + local) % 4;
            let card_id = msg
                .get("cardId")
                .or_else(|| msg.get("id"))
                .and_then(|v| v.as_u64())
                .ok_or_else(|| err("no_card", "No card chosen."))? as u32;
            let out = ser9a_give_card(&g, seat, to, card_id)?;
            let mut next = out.state;
            keep_or_arm(room, &g, &mut next, false);
            room.game = Some(next);
            room.last_event = Some(json!({
                "kind": "ser9a-give",
                "seat": seat,
                "from": seat,
                "to": to,
                "count": 1,
                "card": out.card
            }));
            let ts = now_ms();
            let mut commit = commit_state(room, true);
            commit.outbox.extend(give_anim_outbox(room, seat, to, 1, ts));
            if let Some(show) = room.show.take() {
                commit.outbox.extend(ser9a_show_cancel_outbox(room, show.from, show.to, ts));
            }
            Ok(commit)
        }
        "ser9a_show" | "ser9a-show" | "show_card" => {
            if !room.ser9a || !g.ser9a {
                return Err(err("not_ser9a", "Showing a card is only allowed in Ser9a mode."));
            }
            if g.phase != "play" || g.over {
                return Err(err("not_playing", "The round is not in play."));
            }
            if g.kicked[seat] {
                return Err(err("kicked", "You have been kicked from this round."));
            }
            let ask_id = msg
                .get("askId")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let card_id = msg.get("cardId").and_then(|v| v.as_u64()).map(|v| v as u32);
            let (to, rank, suit): (usize, u8, u8) = if !ask_id.is_empty() {
                let ask = room
                    .pending_asks
                    .iter()
                    .find(|a| a.id == ask_id && a.to == seat)
                    .cloned()
                    .ok_or_else(|| err("no_ask", "That card request is no longer active."))?;
                (ask.from, ask.rank, ask.suit)
            } else {
                let local = msg
                    .get("to")
                    .or_else(|| msg.get("targetSeat"))
                    .and_then(|v| v.as_u64())
                    .ok_or_else(|| err("no_seat", "Choose the player to show the card to."))?
                    as usize;
                if local == 0 || local >= 4 {
                    return Err(err("bad_seat", "Choose another player at the table."));
                }
                let (r, s) = parse_card_payload(msg)
                    .ok_or_else(|| err("bad_card", "Specify a valid card (rank/suit or code)."))?;
                ((seat + local) % 4, r, s)
            };
            if to == seat {
                return Err(err("bad_seat", "Choose another player at the table."));
            }
            if g.kicked[to] {
                return Err(err("kicked", "That player has been kicked."));
            }
            let card = match card_id {
                Some(id) => g.hands[seat]
                    .iter()
                    .find(|c| c.id == id && !c.is_joker() && c.rank() == rank && c.suit() == suit)
                    .cloned(),
                None => g.hands[seat]
                    .iter()
                    .find(|c| !c.is_joker() && c.rank() == rank && c.suit() == suit)
                    .cloned(),
            }
            .ok_or_else(|| err("not_in_hand", "You do not have that card."))?;
            let ts = now_ms();
            let previous = room.show.take();
            room.show = Some(CardShow {
                from: seat,
                to,
                card: card.clone(),
                ask_id: ask_id.clone(),
                ts,
            });
            let mut out = Vec::new();
            if let Some(prev) = previous {
                if prev.from != seat || prev.to != to {
                    out.extend(ser9a_show_cancel_outbox(room, prev.from, prev.to, ts));
                }
            }
            if let Some(show) = room.show.as_ref() {
                out.extend(ser9a_show_outbox(room, show));
            }
            Ok(Commit { outbox: out, epoch: room.epoch, sched: None })
        }
        "ser9a_show_cancel" | "ser9a-show-cancel" | "ser9a-take-back" => {
            let show = room
                .show
                .clone()
                .ok_or_else(|| err("no_show", "No card is shown right now."))?;
            if seat != show.from && seat != show.to {
                return Err(err("not_allowed", "Only the two players in the request can do this."));
            }
            room.show = None;
            let ts = now_ms();
            let out = ser9a_show_cancel_outbox(room, show.from, show.to, ts);
            Ok(Commit { outbox: out, epoch: room.epoch, sched: None })
        }
        "ser9a_show_accept" | "ser9a-show-accept" | "accept_show" => {
            if !room.ser9a || !g.ser9a {
                return Err(err("not_ser9a", "Showing a card is only allowed in Ser9a mode."));
            }
            if g.phase != "play" || g.over {
                return Err(err("not_playing", "The round is not in play."));
            }
            let show = room
                .show
                .clone()
                .ok_or_else(|| err("no_show", "No card is shown right now."))?;
            if show.to != seat {
                return Err(err("not_allowed", "Only the player who asked can take the card."));
            }
            let out_give = ser9a_give_all(&g, show.from, show.to, show.card.suit(), show.card.rank())?;
            let count = out_give.cards.len();
            let first_card = out_give.cards[0].clone();
            let all_cards = out_give.cards.clone();
            let mut next = out_give.state;
            keep_or_arm(room, &g, &mut next, false);
            room.game = Some(next);
            room.show = None;
            if !show.ask_id.is_empty() {
                room.pending_asks.retain(|a| a.id != show.ask_id);
            } else {
                room.pending_asks.retain(|a| {
                    !(a.from == show.to
                        && a.to == show.from
                        && a.suit == show.card.suit()
                        && a.rank == show.card.rank())
                });
            }
            let ts = now_ms();
            room.last_event = Some(json!({
                "kind": "ser9a-give",
                "seat": show.from,
                "from": show.from,
                "to": show.to,
                "count": count,
                "card": first_card,
                "cards": all_cards,
            }));
            let mut commit = commit_state(room, true);
            commit.outbox.extend(give_anim_outbox(room, show.from, show.to, count, ts));
            let card_json = card_ref_json(show.card.rank(), show.card.suit());
            for viewer in [show.from, show.to] {
                if let Some(pl) = room.seats.get(viewer).and_then(|x| x.as_ref()) {
                    if !pl.is_bot && pl.connected {
                        if let Some(tx) = &pl.tx {
                            commit.outbox.push((
                                tx.clone(),
                                json!({
                                    "type": "ser9a_ask_resolved",
                                    "askId": show.ask_id,
                                    "from": local_seat(viewer, show.from),
                                    "to": local_seat(viewer, show.to),
                                    "count": count,
                                    "card": card_json,
                                    "ts": ts,
                                })
                                .to_string(),
                            ));
                        }
                    }
                }
            }
            Ok(commit)
        }
        "ser9a_ask" | "ser9a-ask" => {
            if !room.ser9a || !g.ser9a {
                return Err(err("not_ser9a", "Card asking is only allowed in Ser9a mode."));
            }
            if g.phase != "play" || g.over {
                return Err(err("not_playing", "The round is not in play."));
            }
            let local = msg
                .get("to")
                .or_else(|| msg.get("targetSeat"))
                .and_then(|v| v.as_u64())
                .ok_or_else(|| err("no_seat", "Choose a player to ask."))? as usize;
            if local == 0 || local >= 4 {
                return Err(err("bad_seat", "Choose another player at the table."));
            }
            let target = (seat + local) % 4;
            if g.kicked[target] {
                return Err(err("kicked", "That player has been kicked."));
            }
            if room.seats[target].is_none() {
                return Err(err("no_seat", "That seat is empty."));
            }
            let (rank, suit) = parse_card_payload(msg)
                .ok_or_else(|| err("bad_card", "Specify a valid card (rank/suit or code)."))?;
            let (_ask, out) = emit_ser9a_ask(room, seat, target, rank, suit);
            Ok(Commit { outbox: out, epoch: room.epoch, sched: None })
        }
        "give_all" | "ser9a_give_all" | "ser9a-give-all" => {
            if !room.ser9a || !g.ser9a {
                return Err(err("not_ser9a", "Giving cards is only allowed in Ser9a mode."));
            }
            let ask_id = msg.get("askId").and_then(|v| v.as_str()).map(|s| s.to_string());
            let (to, suit, rank, matched_ask_id): (usize, u8, u8, Option<String>) =
                if let Some(ref aid) = ask_id {
                    let ask = room
                        .pending_asks
                        .iter()
                        .find(|a| a.id == *aid && a.to == seat)
                        .ok_or_else(|| err("no_ask", "That card request is no longer active."))?;
                    (ask.from, ask.suit, ask.rank, Some(ask.id.clone()))
                } else {
                    let local = msg
                        .get("to")
                        .or_else(|| msg.get("targetSeat"))
                        .and_then(|v| v.as_u64())
                        .ok_or_else(|| err("no_seat", "Choose the player to give to."))? as usize;
                    if local == 0 || local >= 4 {
                        return Err(err("bad_seat", "Choose another player at the table."));
                    }
                    let target = (seat + local) % 4;
                    let (r, s) = parse_card_payload(msg)
                        .ok_or_else(|| err("bad_card", "Specify the card to give."))?;
                    (target, s, r, None)
                };
            let out = ser9a_give_all(&g, seat, to, suit, rank)?;
            let count = out.cards.len();
            let first_card = out.cards[0].clone();
            let all_cards = out.cards.clone();
            let mut next = out.state;
            keep_or_arm(room, &g, &mut next, false);
            room.game = Some(next);
            if let Some(ref aid) = matched_ask_id {
                room.pending_asks.retain(|a| a.id != *aid);
            } else {
                room.pending_asks
                    .retain(|a| !(a.from == to && a.to == seat && a.suit == suit && a.rank == rank));
            }
            let ts = now_ms();
            room.last_event = Some(json!({
                "kind": "ser9a-give",
                "seat": seat,
                "from": seat,
                "to": to,
                "count": count,
                "card": first_card,
                "cards": all_cards,
            }));
            let mut commit = commit_state(room, true);
            // Fast 4-player broadcast animation (no card leaked).
            commit.outbox.extend(give_anim_outbox(room, seat, to, count, ts));
            if let Some(show) = room.show.take() {
                commit.outbox.extend(ser9a_show_cancel_outbox(room, show.from, show.to, ts));
            }
            // Private resolution notification to asker and target only.
            let card_json = card_ref_json(rank, suit);
            for viewer in [seat, to] {
                if let Some(pl) = room.seats.get(viewer).and_then(|x| x.as_ref()) {
                    if !pl.is_bot && pl.connected {
                        if let Some(tx) = &pl.tx {
                            commit.outbox.push((
                                tx.clone(),
                                json!({
                                    "type": "ser9a_ask_resolved",
                                    "askId": matched_ask_id.clone().unwrap_or_default(),
                                    "from": local_seat(viewer, seat),
                                    "to": local_seat(viewer, to),
                                    "count": count,
                                    "card": card_json,
                                    "ts": ts,
                                })
                                .to_string(),
                            ));
                        }
                    }
                }
            }
            Ok(commit)
        }
        "vote_kick" | "vote-kick" => {
            // Vote-to-kick is only for offline games against the house bots.
            return Err(err(
                "kick_bots_only",
                "Vote-to-kick is only in games against bots, not online.",
            ));
            #[allow(unreachable_code)]
            if g.phase != "play" || g.over {
                return Err(err("not_playing", "You can only vote to kick during a round."));
            }
            let local = msg
                .get("targetSeat")
                .or_else(|| msg.get("target"))
                .and_then(|v| v.as_u64())
                .ok_or_else(|| err("no_seat", "Choose a player to vote to kick."))? as usize;
            if local == 0 || local >= 4 {
                return Err(err("bad_seat", "You cannot vote to kick yourself."));
            }
            let target = (seat + local) % 4;
            if room.seats[target].is_none() {
                return Err(err("no_seat", "That seat is empty."));
            }
            if g.kicked[target] {
                return Err(err("already_kicked", "That player has already been kicked."));
            }
            if !room.kick_votes[target].contains(&seat) {
                room.kick_votes[target].push(seat);
            }
            let ts = now_ms();
            let mut extra_out = kick_vote_update_outbox(room, target, ts);
            if room.kick_votes[target].len() >= 2 {
                let voters = room.kick_votes[target].clone();
                let was_cheating = is_player_cheating(&g, target);
                let name = seat_label(room, target);
                let mut next = g.clone();
                next.kicked[target] = true;
                if next.ser9a_stole == Some(target) {
                    next.ser9a_stole = None;
                }
                room.kick_votes[target].clear();
                for vlist in room.kick_votes.iter_mut() {
                    vlist.retain(|&v| v != target);
                }
                room.pending_asks.retain(|a| a.from != target && a.to != target);
                room.show = None;
                let remaining: Vec<usize> = (0..4).filter(|&s| !next.kicked[s]).collect();
                if remaining.len() <= 1 {
                    let winner = remaining.first().copied().unwrap_or(0);
                    next.over = true;
                    next.phase = "roundOver".to_string();
                    next.winner = Some(winner);
                    next.joker_plan = None;
                    let add = settlement(&next.hands, &next.opened, winner, &std::collections::BTreeMap::new());
                    next.add = Some(add);
                    for i in 0..4 {
                        next.scores[i] += add[i];
                    }
                    next.match_over = is_match_over(&next.scores, next.goal);
                    next.champion = if next.match_over { match_champion(&next.scores) } else { -1 };
                } else if next.turn == target {
                    next.jarey_first = false;
                    next.drawn = false;
                    next.farcha_laid = false;
                    next.farcha_option = None;
                    next.turn = next_active_seat(&next.kicked, target);
                }
                let turn_moved = next.turn != g.turn || next.over;
                keep_or_arm(room, &g, &mut next, turn_moved);
                room.game = Some(next);
                room.last_event = Some(json!({
                    "kind": "player_kicked",
                    "seat": target,
                    "name": name,
                    "wasCheating": was_cheating,
                }));
                let mut commit = commit_state(room, true);
                let mut all_out = extra_out;
                all_out.extend(player_kicked_outbox(room, target, &name, was_cheating, &voters, &remaining, ts));
                all_out.extend(commit.outbox);
                commit.outbox = all_out;
                return Ok(commit);
            }
            let mut commit = commit_state(room, false);
            extra_out.extend(commit.outbox);
            commit.outbox = extra_out;
            Ok(commit)
        }
        "ser9a-throw" => {
            let card_id = msg
                .get("cardId")
                .or_else(|| msg.get("id"))
                .and_then(|v| v.as_u64())
                .ok_or_else(|| err("no_card", "No card chosen."))? as u32;
            let out = ser9a_throw(&g, seat, card_id)?;
            let mut next = out.state;
            let closed = out.closed;
            let deuxieme = out.deuxieme;
            keep_or_arm(room, &g, &mut next, closed);
            room.game = Some(next);
            if closed {
                auto_gift_if_bot_winner(room);
            }
            room.last_event = Some(json!({
                "kind": "ser9a-throw",
                "seat": seat,
                "card": out.card,
                "deuxieme": deuxieme,
                "closed": closed,
                "winner": out.winner,
                "outOfTurn": g.turn != seat
            }));
            Ok(commit_state(room, true))
        }
        other => Err(err("unknown_action", &format!("Unknown table action: {other}"))),
    }
}

// ---------- Connection handlers ----------

async fn leave_current(state: &Shared, conn: &mut Conn) {
    let Some(code) = conn.room.take() else { return };
    let id = conn.id;
    let seat = conn.seat.take();
    conn.token = None;
    let mut rooms = state.rooms.lock().await;
    let Some(room) = rooms.get_mut(&code) else { return };
    room.last_active = now_ms();
    if seat.is_none() {
        room.spectators.retain(|s| s.conn_id != id);
        return;
    }
    let seat = seat.unwrap();
    let mine = room.seats[seat]
        .as_ref()
        .is_some_and(|p| p.conn_id == Some(id));
    if !mine {
        return;
    }
    if !room.started {
        room.seats[seat] = None;
        promote_host(room);
        let empty = room.seats.iter().all(|s| s.is_none());
        if empty {
            rooms.remove(&code);
            return;
        }
        let outbox = lobby_outbox(room);
        drop(rooms);
        send_outbox(outbox);
    } else {
        let name = room.seats[seat].as_ref().map(|p| p.name.clone()).unwrap_or_default();
        room.seats[seat] = Some(Player {
            token: String::new(),
            name: format!("{name} (bot)"),
            is_bot: true,
            connected: true,
            conn_id: None,
            tx: None,
        });
        promote_host(room);
        auto_gift_if_bot_winner(room);
        room.last_event = Some(json!({"kind": "left", "seat": seat, "name": name}));
        let commit = commit_state(room, true);
        drop(rooms);
        finish_commit(state, &code, commit);
    }
}

async fn handle_message(state: &Shared, conn: &mut Conn, v: &Value) {
    let typ = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
    match typ {
        "create" => {
            leave_current(state, conn).await;
            let name = clean_name(v.get("name"));
            let goal = valid_goal(v.get("goal"));
            let token = random_token();
            let mut rooms = state.rooms.lock().await;
            let mut code = random_code();
            while rooms.contains_key(&code) {
                code = random_code();
            }
            let mut room = Room::new(code.clone(), token.clone(), name, conn.tx.clone(), conn.id);
            room.goal = goal;
            apply_room_settings(&mut room, v);
            let payload = lobby_payload(&room, 0).to_string();
            rooms.insert(code.clone(), room);
            drop(rooms);
            conn.room = Some(code);
            conn.seat = Some(0);
            conn.token = Some(token);
            let _ = conn.tx.send(payload);
        }
        "join" => {
            leave_current(state, conn).await;
            let code = v
                .get("room")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim()
                .to_uppercase();
            let name = clean_name(v.get("name"));
            let token = v
                .get("token")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let mut rooms = state.rooms.lock().await;
            let Some(room) = rooms.get_mut(&code) else {
                send_err(&conn.tx, "no_room", "No table with that code. Check the link and try again.");
                return;
            };
            room.last_active = now_ms();
            if let Some(s) = room.seat_of_token(&token) {
                if let Some(p) = room.seats[s].as_mut() {
                    p.connected = true;
                    p.conn_id = Some(conn.id);
                    p.tx = Some(conn.tx.clone());
                }
                let lobby = lobby_payload(room, s).to_string();
                let outbox = if room.started { state_outbox(room) } else { lobby_outbox(room) };
                drop(rooms);
                conn.room = Some(code);
                conn.seat = Some(s);
                conn.token = Some(token);
                let _ = conn.tx.send(lobby);
                send_outbox(outbox);
                return;
            }
            if !room.started {
                let free = (0..4).find(|i| room.seats[*i].is_none());
                if let Some(s) = free {
                    let tk = random_token();
                    room.seats[s] = Some(Player {
                        token: tk.clone(),
                        name,
                        is_bot: false,
                        connected: true,
                        conn_id: Some(conn.id),
                        tx: Some(conn.tx.clone()),
                    });
                    let outbox = lobby_outbox(room);
                    drop(rooms);
                    conn.room = Some(code);
                    conn.seat = Some(s);
                    conn.token = Some(tk);
                    send_outbox(outbox);
                    return;
                }
            }
            // Full table or match in progress: watch as a spectator.
            room.spectators.push(Spectator {
                conn_id: conn.id,
                name: name.clone(),
                tx: conn.tx.clone(),
            });
            let payload = spectate_payload(room).to_string();
            drop(rooms);
            conn.room = Some(code);
            conn.seat = None;
            conn.token = None;
            let _ = conn.tx.send(payload);
        }
        "start" => {
            let Some(code) = conn.room.clone() else {
                send_err(&conn.tx, "no_room", "Sit at a table first.");
                return;
            };
            let Some(seat) = conn.seat else {
                send_err(&conn.tx, "spectator", "Only seated players can start the match.");
                return;
            };
            let goal_opt = v.get("goal").cloned();
            let res: Result<Commit, EngineError> = {
                let mut rooms = state.rooms.lock().await;
                match rooms.get_mut(&code) {
                    None => Err(err("no_room", "That table has closed.")),
                    Some(room) => {
                        if room.started {
                            Err(err("already_started", "The match already started."))
                        } else if room.host_seat() != Some(seat) {
                            Err(err("not_host", "Only the host starts the match."))
                        } else {
                            if goal_opt.is_some() {
                                room.goal = valid_goal(goal_opt.as_ref());
                            }
                            apply_room_settings(room, v);
                            room.fill_bots();
                            let mut rng = rand::rngs::StdRng::from_entropy();
                            let m = create_match_with(room_settings(room), &mut rng);
                            match begin_round_online(&m, &mut rng) {
                                Ok(next) => {
                                    room.game = Some(next);
                                    room.started = true;
                                    room.frich_votes = [None; 4];
                                    room.kick_votes = Default::default();
                                    room.pending_asks.clear();
                                    room.show = None;
                                    room.last_event = Some(json!({"kind": "start"}));
                                    let think_seconds = room.think_seconds;
                                    if let Some(game) = room.game.as_mut() {
                                        arm_clock_secs(game, think_seconds);
                                    }
                                    Ok(commit_state(room, true))
                                }
                                Err(e) => Err(e),
                            }
                        }
                    }
                }
            };
            match res {
                Ok(commit) => finish_commit(state, &code, commit),
                Err(e) => send_err(&conn.tx, e.code, &e.message),
            }
        }
        "setGoal" | "setSettings" | "settings" => {
            let Some(code) = conn.room.clone() else { return };
            let Some(seat) = conn.seat else { return };
            let outbox = {
                let mut rooms = state.rooms.lock().await;
                let Some(room) = rooms.get_mut(&code) else { return };
                if room.started || room.host_seat() != Some(seat) {
                    send_err(&conn.tx, "not_host", "Only the host sets the table before the deal.");
                    return;
                }
                apply_room_settings(room, v);
                lobby_outbox(room)
            };
            send_outbox(outbox);
        }
        "leave" => {
            leave_current(state, conn).await;
        }
        "action" => {
            let Some(code) = conn.room.clone() else {
                send_err(&conn.tx, "no_room", "Sit at a table first.");
                return;
            };
            let Some(seat) = conn.seat else {
                send_err(&conn.tx, "spectator", "You are watching this table.");
                return;
            };
            let mut rng = rand::rngs::StdRng::from_entropy();
            let res = {
                let mut rooms = state.rooms.lock().await;
                match rooms.get_mut(&code) {
                    Some(room) => apply_action(room, seat, v, &mut rng),
                    None => Err(err("no_room", "That table has closed.")),
                }
            };
            match res {
                Ok(commit) => finish_commit(state, &code, commit),
                Err(e) => send_err(&conn.tx, e.code, &e.message),
            }
        }
        "chat" => {
            let text = clean_chat_text(v.get("text"));
            if text.is_empty() {
                return;
            }
            let Some(code) = conn.room.clone() else { return };
            // Two-channel chat (NO /name required):
            // - channel: "direct" (or any non-null `to` local seat offset 1|2|3)
            //   delivers privately to sender and target only.
            // - channel: "table" (default) broadcasts to all 4 seats + spectators.
            let channel = v.get("channel").and_then(|x| x.as_str()).unwrap_or("");
            let to_opt = v.get("to").and_then(|x| x.as_u64());
            if channel == "direct" || to_opt.is_some() {
                let Some(to_local) = to_opt else {
                    send_err(&conn.tx, "no_seat", "Choose a player for direct chat.");
                    return;
                };
                let result: Result<(Vec<(Tx, String)>, Option<Commit>), EngineError> = {
                    let mut rooms = state.rooms.lock().await;
                    let Some(room) = rooms.get_mut(&code) else { return };
                    let seat = match conn.seat {
                        Some(s) => s,
                        None => {
                            drop(rooms);
                            send_err(&conn.tx, "spectator", "Only seated players can send direct messages.");
                            return;
                        }
                    };
                    if room.game.as_ref().is_some_and(|g| g.kicked[seat]) {
                        Err(err("kicked", "You have been kicked from this round."))
                    } else if to_local == 0 || to_local >= 4 {
                        Err(err("bad_seat", "Choose another player to message directly."))
                    } else if room.ser9a
                        && (seat + to_local as usize) % 4 != (seat + 1) % 4
                        && (seat + to_local as usize) % 4 != (seat + 3) % 4
                    {
                        Err(err("not_neighbor", "In Ser9a you can only chat with the player on your right or your left."))
                    } else {
                        let sender_name = match room.seats.get(seat).and_then(|p| p.as_ref()) {
                            Some(p) if !p.is_bot => p.name.clone(),
                            _ => return,
                        };
                        let target = (seat + to_local as usize) % 4;
                        let target_name = match room.seats.get(target).and_then(|p| p.as_ref()) {
                            Some(p) => p.name.clone(),
                            None => {
                                drop(rooms);
                                send_err(&conn.tx, "no_seat", "That seat is empty.");
                                return;
                            }
                        };
                        let ts = now_ms();
                        room.whispers.push(json!({
                            "from": seat,
                            "to": target,
                            "name": sender_name,
                            "text": text.clone(),
                            "ts": ts,
                        }));
                        if room.whispers.len() > 120 {
                            let excess = room.whispers.len() - 120;
                            room.whispers.drain(0..excess);
                        }
                        room.last_active = ts;
                        let mut out: Vec<(Tx, String)> = Vec::new();
                        for other in [seat, target] {
                            let Some(pl) = room.seats.get(other).and_then(|p| p.as_ref()) else { continue };
                            if pl.is_bot || !pl.connected {
                                continue;
                            }
                            let Some(tx) = &pl.tx else { continue };
                            let local_from = local_seat(other, seat);
                            let local_to = local_seat(other, target);
                            let shown = if seat == other { "You".to_string() } else { sender_name.clone() };
                            let payload = json!({
                                "type": "chat",
                                "channel": "direct",
                                "private": true,
                                "seat": local_from,
                                "to": local_to,
                                "name": shown,
                                "toName": target_name,
                                "text": text.clone(),
                                "ts": ts,
                            });
                            out.push((tx.clone(), payload.to_string()));
                        }

                        // In Ser9a mode, if the direct message mentions a specific card,
                        // emit a private `ser9a_ask` ONLY to asker and target.
                        let ser9a_active = room.ser9a
                            && room.game.as_ref().is_some_and(|g| g.ser9a && g.phase == "play" && !g.over);
                        if ser9a_active && !room.is_bot_seat(target) && give_command_rest(&text).is_none() {
                            if let Some((r, s, _)) = parse_card_ref(&text) {
                                let (_ask, ask_out) = emit_ser9a_ask(room, seat, target, r, s);
                                out.extend(ask_out);
                            }
                        } else if ser9a_active && !room.is_bot_seat(target) {
                            if let Some(rest) = give_command_rest(&text) {
                                if let Some((r, s, _)) = parse_card_ref(&rest) {
                                    let (_ask, ask_out) = emit_ser9a_ask(room, seat, target, r, s);
                                    out.extend(ask_out);
                                }
                            }
                        }

                        // A house bot answers a direct message honestly:
                        // questions get yes/no, give requests hand the card over.
                        let mut commit: Option<Commit> = None;
                        let mut commit_needed = false;
                        if room.is_bot_seat(target) && ser9a_active {
                            if let Some(g) = room.game.clone() {
                                let bot_name = target_name.clone();
                                let request = text.clone();
                                let mut rng = rand::rngs::StdRng::from_entropy();
                                let reply: String;
                                let max_cap = ser9a_hand_max(&g, seat);
                                if let Some(rest) = give_command_rest(&request) {
                                    let wants_random = is_random_request(&rest);
                                    let card_ref = if wants_random { None } else { parse_card_ref(&rest) };
                                    if !wants_random && card_ref.is_none() {
                                        reply = "Which card? Try: give 7♥ or give random.".to_string();
                                    } else if g.hands[target].is_empty() {
                                        reply = "I have no cards.".to_string();
                                    } else if g.hands[seat].len() >= max_cap {
                                        reply = format!("Your hand is full ({max_cap} cards).");
                                    } else if let Some((r, s, label)) = &card_ref {
                                        let found = g.hands[target]
                                            .iter()
                                            .find(|c| !c.is_joker() && c.rank() == *r && c.suit() == *s)
                                            .cloned();
                                        if let Some(card) = found {
                                            match ser9a_give_card(&g, target, seat, card.id) {
                                                Ok(res) => {
                                                    let mut next = res.state;
                                                    keep_or_arm(room, &g, &mut next, false);
                                                    room.game = Some(next);
                                                    room.last_event = Some(json!({
                                                        "kind": "ser9a-give",
                                                        "seat": target,
                                                        "from": target,
                                                        "to": seat,
                                                        "count": 1,
                                                        "card": res.card
                                                    }));
                                                    out.extend(give_anim_outbox(room, target, seat, 1, now_ms()));
                                                    commit_needed = true;
                                                    reply = format!("Here is {label}.");
                                                }
                                                Err(e) => reply = e.message,
                                            }
                                        } else {
                                            reply = format!("No, I do not have {label}.");
                                        }
                                    } else {
                                        let idx = if g.hands[target].len() > 1 {
                                            rng.gen_range(0..g.hands[target].len())
                                        } else {
                                            0
                                        };
                                        let card = g.hands[target][idx].clone();
                                        let label = card_label(&card);
                                        match ser9a_give_card(&g, target, seat, card.id) {
                                            Ok(res) => {
                                                let mut next = res.state;
                                                keep_or_arm(room, &g, &mut next, false);
                                                room.game = Some(next);
                                                room.last_event = Some(json!({
                                                    "kind": "ser9a-give",
                                                    "seat": target,
                                                    "from": target,
                                                    "to": seat,
                                                    "count": 1,
                                                    "card": res.card
                                                }));
                                                out.extend(give_anim_outbox(room, target, seat, 1, now_ms()));
                                                commit_needed = true;
                                                reply = format!("Here is {label}.");
                                            }
                                            Err(e) => reply = e.message,
                                        }
                                    }
                                } else if let Some((r, s, label)) = parse_card_ref(&request) {
                                    let found = g.hands[target]
                                        .iter()
                                        .find(|c| !c.is_joker() && c.rank() == r && c.suit() == s)
                                        .cloned();
                                    if let Some(card) = found {
                                        // The bot shows the asked card in the air in front of the asker.
                                        let show_ts = now_ms();
                                        room.show = Some(CardShow {
                                            from: target,
                                            to: seat,
                                            card: card.clone(),
                                            ask_id: String::new(),
                                            ts: show_ts,
                                        });
                                        if let Some(pl) = room.seats.get(seat).and_then(|p| p.as_ref()) {
                                            if !pl.is_bot && pl.connected {
                                                if let Some(tx) = &pl.tx {
                                                    out.push((
                                                        tx.clone(),
                                                        json!({
                                                            "type": "ser9a_show",
                                                            "from": local_seat(seat, target),
                                                            "to": 0,
                                                            "card": card_ref_json(r, s),
                                                            "cardId": card.id,
                                                            "askId": "",
                                                            "name": bot_name,
                                                            "toName": sender_name,
                                                            "ts": show_ts,
                                                        })
                                                        .to_string(),
                                                    ));
                                                }
                                            }
                                        }
                                        reply = format!("Yes, I have {label}. Look, here it is.");
                                    } else {
                                        reply = format!("No, I do not have {label}.");
                                    }
                                } else {
                                    reply = "Ok.".to_string();
                                }
                                let reply_ts = now_ms().max(ts + 1);
                                room.whispers.push(json!({
                                    "from": target,
                                    "to": seat,
                                    "name": bot_name,
                                    "text": reply.clone(),
                                    "ts": reply_ts,
                                }));
                                if room.whispers.len() > 120 {
                                    let excess = room.whispers.len() - 120;
                                    room.whispers.drain(0..excess);
                                }
                                if let Some(pl) = room.seats.get(seat).and_then(|p| p.as_ref()) {
                                    if !pl.is_bot && pl.connected {
                                        if let Some(tx) = &pl.tx {
                                            let payload = json!({
                                                "type": "chat",
                                                "channel": "direct",
                                                "private": true,
                                                "seat": local_seat(seat, target),
                                                "to": local_seat(seat, seat),
                                                "name": bot_name,
                                                "toName": sender_name,
                                                "text": reply,
                                                "ts": reply_ts,
                                            });
                                            out.push((tx.clone(), payload.to_string()));
                                        }
                                    }
                                }
                                if commit_needed {
                                    commit = Some(commit_state(room, true));
                                }
                            }
                        }
                        Ok((out, commit))
                    }
                };
                match result {
                    Ok((out, commit)) => {
                        send_outbox(out);
                        if let Some(c) = commit {
                            finish_commit(state, &code, c);
                        }
                    }
                    Err(e) => send_err(&conn.tx, e.code, &e.message),
                }
                return;
            }
            let outbox: Vec<(Tx, String)> = {
                let mut rooms = state.rooms.lock().await;
                let Some(room) = rooms.get_mut(&code) else { return };
                let (sender_seat, sender_name): (Option<usize>, String) = if let Some(s) = conn.seat {
                    match room.seats.get(s).and_then(|p| p.as_ref()) {
                        Some(p) if !p.is_bot => (Some(s), p.name.clone()),
                        _ => return,
                    }
                } else {
                    match room.spectators.iter().find(|sp| sp.conn_id == conn.id) {
                        Some(sp) => (None, sp.name.clone()),
                        None => return,
                    }
                };
                let ts = now_ms();
                let entry = json!({
                    "seat": match sender_seat { Some(s) => json!(s), None => Value::Null },
                    "name": sender_name,
                    "text": text.clone(),
                    "ts": ts,
                });
                room.chat.push(entry);
                const CHAT_HISTORY_CAP: usize = 80;
                if room.chat.len() > CHAT_HISTORY_CAP {
                    let excess = room.chat.len() - CHAT_HISTORY_CAP;
                    room.chat.drain(0..excess);
                }
                room.last_active = ts;
                let mut out = Vec::new();
                for (i, seat_opt) in room.seats.iter().enumerate() {
                    let Some(p) = seat_opt else { continue };
                    if p.is_bot || !p.connected {
                        continue;
                    }
                    let Some(tx) = &p.tx else { continue };
                    let seat_val: i64 = match sender_seat {
                        Some(s) => local_seat(i, s) as i64,
                        None => -1,
                    };
                    let shown = if sender_seat == Some(i) { "You".to_string() } else { sender_name.clone() };
                    let payload = json!({
                        "type": "chat",
                        "channel": "table",
                        "private": false,
                        "seat": seat_val,
                        "name": shown,
                        "text": text.clone(),
                        "ts": ts,
                    });
                    out.push((tx.clone(), payload.to_string()));
                }
                let spec_seat: i64 = match sender_seat {
                    Some(s) => s as i64,
                    None => -1,
                };
                for sp in &room.spectators {
                    let payload = json!({
                        "type": "chat",
                        "channel": "table",
                        "private": false,
                        "seat": spec_seat,
                        "name": sender_name.clone(),
                        "text": text.clone(),
                        "ts": ts,
                    });
                    out.push((sp.tx.clone(), payload.to_string()));
                }
                out
            };
            send_outbox(outbox);
        }
        "ping" => send_json(&conn.tx, json!({"type": "pong"})),
        _ => send_err(&conn.tx, "unknown", "Unknown message."),
    }
}

async fn cleanup_conn(state: &Shared, conn: &mut Conn) {
    let Some(code) = conn.room.take() else { return };
    let id = conn.id;
    let seat = conn.seat.take();
    conn.token = None;
    let mut rooms = state.rooms.lock().await;
    let Some(room) = rooms.get_mut(&code) else { return };
    room.last_active = now_ms();
    if seat.is_none() {
        room.spectators.retain(|s| s.conn_id != id);
        return;
    }
    let seat = seat.unwrap();
    let mine = room.seats[seat]
        .as_ref()
        .is_some_and(|p| p.conn_id == Some(id));
    if !mine {
        return;
    }
    if !room.started {
        room.seats[seat] = None;
        promote_host(room);
        let empty = room.seats.iter().all(|s| s.is_none());
        if empty {
            rooms.remove(&code);
            return;
        }
        let outbox = lobby_outbox(room);
        drop(rooms);
        send_outbox(outbox);
    } else {
        if let Some(p) = room.seats[seat].as_mut() {
            p.connected = false;
            p.conn_id = None;
            p.tx = None;
        }
        let outbox = state_outbox(room);
        drop(rooms);
        send_outbox(outbox);
    }
}

// ---------- WebSocket + HTTP ----------

async fn handle_socket(socket: WebSocket, state: Shared) {
    let id = state.next_conn.fetch_add(1, Ordering::SeqCst);
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let writer = tokio::spawn(async move {
        while let Some(text) = rx.recv().await {
            if sink.send(Message::Text(text)).await.is_err() {
                break;
            }
        }
    });
    let mut conn = Conn { id, tx, room: None, seat: None, token: None };
    while let Some(Ok(msg)) = stream.next().await {
        match msg {
            Message::Text(text) => {
                if let Ok(v) = serde_json::from_str::<Value>(&text) {
                    handle_message(&state, &mut conn, &v).await;
                }
            }
            Message::Close(_) => break,
            _ => {}
        }
    }
    cleanup_conn(&state, &mut conn).await;
    // Drop our sender so the writer can finish, then stop it.
    conn.room = None;
    drop(conn);
    writer.abort();
}

async fn ws_handler(ws: WebSocketUpgrade, State(state): State<Shared>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state))
}

async fn health(State(state): State<Shared>) -> impl IntoResponse {
    let rooms = state.rooms.lock().await;
    axum::Json(json!({"ok": true, "rooms": rooms.len()}))
}

fn static_dir() -> PathBuf {
    if let Ok(p) = std::env::var("RAMI_STATIC") {
        if !p.trim().is_empty() {
            return PathBuf::from(p);
        }
    }
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."))
}

#[tokio::main]
async fn main() {
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(4175);
    let state = Arc::new(AppState {
        rooms: Mutex::new(HashMap::new()),
        next_conn: AtomicU64::new(1),
    });
    let janitor = state.clone();
    tokio::spawn(async move {
        let mut iv = tokio::time::interval(Duration::from_secs(300));
        loop {
            iv.tick().await;
            let mut rooms = janitor.rooms.lock().await;
            let now = now_ms();
            rooms.retain(|_, r| {
                let any_human = r
                    .seats
                    .iter()
                    .any(|s| s.as_ref().is_some_and(|p| !p.is_bot && p.connected))
                    || !r.spectators.is_empty();
                any_human || now.saturating_sub(r.last_active) < 6 * 3600 * 1000
            });
        }
    });
    let app = Router::new()
        .route("/api/health", get(health))
        .route("/ws", get(ws_handler))
        .with_state(state)
        .fallback_service(ServeDir::new(static_dir()));
    let addr = std::net::SocketAddr::from(([0, 0, 0, 0], port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .unwrap_or_else(|e| panic!("could not bind port {port}: {e}"));
    println!("Dar Rami online server on http://127.0.0.1:{port} (WebSocket: /ws)");
    println!("Serving files from {}", static_dir().display());
    axum::serve(listener, app).await.unwrap();
}
