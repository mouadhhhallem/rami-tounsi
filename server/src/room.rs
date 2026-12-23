// Rooms, per-player state rotation, private-hand sanitising and WS payloads.

use crate::rules::*;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use tokio::sync::mpsc;

pub type Tx = mpsc::UnboundedSender<String>;

pub struct Player {
    pub token: String,
    pub name: String,
    pub is_bot: bool,
    pub connected: bool,
    pub conn_id: Option<u64>,
    pub tx: Option<Tx>,
}

pub struct Spectator {
    pub conn_id: u64,
    pub name: String,
    pub tx: Tx,
}

pub struct Room {
    pub code: String,
    pub host_token: String,
    pub goal: u32,
    pub started: bool,
    pub seats: [Option<Player>; 4],
    pub spectators: Vec<Spectator>,
    pub game: Option<GameState>,
    pub frich_votes: [Option<bool>; 4],
    pub epoch: u64,
    pub last_event: Option<Value>,
    pub chat: Vec<Value>,
    pub created_at: u64,
    pub last_active: u64,
}

impl Room {
    pub fn new(code: String, token: String, name: String, tx: Tx, conn_id: u64) -> Self {
        let host = Player {
            token: token.clone(),
            name,
            is_bot: false,
            connected: true,
            conn_id: Some(conn_id),
            tx: Some(tx),
        };
        Room {
            code,
            host_token: token,
            goal: TARGETS[0],
            started: false,
            seats: [Some(host), None, None, None],
            spectators: Vec::new(),
            game: None,
            frich_votes: [None; 4],
            epoch: 0,
            last_event: None,
            chat: Vec::new(),
            created_at: now_ms(),
            last_active: now_ms(),
        }
    }

    pub fn seat_of_token(&self, token: &str) -> Option<usize> {
        if token.is_empty() {
            return None;
        }
        self.seats
            .iter()
            .position(|seat| seat.as_ref().is_some_and(|p| !p.is_bot && p.token == token))
    }

    pub fn is_bot_seat(&self, seat: usize) -> bool {
        self.seats[seat].as_ref().is_some_and(|p| p.is_bot)
    }

    pub fn is_human_seat(&self, seat: usize) -> bool {
        self.seats[seat].as_ref().is_some_and(|p| !p.is_bot)
    }

    pub fn connected_humans(&self) -> usize {
        self.seats
            .iter()
            .filter(|s| s.as_ref().is_some_and(|p| !p.is_bot && p.connected))
            .count()
    }

    pub fn host_seat(&self) -> Option<usize> {
        self.seats.iter().position(|s| {
            s.as_ref().is_some_and(|p| !p.is_bot && p.token == self.host_token)
        })
    }

    pub fn fill_bots(&mut self) {
        let bot_names = ["You", "Sinek", "Am Salah", "Khalti Zohra"];
        for seat in 0..4 {
            if self.seats[seat].is_none() {
                self.seats[seat] = Some(Player {
                    token: String::new(),
                    name: bot_names[seat].to_string(),
                    is_bot: true,
                    connected: true,
                    conn_id: None,
                    tx: None,
                });
            }
        }
    }
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn local_seat(viewer: usize, actual: usize) -> usize {
    (actual + 4 - viewer) % 4
}

pub fn seat_label(room: &Room, actual: usize) -> String {
    match &room.seats[actual] {
        Some(p) => p.name.clone(),
        None => format!("Seat {}", actual + 1),
    }
}

pub fn viewer_names(room: &Room, viewer: usize) -> [String; 4] {
    std::array::from_fn(|local| {
        let actual = (viewer + local) % 4;
        if local == 0 {
            "You".to_string()
        } else {
            seat_label(room, actual)
        }
    })
}

fn rotate_gifts(map: &BTreeMap<String, u32>, viewer: usize) -> BTreeMap<String, u32> {
    let mut out = BTreeMap::new();
    for (k, v) in map {
        let nk = if k == "centre" {
            k.clone()
        } else if let Ok(seat) = k.parse::<usize>() {
            local_seat(viewer, seat).to_string()
        } else {
            k.clone()
        };
        out.insert(nk, *v);
    }
    out
}

fn rotate_state(g: &GameState, viewer: usize, _room: &Room, msg: &str) -> Value {
    let loc = |a: usize| local_seat(viewer, a);
    let mut s = g.clone();
    s.dealer = loc(g.dealer);
    s.turn = loc(g.turn);
    s.winner = g.winner.map(loc);
    s.champion = if g.champion >= 0 { loc(g.champion as usize) as i32 } else { -1 };
    s.scores = std::array::from_fn(|l| g.scores[(viewer + l) % 4]);
    s.opened = std::array::from_fn(|l| g.opened[(viewer + l) % 4]);
    let hand_counts: [usize; 4] =
        std::array::from_fn(|l| g.hands[(viewer + l) % 4].len());
    s.hands = std::array::from_fn(|l| if l == 0 { g.hands[viewer].clone() } else { Vec::new() });
    let stock_count = g.stock.len();
    s.stock = Vec::new();
    for m in s.melds.iter_mut() {
        m.owner = loc(m.owner);
    }
    s.farcha_option = match &g.farcha_option {
        Some(f) if f.seat == viewer => {
            let mut f2 = f.clone();
            f2.seat = 0;
            Some(f2)
        }
        _ => None,
    };
    s.joker_plan = g.joker_plan.as_ref().map(|p| JokerPlan {
        remaining: p.remaining,
        gifts: rotate_gifts(&p.gifts, viewer),
        seat: loc(p.seat),
    });
    s.gifts = g.gifts.as_ref().map(|gifts| rotate_gifts(gifts, viewer));
    s.add = g.add.map(|add| std::array::from_fn(|l| add[(viewer + l) % 4]));
    s.msg = msg.to_string();
    s.deadline = g.deadline;
    s.timer_total = g.timer_total;
    let mut v = serde_json::to_value(&s).unwrap_or_else(|_| json!({}));
    if let Some(obj) = v.as_object_mut() {
        obj.insert("handCounts".to_string(), json!(hand_counts));
        obj.insert("stockCount".to_string(), json!(stock_count));
    }
    v
}

// Chat history rotated for a viewer. `Some(viewer)` is a seated human (own
// messages show as "You", seats are local offsets); `None` is a spectator
// (actual seats and real names).
pub fn chat_history(room: &Room, viewer: Option<usize>) -> Vec<Value> {
    room.chat
        .iter()
        .map(|entry| {
            let actual = entry.get("seat").and_then(|v| v.as_u64()).map(|s| s as usize);
            let name = entry.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let text = entry.get("text").cloned().unwrap_or_else(|| json!(""));
            let ts = entry.get("ts").cloned().unwrap_or(Value::Null);
            match (viewer, actual) {
                (Some(v), Some(a)) => {
                    let local = local_seat(v, a);
                    let shown = if a == v { "You" } else { name };
                    json!({"seat": local, "name": shown, "text": text, "ts": ts})
                }
                (Some(_), None) => json!({"seat": -1, "name": name, "text": text, "ts": ts}),
                (None, Some(a)) => json!({"seat": a, "name": name, "text": text, "ts": ts}),
                (None, None) => json!({"seat": -1, "name": name, "text": text, "ts": ts}),
            }
        })
        .collect()
}

fn rotate_event(event: &Value, viewer: usize) -> Value {
    let mut ev = event.clone();
    if let Some(obj) = ev.as_object_mut() {
        for key in ["seat", "owner", "winner"] {
            if let Some(n) = obj.get(key).and_then(|v| v.as_u64()) {
                obj.insert(key.to_string(), json!(local_seat(viewer, n as usize)));
            }
        }
    }
    ev
}

pub fn lobby_payload(room: &Room, viewer: usize) -> Value {
    let seats: Vec<Value> = (0..4)
        .map(|i| match &room.seats[i] {
            Some(p) => json!({
                "seat": i,
                "name": p.name,
                "isBot": p.is_bot,
                "connected": p.connected,
                "isHost": !p.is_bot && p.token == room.host_token,
            }),
            None => Value::Null,
        })
        .collect();
    let token = room.seats[viewer]
        .as_ref()
        .filter(|p| !p.is_bot)
        .map(|p| p.token.clone())
        .unwrap_or_default();
    json!({
        "type": "lobby",
        "room": {
            "code": room.code,
            "seat": viewer,
            "token": token,
            "host": token == room.host_token,
            "goal": room.goal,
            "started": room.started,
            "seats": seats,
        },
        "chat": chat_history(room, Some(viewer)),
    })
}

pub fn state_payload(room: &Room, viewer: usize, msg: &str) -> Value {
    let g = match &room.game {
        Some(g) => g,
        None => return json!({}),
    };
    let token = room.seats[viewer]
        .as_ref()
        .filter(|p| !p.is_bot)
        .map(|p| p.token.clone())
        .unwrap_or_default();
    let seats: Vec<Value> = (0..4)
        .map(|i| match &room.seats[i] {
            Some(p) => json!({
                "seat": local_seat(viewer, i),
                "name": p.name,
                "isBot": p.is_bot,
                "connected": p.connected,
                "isHost": !p.is_bot && p.token == room.host_token,
            }),
            None => Value::Null,
        })
        .collect();
    let event = room.last_event.as_ref().map(|e| {
        let mut ev = rotate_event(e, viewer);
        // A drawn card is private: only the drawer's own client may see which
        // card came from el carta. Rivals just see that a card was drawn.
        let kind = e.get("kind").and_then(|v| v.as_str()).unwrap_or("");
        let actor = e.get("seat").and_then(|v| v.as_u64()).unwrap_or(u64::MAX) as usize;
        if kind == "draw" && actor != viewer {
            if let Some(obj) = ev.as_object_mut() {
                obj.remove("card");
            }
        }
        ev
    });
    json!({
        "type": "state",
        "room": {
            "code": room.code,
            "seat": viewer,
            "token": token,
            "host": token == room.host_token,
            "goal": room.goal,
            "started": true,
            "seats": seats,
        },
        "names": viewer_names(room, viewer),
        "state": rotate_state(g, viewer, room, msg),
        "event": event,
        "now": now_ms(),
        "chat": chat_history(room, Some(viewer)),
    })
}

pub fn lobby_outbox(room: &Room) -> Vec<(Tx, String)> {
    let mut out = Vec::new();
    for seat in 0..4 {
        if let Some(p) = &room.seats[seat] {
            if p.is_bot || !p.connected {
                continue;
            }
            if let Some(tx) = &p.tx {
                out.push((tx.clone(), lobby_payload(room, seat).to_string()));
            }
        }
    }
    for s in &room.spectators {
        out.push((s.tx.clone(), spectate_payload(room).to_string()));
    }
    out
}

pub fn state_outbox(room: &Room) -> Vec<(Tx, String)> {
    let mut out = Vec::new();
    let Some(g) = &room.game else {
        return out;
    };
    for seat in 0..4 {
        if let Some(p) = &room.seats[seat] {
            if p.is_bot || !p.connected {
                continue;
            }
            if let Some(tx) = &p.tx {
                let msg = msg_for(room, seat, g, room.last_event.as_ref());
                out.push((tx.clone(), state_payload(room, seat, &msg).to_string()));
            }
        }
    }
    for s in &room.spectators {
        out.push((s.tx.clone(), spectate_payload(room).to_string()));
    }
    out
}

fn seat_rows(room: &Room, viewer: Option<usize>) -> Vec<Value> {
    (0..4)
        .map(|i| match &room.seats[i] {
            Some(p) => {
                let local = viewer.map(|v| local_seat(v, i)).unwrap_or(i);
                json!({
                    "seat": local,
                    "name": p.name,
                    "isBot": p.is_bot,
                    "connected": p.connected,
                    "isHost": !p.is_bot && p.token == room.host_token,
                })
            }
            None => Value::Null,
        })
        .collect()
}

// Spectator view: table and thrown pile are public, every hand stays hidden.
pub fn spectate_payload(room: &Room) -> Value {
    let Some(g) = &room.game else {
        return json!({
            "type": "spectator",
            "room": {
                "code": room.code,
                "seat": -1,
                "host": false,
                "goal": room.goal,
                "started": false,
                "seats": seat_rows(room, None),
            },
            "chat": chat_history(room, None),
        });
    };
    let msg = msg_for(room, usize::MAX, g, room.last_event.as_ref());
    let mut base = state_payload(room, 0, &msg);
    if let Some(obj) = base.as_object_mut() {
        obj.insert("type".to_string(), json!("spectator"));
        obj.insert("chat".to_string(), json!(chat_history(room, None)));
        obj.insert(
            "names".to_string(),
            json!((0..4).map(|i| seat_label(room, i)).collect::<Vec<_>>()),
        );
        if let Some(room_obj) = obj.get_mut("room").and_then(|r| r.as_object_mut()) {
            room_obj.insert("seat".to_string(), json!(-1));
            room_obj.insert("token".to_string(), json!(""));
            room_obj.insert("host".to_string(), json!(false));
            room_obj.insert("seats".to_string(), json!(seat_rows(room, None)));
            room_obj.insert("spectator".to_string(), json!(true));
        }
        if let Some(state_obj) = obj.get_mut("state").and_then(|s| s.as_object_mut()) {
            state_obj.insert("hands".to_string(), json!([[], [], [], []]));
            state_obj.insert("farchaOption".to_string(), Value::Null);
            state_obj.insert("deal".to_string(), Value::Null);
            state_obj.insert(
                "handCounts".to_string(),
                json!(g.hands.iter().map(|h| h.len()).collect::<Vec<_>>()),
            );
        }
    }
    base
}

fn group_label(group: &[Card]) -> String {
    let ranks = ["", "A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
    let normal: Vec<&Card> = group.iter().filter(|c| !c.is_joker()).collect();
    if !normal.is_empty() && normal.iter().all(|c| c.rank() == normal[0].rank()) {
        return format!("Set {}s", ranks[normal[0].rank() as usize]);
    }
    let ace_high =
        normal.iter().any(|c| c.rank() == 1) && normal.iter().any(|c| c.rank() == 13);
    let mut sorted = group.to_vec();
    sorted.sort_by_key(|c| {
        if c.is_joker() {
            99
        } else if c.rank() == 1 {
            if ace_high { 14 } else { 1 }
        } else {
            c.rank() as i32
        }
    });
    let labels: Vec<String> = sorted
        .iter()
        .map(|c| {
            if c.is_joker() {
                "Joker".to_string()
            } else {
                ranks[c.rank() as usize].to_string()
            }
        })
        .collect();
    format!("Run {}", labels.join("-"))
}

pub fn describe_groups(groups: &[Vec<Card>]) -> String {
    groups
        .iter()
        .map(|g| group_label(g))
        .collect::<Vec<_>>()
        .join(" + ")
}

pub fn parse_cards(v: &Value) -> Vec<Card> {
    serde_json::from_value::<Vec<Card>>(v.clone()).unwrap_or_default()
}

fn card_of(e: &Value) -> String {
    e.get("card")
        .and_then(|c| serde_json::from_value::<Card>(c.clone()).ok())
        .map(|c| card_label(&c))
        .unwrap_or_default()
}

pub fn msg_for(room: &Room, viewer: usize, g: &GameState, event: Option<&Value>) -> String {
    let Some(e) = event else {
        return fallback_msg(room, viewer, g);
    };
    let kind = e.get("kind").and_then(|v| v.as_str()).unwrap_or("");
    let actor = e.get("seat").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
    let who = if actor == viewer {
        "You".to_string()
    } else {
        seat_label(room, actor)
    };
    let deux = if e.get("deuxieme").and_then(|v| v.as_bool()).unwrap_or(false) {
        " Deuxième!"
    } else {
        ""
    };
    match kind {
        "start" => format!("Match started — play to {}.", g.goal),
        "nextRound" => "New round — good luck.".to_string(),
        "newMatch" => format!("New match — play to {}.", g.goal),
        "frich" => {
            if g.phase == "frich" {
                if e.get("waiting").and_then(|v| v.as_bool()).unwrap_or(false) {
                    let seat = e.get("seat").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                    format!("{} voted yes — waiting for the table…", seat_label(room, seat))
                } else {
                    "Frich vote: look at your cards and vote.".to_string()
                }
            } else if e.get("cancelled").and_then(|v| v.as_bool()).unwrap_or(false) {
                "All four said frich: the deal is cancelled — fresh cards.".to_string()
            } else {
                "The table plays on.".to_string()
            }
        }
        "draw" => {
            let card = card_of(e);
            if actor == viewer {
                if e.get("reshuffled").and_then(|v| v.as_bool()).unwrap_or(false) {
                    format!(
                        "El carta was empty: shuffled the thrown pile into a new deck and drew {card}. Lay melds on the Tapis, or throw a card."
                    )
                } else {
                    format!(
                        "You drew {card}. Lay melds on the Tapis, or drag a card to the thrown pile to throw."
                    )
                }
            } else {
                format!("{who} drew from el carta.")
            }
        }
        "take" => {
            let card = card_of(e);
            if actor == viewer {
                if e.get("farcha").and_then(|v| v.as_bool()).unwrap_or(false) {
                    format!(
                        "You took {card} from the pile. Farcha ready: drag a card to the Tapis to lay your melds, then throw your last card."
                    )
                } else {
                    format!(
                        "You took {card} from the pile. Drag a meld to the Tapis to open Man3a."
                    )
                }
            } else {
                format!("{who} took {card} from the pile.")
            }
        }
        "stage" => {
            let action = e.get("action").and_then(|v| v.as_str()).unwrap_or("melds");
            let groups: Vec<Vec<Card>> = e
                .get("groups")
                .map(parse_cards)
                .map(|flat| {
                    // groups is Vec<Vec<Card>>, parse_cards only handles flat; re-parse below
                    let _ = flat;
                    Vec::new()
                })
                .unwrap_or_default();
            let groups = if groups.is_empty() {
                serde_json::from_value::<Vec<Vec<Card>>>(e.get("groups").cloned().unwrap_or(json!([])))
                    .unwrap_or_default()
            } else {
                groups
            };
            let summary = describe_groups(&groups);
            let value = e.get("value").and_then(|v| v.as_i64()).unwrap_or(0);
            if action == "farcha" {
                let closing = card_of(e);
                if actor == viewer {
                    format!(
                        "Farcha! Melds laid: {summary}. Drag your closing card ({closing}) to the thrown pile."
                    )
                } else {
                    format!("{who} laid Farcha melds: {summary}.")
                }
            } else if action == "man3a" {
                let need = e.get("need").and_then(|v| v.as_i64()).unwrap_or(value + 1);
                if actor == viewer {
                    format!("Man3a! Opened with {value}: {summary}. Next Man3a: {need}.")
                } else {
                    format!("{who} opened Man3a with {value}: {summary}.")
                }
            } else if actor == viewer {
                format!("Melds laid: {summary}. Drag a card to the thrown pile to throw.")
            } else {
                format!("{who} laid melds: {summary}.")
            }
        }
        "add" => {
            let added = e.get("added").map(parse_cards).unwrap_or_default();
            let desc = if added.len() == 1 {
                card_label(&added[0])
            } else {
                format!("{} cards", added.len())
            };
            let owner = e.get("owner").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            let owner_txt = if owner == viewer {
                "your".to_string()
            } else {
                format!("{}'s", seat_label(room, owner))
            };
            if actor == viewer {
                format!("Added {desc} to {owner_txt} meld.")
            } else {
                format!("{who} added {desc} to {owner_txt} meld.")
            }
        }
        "throw" => {
            let card = card_of(e);
            let closed = e.get("closed").and_then(|v| v.as_bool()).unwrap_or(false);
            let took = e.get("took").and_then(|v| v.as_bool()).unwrap_or(false);
            if closed {
                format!("{who} closed with {card} — Farcha!")
            } else if took {
                format!("{who} took the thrown card and threw {card}.{deux}")
            } else {
                format!("{who} threw {card}.{deux}")
            }
        }
        "timeout" => {
            if e.get("passed").and_then(|v| v.as_bool()).unwrap_or(false) {
                format!("{who} had only Jokers and passed.")
            } else {
                let card = card_of(e);
                if actor == viewer {
                    format!("Time is up: you threw {card}.{deux}")
                } else {
                    format!("{who} ran out of time and threw {card}.{deux}")
                }
            }
        }
        "pass" => format!("{who} has only Jokers and passes."),
        "farcha" => {
            let value = e.get("value").and_then(|v| v.as_i64()).unwrap_or(0);
            if actor == viewer {
                format!("Farcha! You declared Farcha with {value} pts.")
            } else {
                format!("{who} declared Farcha with {value} pts.")
            }
        }
        "left" => {
            let who_left = e.get("name").and_then(|v| v.as_str()).unwrap_or("A player");
            format!("{who_left} left the table — a house bot took the seat.")
        }
        "gift" => {
            if g.joker_plan.is_none() {
                let winner = g.winner.unwrap_or(0);
                format!("Jokers given — {} wins the round.", seat_label(room, winner))
            } else if actor == viewer {
                let remaining = e.get("remaining").and_then(|v| v.as_u64()).unwrap_or(0);
                format!("Joker given. {remaining} left to give.")
            } else {
                format!("{who} is giving leftover Jokers…")
            }
        }
        "giftTimeout" => format!("{who}'s leftover Jokers were given automatically."),
        "centerPenalty" => format!("{who} put a card in the centre: +50."),
        _ => fallback_msg(room, viewer, g),
    }
}

pub fn fallback_msg(room: &Room, viewer: usize, g: &GameState) -> String {
    if g.phase == "frich" && g.frich {
        "Frich vote: look at your cards and vote.".to_string()
    } else if g.phase == "play" && !g.over {
        if g.turn == viewer {
            "Your turn.".to_string()
        } else {
            format!("Waiting for {}…", seat_label(room, g.turn))
        }
    } else if g.joker_plan.is_some() {
        let winner = g.winner.unwrap_or(0);
        if winner == viewer {
            "Farcha! Choose what to do with each leftover Joker.".to_string()
        } else {
            format!("Waiting for {} to give leftover Jokers…", seat_label(room, winner))
        }
    } else if g.phase == "roundOver" {
        "Round over.".to_string()
    } else {
        String::new()
    }
}
