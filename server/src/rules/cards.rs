#![allow(dead_code)]
// Pure card, meld and solver rules ported from engine/rami-engine.js.
// Card shape matches the browser engine: { s, r, id } or { j, d, id }.

use rand::Rng;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};

pub const SEATS: usize = 4;
pub const HAND_SIZE_OTHER: usize = 14;
pub const HAND_SIZE_DEALER: usize = 15;
pub const TARGETS: [u32; 4] = [601, 1001, 1201, 1501];
pub const INITIAL_MAN3A: i32 = 71;
pub const JOKER_KAF_POINTS: i32 = 20;
pub const UNOPENED_PENALTY: i32 = 100;
pub const JOKER_GIFT_BONUS: i32 = 100;
pub const JOKER_CENTRE_BONUS: i32 = 50;
pub const MIN_MELD: usize = 3;
pub const MAX_SET: usize = 4;
pub const MAX_RUN: usize = 13;
pub const CENTER_PLACEMENT_PENALTY: i32 = 50;
pub const NEG: i32 = -1_000_000_000;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Card {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub s: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub r: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub j: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub d: Option<u8>,
    pub id: u32,
}

impl Card {
    pub fn normal(s: u8, r: u8, id: u32) -> Self {
        Card { s: Some(s), r: Some(r), j: None, d: None, id }
    }
    pub fn joker(d: u8, id: u32) -> Self {
        Card { s: None, r: None, j: Some(1), d: Some(d), id }
    }
    pub fn is_joker(&self) -> bool {
        self.j.is_some()
    }
    pub fn suit(&self) -> u8 {
        self.s.unwrap_or(0)
    }
    pub fn rank(&self) -> u8 {
        self.r.unwrap_or(0)
    }
}

pub fn card_points(rank: u8) -> i32 {
    if rank == 1 || rank >= 10 { 10 } else { rank as i32 }
}

pub fn run_points(rank: u8) -> i32 {
    if rank == 1 { 1 } else { card_points(rank) }
}

pub fn kaf_points(hand: &[Card]) -> i32 {
    hand.iter()
        .map(|c| if c.is_joker() { JOKER_KAF_POINTS } else { card_points(c.rank()) })
        .sum()
}

pub fn build_deck() -> Vec<Card> {
    let mut deck = Vec::with_capacity(108);
    let mut id = 0u32;
    for _copy in 0..2 {
        for s in 0..4u8 {
            for r in 1..=13u8 {
                deck.push(Card::normal(s, r, id));
                id += 1;
            }
        }
        for d in 0..2u8 {
            deck.push(Card::joker(d, id));
            id += 1;
        }
    }
    deck
}

pub fn shuffle(mut deck: Vec<Card>, rng: &mut impl Rng) -> Vec<Card> {
    for i in (1..deck.len()).rev() {
        let j = rng.gen_range(0..=i);
        deck.swap(i, j);
    }
    deck
}

// Deal for El Jarey: dealer takes 3 first, then 2-card batches around the table.
pub fn deal(deck: Vec<Card>, dealer: usize) -> ([Vec<Card>; 4], Vec<Card>) {
    let mut stock = deck;
    let mut hands: [Vec<Card>; 4] = Default::default();
    let cap = |i: usize| if i == dealer { HAND_SIZE_DEALER } else { HAND_SIZE_OTHER };
    let take = |stock: &mut Vec<Card>, hands: &mut [Vec<Card>; 4], i: usize, n: usize| {
        for _ in 0..n {
            if let Some(card) = stock.first().cloned() {
                stock.remove(0);
                hands[i].push(card);
            }
        }
    };
    take(&mut stock, &mut hands, dealer, 3);
    let mut p = 1usize;
    while hands.iter().enumerate().any(|(i, h)| h.len() < cap(i)) {
        let i = (dealer + p) % 4;
        if hands[i].len() < cap(i) {
            take(&mut stock, &mut hands, i, 2);
        }
        p += 1;
    }
    (hands, stock)
}

fn set_value(naturals: &[&Card], l: usize) -> i32 {
    if l > MAX_SET || naturals.is_empty() {
        return 0;
    }
    let r = naturals[0].rank();
    if !naturals.iter().all(|c| c.rank() == r) {
        return 0;
    }
    let suits: HashSet<u8> = naturals.iter().map(|c| c.suit()).collect();
    if suits.len() != naturals.len() {
        return 0;
    }
    l as i32 * card_points(r)
}

fn run_value(naturals: &[&Card], jokers: usize) -> i32 {
    if naturals.is_empty() {
        return 0;
    }
    let suits: HashSet<u8> = naturals.iter().map(|c| c.suit()).collect();
    if suits.len() != 1 {
        return 0;
    }
    if naturals.iter().filter(|c| c.rank() == 1).count() > 1 {
        return 0;
    }
    let l = naturals.len() + jokers;
    if l > MAX_RUN {
        return 0;
    }
    let mut best = 0;
    for ace_high in [false, true] {
        let v: Vec<i32> = naturals
            .iter()
            .map(|c| if ace_high && c.rank() == 1 { 14 } else { c.rank() as i32 })
            .collect();
        let uniq: HashSet<i32> = v.iter().copied().collect();
        if uniq.len() != v.len() {
            continue;
        }
        let lo = *v.iter().min().unwrap();
        let top = *v.iter().max().unwrap();
        let max_rank = if ace_high { 14 } else { 13 };
        let min_start = if ace_high { 2 } else { 1 };
        let s_min = std::cmp::max(min_start, top - l as i32 + 1);
        let s_max = std::cmp::min(lo, max_rank - l as i32 + 1);
        for start in s_min..=s_max {
            let mut missing = 0usize;
            let mut previous_missing = false;
            let mut adjacent_jokers = false;
            let mut total = 0i32;
            for p in start..start + l as i32 {
                let is_missing = !v.contains(&p);
                if is_missing {
                    missing += 1;
                    if previous_missing {
                        adjacent_jokers = true;
                    }
                }
                previous_missing = is_missing;
                total += run_points(p as u8);
            }
            if missing == jokers && !adjacent_jokers {
                best = std::cmp::max(best, total);
            }
        }
    }
    best
}

// Validate a meld and return its value, or 0 when invalid.
pub fn score_meld(cards: &[Card]) -> i32 {
    let l = cards.len();
    if l < MIN_MELD {
        return 0;
    }
    let naturals: Vec<&Card> = cards.iter().filter(|c| !c.is_joker()).collect();
    let jokers = l - naturals.len();
    if naturals.is_empty() {
        return 0;
    }
    // One Joker per meld at most: two Jokers in one meld do not count.
    if jokers > MAX_JOKERS_PER_MELD {
        return 0;
    }
    std::cmp::max(set_value(&naturals, l), run_value(&naturals, jokers))
}

/// One Joker per meld at most.
pub const MAX_JOKERS_PER_MELD: usize = 1;

/// Canonical reading of a run: one consecutive window (highest value, then
/// lowest start), the same window `order_meld_cards` displays.
struct RunWindow {
    start: i32,
    end: i32,
    ace_high: bool,
    joker_rank: Option<i32>,
    min_start: i32,
    max_rank: i32,
}

fn run_window(cards: &[Card]) -> Option<RunWindow> {
    let naturals: Vec<&Card> = cards.iter().filter(|c| !c.is_joker()).collect();
    let jokers = cards.len() - naturals.len();
    let l = cards.len();
    if naturals.is_empty() || l > MAX_RUN {
        return None;
    }
    let suit0 = naturals[0].suit();
    if !naturals.iter().all(|c| c.suit() == suit0) {
        return None;
    }
    let mut ranks: Vec<u8> = naturals.iter().map(|c| c.rank()).collect();
    ranks.sort_unstable();
    ranks.dedup();
    if ranks.len() != naturals.len() {
        return None;
    }
    let mut best: Option<(i32, i32, RunWindow)> = None;
    for ace_high in [false, true] {
        if ace_high && !naturals.iter().any(|c| c.rank() == 1) {
            continue;
        }
        let v: Vec<i32> = naturals
            .iter()
            .map(|c| if ace_high && c.rank() == 1 { 14 } else { c.rank() as i32 })
            .collect();
        let lo = *v.iter().min().unwrap();
        let top = *v.iter().max().unwrap();
        let max_rank = if ace_high { 14 } else { 13 };
        let min_start = if ace_high { 2 } else { 1 };
        let s_min = std::cmp::max(min_start, top - l as i32 + 1);
        let s_max = std::cmp::min(lo, max_rank - l as i32 + 1);
        for start in s_min..=s_max {
            let mut missing = 0usize;
            let mut previous_missing = false;
            let mut adjacent = false;
            let mut total = 0i32;
            let mut joker_rank: Option<i32> = None;
            for p in start..start + l as i32 {
                let is_missing = !v.contains(&p);
                if is_missing {
                    missing += 1;
                    joker_rank = Some(p);
                    if previous_missing {
                        adjacent = true;
                    }
                }
                previous_missing = is_missing;
                total += run_points(p as u8);
            }
            if missing != jokers || adjacent {
                continue;
            }
            let better = match &best {
                None => true,
                Some((bt, bs, _)) => total > *bt || (total == *bt && start < *bs),
            };
            if better {
                best = Some((
                    total,
                    start,
                    RunWindow {
                        start,
                        end: start + l as i32 - 1,
                        ace_high,
                        joker_rank: if missing > 0 { joker_rank } else { None },
                        min_start,
                        max_rank,
                    },
                ));
            }
        }
    }
    best.map(|(_, _, w)| w)
}

/// May `card` be added to the table meld `meld_cards`? The meld has one reading
/// (canonical window). A card fits only just before the first rank, just after
/// the last rank, in the Joker's seat, or (sets) as a same-rank unused suit.
/// A Joker never goes after a high Ace and never joins a meld that already has
/// a Joker. Mirrors `canExtendMeld` in engine/rami-engine.js.
pub fn can_extend_meld(meld_cards: &[Card], card: &Card) -> bool {
    if meld_cards.len() < MIN_MELD {
        return false;
    }
    let mut next: Vec<Card> = meld_cards.to_vec();
    next.push(card.clone());
    if score_meld(&next) <= 0 {
        return false;
    }
    let naturals: Vec<&Card> = meld_cards.iter().filter(|c| !c.is_joker()).collect();
    if naturals.is_empty() {
        return false;
    }
    let r0 = naturals[0].rank();
    if naturals.iter().all(|c| c.rank() == r0) {
        return true;
    }
    let w = match run_window(meld_cards) {
        Some(w) => w,
        None => return false,
    };
    let can_shift =
        w.start - 1 >= w.min_start || w.end + 1 <= w.max_rank || (!w.ace_high && w.end + 1 == 14);
    if card.is_joker() {
        if w.joker_rank.is_some() {
            return false;
        }
        return can_shift;
    }
    let p = if w.ace_high && card.rank() == 1 { 14 } else { card.rank() as i32 };
    if p == w.start - 1 && w.start - 1 >= w.min_start {
        return true;
    }
    if p == w.end + 1 && w.end + 1 <= w.max_rank {
        return true;
    }
    if !w.ace_high && card.rank() == 1 && w.end + 1 == 14 {
        return true;
    }
    if let Some(jr) = w.joker_rank {
        if p == jr {
            return can_shift;
        }
    }
    false
}

pub fn is_pure_trise(cards: &[Card]) -> bool {
    if cards.len() < MIN_MELD || cards.iter().any(|c| c.is_joker()) {
        return false;
    }
    let suits: HashSet<u8> = cards.iter().map(|c| c.suit()).collect();
    if suits.len() != 1 {
        return false;
    }
    let ranks: HashSet<u8> = cards.iter().map(|c| c.rank()).collect();
    if ranks.len() != cards.len() {
        return false;
    }
    score_meld(cards) > 0
}

pub fn has_pure_trise(groups: &[Vec<Card>]) -> bool {
    groups.iter().any(|g| is_pure_trise(g))
}

// Display order for a laid meld:
// - sets are grouped by suit, Jokers after the natural cards;
// - runs are ordered in their real sequence. The Joker sits exactly in the
//   missing rank (never after the Ace or at the end of the run), and the Ace
//   is only ever first (A-2-3) or last (10-J-Q-K-A).
pub fn order_meld_cards(cards: &[Card]) -> Vec<Card> {
    if cards.is_empty() {
        return Vec::new();
    }
    let naturals: Vec<&Card> = cards.iter().filter(|c| !c.is_joker()).collect();
    let jokers: Vec<&Card> = cards.iter().filter(|c| c.is_joker()).collect();
    if naturals.is_empty() {
        return cards.to_vec();
    }
    if naturals.iter().all(|c| c.rank() == naturals[0].rank()) {
        let mut sorted = naturals.clone();
        sorted.sort_by_key(|c| c.suit());
        let mut out: Vec<Card> = sorted.into_iter().cloned().collect();
        out.extend(jokers.into_iter().cloned());
        return out;
    }
    let l = cards.len() as i32;
    let mut best: Option<(i32, bool, i32)> = None;
    for ace_high in [false, true] {
        let vals: Vec<i32> = naturals
            .iter()
            .map(|c| if ace_high && c.rank() == 1 { 14 } else { c.rank() as i32 })
            .collect();
        let present: HashSet<i32> = vals.iter().copied().collect();
        if present.len() != vals.len() {
            continue;
        }
        let lo = *vals.iter().min().unwrap();
        let top = *vals.iter().max().unwrap();
        let max_rank = if ace_high { 14 } else { 13 };
        let min_start = if ace_high { 2 } else { 1 };
        let s_min = std::cmp::max(min_start, top - l + 1);
        let s_max = std::cmp::min(lo, max_rank - l + 1);
        for start in s_min..=s_max {
            let mut missing = 0usize;
            let mut previous_missing = false;
            let mut adjacent = false;
            let mut total = 0i32;
            for p in start..start + l {
                let is_missing = !present.contains(&p);
                if is_missing {
                    missing += 1;
                    if previous_missing {
                        adjacent = true;
                    }
                }
                previous_missing = is_missing;
                total += run_points(p as u8);
            }
            if missing != jokers.len() || adjacent {
                continue;
            }
            let replace = match best {
                None => true,
                Some((_, _, best_total)) if total > best_total => true,
                Some((best_start, _, best_total)) if total == best_total && start < best_start => true,
                _ => false,
            };
            if replace {
                best = Some((start, ace_high, total));
            }
        }
    }
    let Some((start, ace_high, _)) = best else {
        let fallback_high =
            naturals.iter().any(|c| c.rank() == 1) && naturals.iter().any(|c| c.rank() >= 10);
        let key = |c: &Card| -> i32 {
            if c.rank() == 1 {
                if fallback_high { 14 } else { 1 }
            } else {
                c.rank() as i32
            }
        };
        let mut sorted = naturals.clone();
        sorted.sort_by_key(|c| key(c));
        let mut out: Vec<Card> = sorted.into_iter().cloned().collect();
        out.extend(jokers.into_iter().cloned());
        return out;
    };
    let mut logical: HashMap<i32, Card> = HashMap::new();
    for c in &naturals {
        let v = if ace_high && c.rank() == 1 { 14 } else { c.rank() as i32 };
        logical.insert(v, (*c).clone());
    }
    let mut out = Vec::with_capacity(cards.len());
    let mut ji = 0usize;
    for p in start..start + l {
        if let Some(c) = logical.get(&p) {
            out.push(c.clone());
        } else if ji < jokers.len() {
            out.push(jokers[ji].clone());
            ji += 1;
        }
    }
    while ji < jokers.len() {
        out.push(jokers[ji].clone());
        ji += 1;
    }
    out
}

#[derive(Clone, Debug)]
struct MeldMask {
    mask: u32,
    value: i32,
    pure: bool,
    saved: i32,
}

fn meld_list(hand: &[Card]) -> Vec<MeldMask> {
    let n = hand.len();
    let mut seen: HashSet<u32> = HashSet::new();
    let mut list = Vec::new();
    let mut push_mask = |indices: &[usize]| {
        let mut mask = 0u32;
        for &i in indices {
            mask |= 1u32 << i;
        }
        if !seen.insert(mask) {
            return;
        }
        let cards: Vec<Card> = indices.iter().map(|&i| hand[i].clone()).collect();
        let value = score_meld(&cards);
        if value > 0 {
            let pure = is_pure_trise(&cards);
            let saved = kaf_points(&cards);
            list.push(MeldMask { mask, value, pure, saved });
        }
    };
    let mut jokers: Vec<usize> = Vec::new();
    let mut by_rank: HashMap<u8, Vec<usize>> = HashMap::new();
    let mut by_suit: [Vec<usize>; 4] = Default::default();
    for (i, c) in hand.iter().enumerate() {
        if c.is_joker() {
            jokers.push(i);
        } else {
            by_rank.entry(c.rank()).or_default().push(i);
            by_suit[c.suit() as usize].push(i);
        }
    }
    // Sets: 3 or 4 cards of same rank, distinct suits, at most 1 Joker.
    for idxs in by_rank.values() {
        let mut by_s: Vec<Vec<usize>> = vec![Vec::new(); 4];
        for &i in idxs {
            by_s[hand[i].suit() as usize].push(i);
        }
        let suits: Vec<usize> = (0..4).filter(|&s| !by_s[s].is_empty()).collect();
        fn dfs_set(
            pos: usize,
            suits: &[usize],
            by_s: &[Vec<usize>],
            jokers: &[usize],
            chosen: &mut Vec<usize>,
            push_mask: &mut impl FnMut(&[usize]),
        ) {
            if chosen.len() >= 2 && chosen.len() <= MAX_SET {
                if chosen.len() >= 3 {
                    push_mask(chosen);
                }
                if chosen.len() < MAX_SET {
                    for &ji in jokers {
                        chosen.push(ji);
                        push_mask(chosen);
                        chosen.pop();
                    }
                }
            }
            if chosen.len() == MAX_SET {
                return;
            }
            for k in pos..suits.len() {
                for &idx in &by_s[suits[k]] {
                    chosen.push(idx);
                    dfs_set(k + 1, suits, by_s, jokers, chosen, push_mask);
                    chosen.pop();
                }
            }
        }
        let mut chosen = Vec::new();
        dfs_set(0, &suits, &by_s, &jokers, &mut chosen, &mut push_mask);
    }
    // Runs: 3..13 cards of same suit, Ace low or high, at most 1 Joker.
    for suit_idxs in &by_suit {
        if suit_idxs.len() < 2 {
            continue;
        }
        for ace_high in [false, true] {
            let mut by_val: HashMap<i32, Vec<usize>> = HashMap::new();
            let mut has_ace = false;
            for &i in suit_idxs {
                let r = hand[i].rank();
                if r == 1 {
                    has_ace = true;
                }
                let v = if ace_high && r == 1 { 14 } else { r as i32 };
                by_val.entry(v).or_default().push(i);
            }
            if ace_high && !has_ace {
                continue;
            }
            let min_v = if ace_high { 2 } else { 1 };
            let max_v = if ace_high { 14 } else { 13 };
            for start in min_v..=(max_v - MIN_MELD as i32 + 1) {
                let end_limit = (start + MAX_RUN as i32 - 1).min(max_v);
                for end in (start + MIN_MELD as i32 - 1)..=end_limit {
                    let mut missing = 0usize;
                    let mut slot_lists: Vec<&[usize]> = Vec::new();
                    for v in start..=end {
                        if let Some(arr) = by_val.get(&v) {
                            slot_lists.push(arr.as_slice());
                        } else {
                            missing += 1;
                            if missing > MAX_JOKERS_PER_MELD {
                                break;
                            }
                        }
                    }
                    if missing > MAX_JOKERS_PER_MELD || (missing > 0 && jokers.is_empty()) {
                        continue;
                    }
                    fn dfs_run(
                        pos: usize,
                        slot_lists: &[&[usize]],
                        missing: usize,
                        jokers: &[usize],
                        cur: &mut Vec<usize>,
                        push_mask: &mut impl FnMut(&[usize]),
                    ) {
                        if pos == slot_lists.len() {
                            if missing == 0 {
                                push_mask(cur);
                            } else {
                                for &ji in jokers {
                                    cur.push(ji);
                                    push_mask(cur);
                                    cur.pop();
                                }
                            }
                            return;
                        }
                        for &idx in slot_lists[pos] {
                            cur.push(idx);
                            dfs_run(pos + 1, slot_lists, missing, jokers, cur, push_mask);
                            cur.pop();
                        }
                    }
                    let mut cur = Vec::new();
                    dfs_run(0, &slot_lists, missing, &jokers, &mut cur, &mut push_mask);
                }
            }
        }
    }
    let _ = n;
    list
}

#[derive(Clone, Copy, Debug, Default)]
pub struct SplitOpts {
    pub exact: bool,
    pub require_pure_trise: bool,
    pub must_keep: bool,
}

#[derive(Clone, Debug)]
pub struct Split {
    pub value: i32,
    pub groups: Vec<Vec<Card>>,
}

fn solve_split(hand: &[Card], opts: SplitOpts) -> Split {
    let n = hand.len();
    if n > 19 {
        return Split { value: NEG, groups: vec![] };
    }
    let list = meld_list(hand);
    let mut memo: HashMap<(u32, bool, bool), (i32, Vec<u32>)> = HashMap::new();

    fn best(
        mask: u32,
        need_pure: bool,
        kept: bool,
        opts: SplitOpts,
        list: &[MeldMask],
        memo: &mut HashMap<(u32, bool, bool), (i32, Vec<u32>)>,
    ) -> (i32, Vec<u32>) {
        if mask == 0 {
            if need_pure || (opts.must_keep && !kept) {
                return (NEG, vec![]);
            }
            return (0, vec![]);
        }
        let key = (mask, need_pure, kept);
        if let Some(hit) = memo.get(&key) {
            return hit.clone();
        }
        let low = mask & mask.wrapping_neg();
        let mut result = (NEG, vec![]);
        if !opts.exact {
            let skipped = best(mask ^ low, need_pure, true, opts, list, memo);
            if skipped.0 > NEG {
                result = skipped;
            }
        }
        for meld in list {
            if meld.mask & low == 0 || meld.mask & mask != meld.mask {
                continue;
            }
            let rest = best(mask ^ meld.mask, need_pure && !meld.pure, kept, opts, list, memo);
            if rest.0 > NEG && rest.0 + meld.value > result.0 {
                let mut masks = Vec::with_capacity(rest.1.len() + 1);
                masks.push(meld.mask);
                masks.extend(rest.1);
                result = (rest.0 + meld.value, masks);
            }
        }
        memo.insert(key, result.clone());
        result
    }

    let (value, masks) = best((1 << n) - 1, opts.require_pure_trise, false, opts, &list, &mut memo);
    let groups = masks
        .iter()
        .map(|m| {
            hand.iter()
                .enumerate()
                .filter(|(i, _)| (m >> i) & 1 == 1)
                .map(|(_, c)| c.clone())
                .collect::<Vec<Card>>()
        })
        .collect();
    Split { value, groups }
}

pub fn find_best_meld_split(hand: &[Card], opts: SplitOpts) -> Split {
    solve_split(hand, opts)
}

pub fn find_best_opening(hand: &[Card], need: i32) -> Option<Split> {
    let r = solve_split(
        hand,
        SplitOpts { exact: false, require_pure_trise: true, must_keep: true },
    );
    if r.value >= need { Some(r) } else { None }
}

pub fn next_man3a(laid_value: i32) -> i32 {
    laid_value + 1
}

#[derive(Clone, Debug)]
pub struct Farcha {
    pub value: i32,
    pub groups: Vec<Vec<Card>>,
    pub closing_card: Card,
    pub leftover_jokers: Vec<Card>,
}

// Farcha from a 14-card hand, or 15 after taking the latest thrown card.
pub fn find_farcha(hand: &[Card], allow_extra: bool) -> Option<Farcha> {
    let n = hand.len();
    if n != HAND_SIZE_OTHER && !(allow_extra && n == HAND_SIZE_OTHER + 1) {
        return None;
    }
    let mut best: Option<Farcha> = None;
    for close_idx in 0..n {
        if hand[close_idx].is_joker() {
            continue;
        }
        let rest: Vec<usize> = (0..n).filter(|i| *i != close_idx).collect();
        let rest_jokers: Vec<usize> = rest.iter().copied().filter(|i| hand[*i].is_joker()).collect();
        let k = rest_jokers.len();
        for sub in 0..(1u32 << k) {
            let leftover_idx: Vec<usize> = rest_jokers
                .iter()
                .enumerate()
                .filter(|(b, _)| (sub >> b) & 1 == 1)
                .map(|(_, i)| *i)
                .collect();
            let leftover: HashSet<usize> = leftover_idx.iter().copied().collect();
            let meld_cards: Vec<Card> = rest
                .iter()
                .filter(|i| !leftover.contains(i))
                .map(|i| hand[*i].clone())
                .collect();
            let r = solve_split(
                &meld_cards,
                SplitOpts { exact: true, require_pure_trise: true, must_keep: false },
            );
            if r.value <= NEG {
                continue;
            }
            if best.as_ref().map(|b| r.value > b.value).unwrap_or(true) {
                best = Some(Farcha {
                    value: r.value,
                    groups: r.groups,
                    closing_card: hand[close_idx].clone(),
                    leftover_jokers: leftover_idx.iter().map(|i| hand[*i].clone()).collect(),
                });
            }
        }
    }
    best
}

pub fn resolve_frich(votes: &[bool; 4]) -> bool {
    votes.iter().all(|v| *v)
}

pub fn joker_gifts_valid(leftover_jokers: usize, gifts: &BTreeMap<String, u32>, winner: usize) -> bool {
    let mut total = 0u32;
    for (key, count) in gifts {
        if key != "centre" {
            let ok = matches!(key.as_str(), "0" | "1" | "2" | "3") && key != &winner.to_string();
            if !ok {
                return false;
            }
        }
        total += *count;
    }
    total as usize <= leftover_jokers
}

#[derive(Clone, Debug)]
pub struct LayOff {
    pub remaining: Vec<Card>,
    pub groups: Vec<Vec<Card>>,
}

type LayOffMemo = HashMap<(u32, bool), (i32, usize, Vec<u32>)>;

fn lay_off_best(
    mask: u32,
    kept: bool,
    list: &[MeldMask],
    memo: &mut LayOffMemo,
) -> (i32, usize, Vec<u32>) {
    if mask == 0 {
        if kept {
            return (0, 0, Vec::new());
        }
        return (NEG, 0, Vec::new());
    }
    let key = (mask, kept);
    if let Some(hit) = memo.get(&key) {
        return hit.clone();
    }
    let low = mask & mask.wrapping_neg();
    let mut res = lay_off_best(mask ^ low, true, list, memo);
    for meld in list {
        if meld.mask & low == 0 || meld.mask & mask != meld.mask {
            continue;
        }
        let rest = lay_off_best(mask ^ meld.mask, kept, list, memo);
        if rest.0 <= NEG {
            continue;
        }
        let saved = rest.0 + meld.saved;
        let count = rest.1 + 1;
        if saved > res.0 || (saved == res.0 && count > res.1) {
            let mut masks = Vec::with_capacity(rest.2.len() + 1);
            masks.push(meld.mask);
            masks.extend(rest.2.iter().copied());
            res = (saved, count, masks);
        }
    }
    memo.insert(key, res.clone());
    res
}

pub fn lay_off_cards(hand: &[Card]) -> LayOff {
    let n = hand.len();
    if n <= MIN_MELD || n > 19 {
        return LayOff { remaining: hand.to_vec(), groups: Vec::new() };
    }
    let list = meld_list(hand);
    let mut memo: LayOffMemo = HashMap::new();
    let r = lay_off_best((1u32 << n) - 1, false, &list, &mut memo);
    if r.0 <= 0 || r.2.is_empty() {
        return LayOff { remaining: hand.to_vec(), groups: Vec::new() };
    }
    let mut used = 0u32;
    for m in &r.2 {
        used |= *m;
    }
    let remaining = hand
        .iter()
        .enumerate()
        .filter(|(i, _)| (used & (1u32 << i)) == 0)
        .map(|(_, c)| c.clone())
        .collect();
    let groups = r
        .2
        .iter()
        .map(|m| {
            let cards: Vec<Card> = hand
                .iter()
                .enumerate()
                .filter(|(i, _)| ((*m >> i) & 1) != 0)
                .map(|(_, c)| c.clone())
                .collect();
            order_meld_cards(&cards)
        })
        .collect();
    LayOff { remaining, groups }
}

pub fn settlement(
    hands: &[Vec<Card>; 4],
    opened: &[bool; 4],
    winner: usize,
    joker_gifts: &BTreeMap<String, u32>,
) -> [i32; 4] {
    let mut out = [0i32; 4];
    let centre = *joker_gifts.get("centre").unwrap_or(&0);
    for i in 0..4 {
        if i == winner {
            out[i] = 0;
            continue;
        }
        let base = if opened[i] {
            kaf_points(&lay_off_cards(&hands[i]).remaining)
        } else {
            UNOPENED_PENALTY
        };
        let gift = *joker_gifts.get(&i.to_string()).unwrap_or(&0);
        out[i] = base + JOKER_GIFT_BONUS * gift as i32 + JOKER_CENTRE_BONUS * centre as i32;
    }
    out
}

pub fn is_match_over(scores: &[i32; 4], goal: u32) -> bool {
    scores.iter().any(|s| *s >= goal as i32)
}

pub fn match_champion(scores: &[i32; 4]) -> i32 {
    let mut best = 0usize;
    for i in 1..4 {
        if scores[i] < scores[best] {
            best = i;
        }
    }
    best as i32
}

// Parse "1".."13" rank/card helpers for tests.
pub fn card_label(c: &Card) -> String {
    if c.is_joker() {
        return "Joker".to_string();
    }
    let ranks = ["", "A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
    let suits = ["\u{2665}", "\u{2666}", "\u{2663}", "\u{2660}"];
    format!("{}{}", ranks[c.rank() as usize], suits[c.suit() as usize])
}
