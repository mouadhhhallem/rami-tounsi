// Unit tests for the Rust port of the Rami rules. They mirror the key cases
// from engine/rami-engine.test.js so the authoritative server cannot drift.

use super::*;
use rand::rngs::StdRng;
use rand::SeedableRng;

fn rng() -> StdRng {
    StdRng::seed_from_u64(0xC0FFEE)
}

// Unique id per suit+rank; tests that need twins or duplicates pass explicit ids.
fn c(s: u8, r: u8) -> Card {
    Card::normal(s, r, s as u32 * 100 + r as u32)
}

fn joker(id: u32) -> Card {
    Card::joker(0, id)
}

fn base_state() -> GameState {
    GameState {
        goal: 601,
        scores: [0; 4],
        dealer: 0,
        round: 1,
        phase: "play".to_string(),
        hands: Default::default(),
        stock: Vec::new(),
        pile: Vec::new(),
        melds: Vec::new(),
        opened: [false; 4],
        need: INITIAL_MAN3A,
        initial_need: INITIAL_MAN3A,
        frich_every_round: true,
        ser9a: false,
        ser9a_stole: None,
        ser9a_cheated: [false; 4],
        ser9a_out: [0; 4],
        kicked: [false; 4],
        turn: 0,
        jarey_first: false,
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

fn man3a_hand() -> Vec<Card> {
    vec![
        c(0, 2), c(0, 3), c(0, 4),
        c(1, 5), c(1, 6), c(1, 7), c(1, 8), c(1, 9),
        c(3, 10), c(3, 11), c(3, 12), c(3, 13),
        c(2, 1), c(2, 6),
    ]
}

fn need_nine_hand() -> Vec<Card> {
    vec![
        c(0, 7), c(0, 8),
        c(1, 13), c(2, 13), c(3, 13),
        c(1, 12), c(2, 12), c(3, 12),
        c(2, 2), c(1, 4), c(3, 6), c(2, 8), c(1, 2), c(3, 4),
    ]
}

#[test]
fn deck_is_108_unique_cards_with_four_jokers() {
    let deck = build_deck();
    assert_eq!(deck.len(), 108);
    assert_eq!(deck.iter().filter(|x| x.is_joker()).count(), 4);
    let ids: std::collections::HashSet<u32> = deck.iter().map(|x| x.id).collect();
    assert_eq!(ids.len(), 108);
    for s in 0..4u8 {
        for r in 1..=13u8 {
            assert_eq!(
                deck.iter().filter(|x| !x.is_joker() && x.suit() == s && x.rank() == r).count(),
                2
            );
        }
    }
}

#[test]
fn deal_gives_15_to_dealer_14_others_and_51_stock() {
    let deck = build_deck();
    for dealer in 0..4usize {
        let (hands, stock) = deal(deck.clone(), dealer);
        assert_eq!(hands[dealer].len(), 15);
        for i in 0..4 {
            if i != dealer {
                assert_eq!(hands[i].len(), 14);
            }
        }
        assert_eq!(stock.len(), 51);
        assert_eq!(hands[dealer][0..3].iter().map(|x| x.id).collect::<Vec<_>>(), vec![0, 1, 2]);
        assert_eq!(hands.iter().map(|h| h.len()).sum::<usize>() + stock.len(), 108);
    }
}

#[test]
fn melds_sets_runs_jokers_and_pure_trise() {
    assert_eq!(score_meld(&[c(0, 7), c(1, 7), c(2, 7)]), 21);
    assert_eq!(score_meld(&[c(0, 13), c(1, 13), c(2, 13), c(3, 13)]), 40);
    assert_eq!(score_meld(&[c(0, 1), c(1, 1), c(2, 1)]), 30);
    assert_eq!(score_meld(&[c(0, 5), c(0, 5), c(1, 5)]), 0);
    assert_eq!(score_meld(&[c(0, 7), c(1, 7)]), 0);
    // Runs: A-2-3 low, 10-J-Q, J-Q-K-A high.
    assert_eq!(score_meld(&[c(0, 1), c(0, 2), c(0, 3)]), 6);
    assert_eq!(score_meld(&[c(1, 10), c(1, 11), c(1, 12)]), 30);
    assert_eq!(score_meld(&[c(2, 11), c(2, 12), c(2, 13), c(2, 1)]), 40);
    assert_eq!(score_meld(&[c(0, 10), c(0, 11), c(0, 12), c(0, 13), c(0, 1)]), 50);
    // Jokers fill gaps, never two adjacent. One Joker per meld at most: two
    // Jokers in one meld do not count.
    assert_eq!(score_meld(&[c(0, 5), c(0, 7), joker(900)]), 18);
    assert_eq!(score_meld(&[c(0, 5), c(0, 6), joker(901), joker(902)]), 0);
    assert_eq!(score_meld(&[c(0, 5), joker(901), joker(902), c(0, 8)]), 0);
    assert_eq!(score_meld(&[c(0, 5), c(0, 6), c(0, 7), joker(901)]), 26);
    assert!(is_pure_trise(&[c(0, 5), c(0, 6), c(0, 7)]));
    assert!(!is_pure_trise(&[c(0, 5), c(0, 6), joker(900)]));
}

#[test]
fn opening_requires_71_with_a_pure_trise_and_keeps_one_card() {
    let mut s = base_state();
    s.hands[0] = man3a_hand();
    s.drawn = true;
    let below = stage_meld(&s, 0, &[c(0, 2).id, c(0, 3).id, c(0, 4).id]).unwrap_err();
    assert_eq!(below.code, "below_man3a");
    assert_eq!(
        stage_meld(&s, 0, &[c(2, 1).id, c(2, 6).id]).unwrap_err().code,
        "not_a_meld"
    );
    let all: Vec<u32> = s.hands[0].iter().map(|x| x.id).collect();
    assert_eq!(stage_meld(&s, 0, &all).unwrap_err().code, "keep_one_card");
    let sets = [
        c(0, 13), c(1, 13), c(2, 13),
        c(0, 10), c(1, 10), c(2, 10),
        c(3, 2), c(3, 4),
    ];
    let mut ss = base_state();
    ss.hands[0] = sets.to_vec();
    ss.drawn = true;
    let set_ids: Vec<u32> = sets[0..6].iter().map(|x| x.id).collect();
    assert_eq!(stage_meld(&ss, 0, &set_ids).unwrap_err().code, "not_a_meld");

    let open = stage_meld(&s, 0, &all[..12]).unwrap();
    assert_eq!(open.action, "man3a");
    assert_eq!(open.value, 84);
    assert_eq!(open.state.need, 85);
    assert!(open.state.opened[0]);
    assert_eq!(open.state.melds.len(), 3);
    assert_eq!(open.state.hands[0].len(), 2);
    assert_eq!(s.melds.len(), 0, "input state unchanged");
}

#[test]
fn farcha_needs_13_melded_cards_plus_a_normal_closing_card() {
    let hand14 = vec![
        c(0, 4), c(0, 5), c(0, 6), c(0, 7),
        c(1, 2), c(1, 3), c(1, 4),
        c(2, 5), c(2, 6), c(2, 7),
        c(3, 8), c(3, 9), c(3, 10),
        c(1, 13),
    ];
    let f = find_farcha(&hand14, false).expect("13 melded + closing card is Farcha");
    assert_eq!(f.closing_card.id, c(1, 13).id);
    assert_eq!(f.groups.len(), 4);
    assert_eq!(f.leftover_jokers.len(), 0);
    let sets_only = vec![
        c(0, 10), c(1, 10), c(2, 10),
        c(0, 11), c(1, 11), c(2, 11),
        c(0, 12), c(1, 12), c(2, 12),
        c(0, 13), c(1, 13), c(2, 13),
        c(3, 4),
    ];
    assert!(find_farcha(&sets_only, false).is_none());
    let mut fifteen = hand14.clone();
    fifteen.push(c(3, 4));
    assert!(find_farcha(&fifteen, false).is_none());
}

#[test]
fn take_latest_thrown_card_only_when_it_enables_man3a_or_farcha() {
    let mut s = base_state();
    s.hands[0] = need_nine_hand();
    s.stock = vec![c(1, 9)];
    s.pile = vec![c(2, 7), c(0, 9)];
    assert!(find_best_opening(&s.hands[0], s.need).is_none());
    let take = take_discard(&s, 0).unwrap();
    assert_eq!(take.card.id, c(0, 9).id);
    assert!(take.opens);
    assert!(!take.farcha);
    assert_eq!(take.state.hands[0].len(), 15);
    assert_eq!(take.state.pile.len(), 1);
    assert_eq!(take.state.stock.len(), 1);
    assert!(take.state.drawn);
    assert_eq!(s.hands[0].len(), 14, "input state unchanged");
    let open_ids: Vec<u32> = [
        c(0, 7), c(0, 8), c(0, 9),
        c(1, 13), c(2, 13), c(3, 13),
        c(1, 12), c(2, 12), c(3, 12),
    ]
    .iter()
    .map(|x| x.id)
    .collect();
    let open = stage_meld(&take.state, 0, &open_ids).unwrap();
    assert_eq!(open.action, "man3a");
    assert_eq!(open.value, 84);
    assert_eq!(open.state.need, 85);

    let mut junk = base_state();
    junk.hands[0] = vec![c(0, 2), c(1, 5)];
    junk.pile = vec![c(3, 9)];
    assert_eq!(take_discard(&junk, 0).unwrap_err().code, "take_not_useful");
}

#[test]
fn farcha_can_be_taken_from_the_pile_then_laid_and_closed() {
    let before = vec![
        c(0, 3), c(0, 4), c(0, 5), c(0, 6), c(0, 7),
        c(1, 2), c(1, 3), c(1, 4),
        c(2, 5), c(2, 6), c(2, 7),
        c(3, 8), c(3, 9),
        c(1, 13),
    ];
    assert!(find_farcha(&before, false).is_none());
    let mut s = base_state();
    s.hands[0] = before;
    s.stock = vec![c(2, 1)];
    s.pile = vec![c(3, 10)];
    let take = take_discard(&s, 0).unwrap();
    assert!(take.farcha);
    let f = take.state.farcha_option.clone().expect("farcha option");
    assert_eq!(f.seat, 0);
    assert_eq!(f.via_take, Some(true));
    assert_eq!(f.closing_card.id, c(1, 13).id);
    let lay = stage_meld(&take.state, 0, &[c(0, 3).id]).unwrap();
    assert_eq!(lay.action, "farcha");
    assert_eq!(lay.state.melds.len(), 4);
    assert_eq!(lay.state.hands[0].len(), 1);
    assert_eq!(lay.state.hands[0][0].id, c(1, 13).id);
    assert!(lay.state.farcha_laid);
    let close = throw_card(&lay.state, 0, c(1, 13).id).unwrap();
    assert!(close.closed);
    assert_eq!(close.state.winner, Some(0));
    assert_eq!(close.state.phase, "roundOver");
}

#[test]
fn empty_el_carta_reshuffles_the_pile_and_clears_deuxieme() {
    let mut s = base_state();
    s.hands[0] = vec![c(0, 2), c(1, 3)];
    s.pile = vec![c(0, 4), c(0, 5), c(1, 9)];
    s.deuxieme = true;
    let mut r = rng();
    let d = draw(&s, 0, &mut r).unwrap();
    assert!(d.reshuffled);
    assert_eq!(d.state.stock.len(), 2);
    assert_eq!(d.state.pile.len(), 0);
    assert!(!d.state.deuxieme);
    assert_eq!(d.state.hands[0].len(), 3);
    assert_eq!(s.stock.len(), 0, "input unchanged");
    assert_eq!(s.pile.len(), 3, "input unchanged");

    let mut normal = base_state();
    normal.hands[0] = vec![c(0, 2)];
    normal.stock = vec![c(2, 8)];
    normal.pile = vec![c(1, 3)];
    let d2 = draw(&normal, 0, &mut r).unwrap();
    assert!(!d2.reshuffled);
    assert_eq!(d2.state.stock.len(), 0);
    assert_eq!(d2.state.pile.len(), 1);

    let mut empty = base_state();
    empty.hands[0] = vec![c(0, 2)];
    assert_eq!(draw(&empty, 0, &mut r).unwrap_err().code, "stock_empty");
}

#[test]
fn deuxieme_locks_the_thrown_card_when_its_twin_stays_in_hand() {
    let h9a = Card::normal(0, 9, 9001);
    let h9b = Card::normal(0, 9, 9002);
    let d4 = Card::normal(1, 4, 104);
    let mut s = base_state();
    s.hands[0] = need_nine_hand();
    s.hands[3] = vec![h9a.clone(), h9b, d4.clone()];
    s.turn = 3;
    s.drawn = true;
    let th = throw_card(&s, 3, h9a.id).unwrap();
    assert!(th.deuxieme);
    assert!(th.state.deuxieme);
    assert_eq!(th.state.turn, 0);
    assert_eq!(take_discard(&th.state, 0).unwrap_err().code, "deuxieme");
    let mut with_stock = th.state.clone();
    with_stock.stock = vec![c(2, 10)];
    assert!(draw(&with_stock, 0, &mut rng()).is_ok());
    assert!(pass_turn(&th.state).unwrap().deuxieme);

    let mut s_no = base_state();
    s_no.hands[0] = need_nine_hand();
    s_no.hands[3] = vec![h9a.clone(), c(1, 9), d4];
    s_no.turn = 3;
    s_no.drawn = true;
    let th2 = throw_card(&s_no, 3, h9a.id).unwrap();
    assert!(!th2.deuxieme);
    let taken = take_discard(&th2.state, 0).unwrap();
    assert!(taken.opens);
    assert!(!taken.state.deuxieme);
}

#[test]
fn opened_players_keep_their_own_melds_and_can_add_to_another_meld() {
    let seat1_hand = vec![
        c(0, 10), c(0, 11), c(0, 12), c(0, 13), c(0, 1),
        c(1, 5), c(1, 6), c(1, 7), c(1, 8), c(1, 9),
        c(2, 2), c(2, 3), c(2, 4),
        c(3, 1), c(3, 5),
    ];
    let mut s = base_state();
    s.hands[0] = man3a_hand();
    s.hands[0].push(c(2, 5));
    s.hands[1] = seat1_hand.clone();
    s.drawn = true;
    let open0_ids: Vec<u32> = man3a_hand()[0..12].iter().map(|x| x.id).collect();
    let open0 = stage_meld(&s, 0, &open0_ids).unwrap();
    assert_eq!(open0.state.need, 85);
    assert_eq!(open0.state.melds.len(), 3);
    assert!(open0.state.melds.iter().all(|m| m.owner == 0));

    let mut s1 = open0.state.clone();
    s1.turn = 1;
    s1.drawn = true;
    let ids1: Vec<u32> = seat1_hand[0..13].iter().map(|x| x.id).collect();
    let open1 = stage_meld(&s1, 1, &ids1).unwrap();
    assert_eq!(open1.action, "man3a");
    assert_eq!(open1.value, 94);
    assert_eq!(open1.state.need, 95);
    assert_eq!(open1.state.melds.len(), 6);
    assert_eq!(open1.state.melds.iter().filter(|m| m.owner == 0).count(), 3);
    assert_eq!(open1.state.melds.iter().filter(|m| m.owner == 1).count(), 3);

    let target = open1
        .state
        .melds
        .iter()
        .position(|m| m.owner == 1 && m.cards.iter().any(|x| x.id == c(2, 4).id))
        .expect("clubs run meld");
    let mut s2 = open1.state.clone();
    s2.turn = 0;
    s2.drawn = true;
    let add = add_to_meld(&s2, 0, target, &[c(2, 5).id]).unwrap();
    assert_eq!(add.state.melds[target].cards.len(), 4);
    assert_eq!(add.state.hands[0].len(), 2);
    assert_eq!(add.state.melds.iter().filter(|m| m.owner == 1).count(), 3);
}

#[test]
fn timeout_draws_then_throws_a_random_normal_card() {
    let mut s = base_state();
    s.hands[0] = vec![c(0, 2), c(0, 4), c(0, 7)];
    s.stock = vec![c(1, 5)];
    let out = auto_play(&s, 0, &mut rng()).unwrap();
    assert_eq!(out.actions[0].kind, "draw");
    assert_eq!(out.actions[1].kind, "throw");
    assert_eq!(out.state.turn, 1);
    assert!(!out.state.hands[0].iter().any(|x| x.is_joker()));
    assert_eq!(out.state.pile.len(), 1);
    assert_eq!(s.hands[0].len(), 3, "input unchanged");

    let mut with_joker = base_state();
    with_joker.hands[0] = vec![c(0, 9), joker(9901), c(2, 3)];
    with_joker.drawn = true;
    let j = auto_play(&with_joker, 0, &mut rng()).unwrap();
    assert_eq!(j.actions[0].kind, "throw");
    assert_eq!(j.actions[0].card.as_ref().unwrap().id, c(2, 3).id);

    let mut only_joker = base_state();
    only_joker.hands[0] = vec![joker(9902)];
    only_joker.drawn = true;
    let p = auto_play(&only_joker, 0, &mut rng()).unwrap();
    assert!(p.passed);
}

#[test]
fn match_end_and_next_round_rotation() {
    let mut s = base_state();
    s.hands[0] = vec![c(0, 6)];
    s.scores = [0, 550, 0, 0];
    s.drawn = true;
    let close = throw_card(&s, 0, c(0, 6).id).unwrap();
    assert!(close.closed);
    assert_eq!(close.state.phase, "roundOver");
    assert_eq!(close.state.add, Some([0, 100, 100, 100]));
    assert_eq!(close.state.scores, [0, 650, 100, 100]);
    assert!(close.state.match_over);
    assert_eq!(close.state.champion, 0);
    assert_eq!(next_round(&close.state, &mut rng()).unwrap_err().code, "match_over");

    let mut s2 = base_state();
    s2.hands[0] = vec![c(0, 6)];
    s2.hands[1] = vec![c(1, 2)];
    s2.drawn = true;
    let c2 = throw_card(&s2, 0, c(0, 6).id).unwrap();
    assert!(!c2.state.match_over);
    let mut pending_joker = c2.state.clone();
    pending_joker.joker_plan = Some(JokerPlan {
        remaining: 1,
        gifts: Default::default(),
        seat: 0,
    });
    assert_eq!(next_round(&pending_joker, &mut rng()).unwrap_err().code, "round_not_over");
    let n = next_round(&c2.state, &mut rng()).unwrap();
    assert_eq!(n.round, 2);
    assert_eq!(n.dealer, 1);
    assert_eq!(n.phase, "dealing");
    assert_eq!(n.hands[1].len(), 15);
    assert_eq!(n.stock.len(), 51);
}

#[test]
fn frich_requires_all_four_yes_and_cancels_without_a_second_vote() {
    let mut m = create_match(601, &mut rng());
    m.dealer = 0;
    let dealt = begin_round(&m, &mut rng());
    assert_eq!(dealt.round, 1);
    assert_eq!(dealt.phase, "dealing");
    assert_eq!(dealt.hands[0].len(), 15);
    assert_eq!(dealt.stock.len(), 51);
    assert!(m.hands[0].is_empty(), "create_match state unchanged");
    let f = finish_dealing(&dealt).unwrap();
    assert_eq!(f.phase, "frich");
    assert!(f.frich);
    let play = frich_vote(&f, &[false, true, true, true], &mut rng()).unwrap();
    assert!(!play.cancelled);
    assert_eq!(play.state.phase, "play");
    assert_eq!(play.state.turn, 0);
    assert!(play.state.jarey_first);
    assert_eq!(draw(&play.state, 0, &mut rng()).unwrap_err().code, "jarey_throw_first");

    let cancel = frich_vote(&f, &[true, true, true, true], &mut rng()).unwrap();
    assert!(cancel.cancelled);
    assert_eq!(cancel.state.dealer, 1);
    assert_eq!(cancel.state.round, 1);
    assert_eq!(cancel.state.phase, "dealing");
    assert_eq!(cancel.state.hands[1].len(), 15);
    let f2 = finish_dealing(&cancel.state).unwrap();
    assert_eq!(f2.phase, "play");
    assert!(!f2.frich_cancelled);
    assert_eq!(f2.turn, 1);
    assert!(f2.jarey_first);
}

#[test]
fn joker_gifts_and_settlement_rules() {
    // Winner 0 with one leftover Joker: +100 to one opponent or +50 each in centre.
    let mut gifts_one = std::collections::BTreeMap::new();
    gifts_one.insert("1".to_string(), 1);
    assert!(joker_gifts_valid(1, &gifts_one, 0));
    let mut gifts_centre = std::collections::BTreeMap::new();
    gifts_centre.insert("centre".to_string(), 1);
    assert!(joker_gifts_valid(1, &gifts_centre, 0));
    let mut gifts_self = std::collections::BTreeMap::new();
    gifts_self.insert("0".to_string(), 1);
    assert!(!joker_gifts_valid(1, &gifts_self, 0));

    let hands: [Vec<Card>; 4] = [
        vec![],
        vec![c(0, 10), joker(9903)],
        vec![c(1, 2), c(1, 3), c(1, 4)],
        vec![],
    ];
    let opened = [true, true, true, false];
    // Farcha winner scores 0, opened Kaf sum, unopened 100.
    let add = settlement(&hands, &opened, 0, &gifts_one);
    assert_eq!(add[0], 0);
    assert_eq!(add[1], 10 + 20 + 100);
    assert_eq!(add[2], 2 + 3 + 4);
    assert_eq!(add[3], 100);
    let centre = settlement(&hands, &opened, 0, &gifts_centre);
    assert_eq!(centre[1], 10 + 20 + 50);
    assert_eq!(centre[2], 2 + 3 + 4 + 50);
    assert_eq!(centre[3], 100 + 50);
    assert!(is_match_over(&[0, 601, 0, 0], 601));
    assert!(!is_match_over(&[0, 600, 0, 0], 601));
    assert_eq!(match_champion(&[450, 601, 300, 520]), 2);
    assert_eq!(match_champion(&[200, 200, 400, 400]), 0);
}

#[test]
fn resolve_frich_only_when_all_four_vote_yes() {
    assert!(resolve_frich(&[true, true, true, true]));
    assert!(!resolve_frich(&[true, true, true, false]));
    assert!(!resolve_frich(&[false, false, false, false]));
}

#[test]
fn card_labels_match_the_ui() {
    assert_eq!(card_label(&c(0, 1)), "A♥");
    assert_eq!(card_label(&c(1, 10)), "10♦");
    assert_eq!(card_label(&c(2, 11)), "J♣");
    assert_eq!(card_label(&c(3, 13)), "K♠");
    assert_eq!(card_label(&joker(9904)), "Joker");
}

fn ids(cards: &[Card]) -> Vec<u32> {
    cards.iter().map(|c| c.id).collect()
}

fn farcha_meld_13() -> Vec<Card> {
    vec![
        c(0, 4), c(0, 5), c(0, 6), c(0, 7),
        c(1, 2), c(1, 3), c(1, 4),
        c(2, 5), c(2, 6), c(2, 7),
        c(3, 8), c(3, 9), c(3, 10),
    ]
}

fn farcha_hand() -> Vec<Card> {
    let mut h = farcha_meld_13();
    h.push(c(1, 13));
    h
}

#[test]
fn order_meld_cards_places_jokers_and_aces_correctly() {
    let ten = c(0, 10);
    let jack = c(0, 11);
    let queen = c(0, 12);
    let king = c(0, 13);
    let ace = c(0, 1);
    let j = joker(9905);
    assert_eq!(
        ids(&order_meld_cards(&[queen.clone(), j.clone(), ten.clone()])),
        vec![ten.id, j.id, queen.id]
    );
    assert_eq!(
        ids(&order_meld_cards(&[ace.clone(), jack.clone(), queen.clone(), king.clone(), j.clone()])),
        vec![j.id, jack.id, queen.id, king.id, ace.id]
    );
    assert_eq!(
        ids(&order_meld_cards(&[king.clone(), j.clone(), jack.clone(), ace.clone()])),
        vec![jack.id, j.id, king.id, ace.id]
    );
    assert_eq!(
        ids(&order_meld_cards(&[
            queen.clone(),
            jack.clone(),
            ace.clone(),
            ten.clone(),
            king.clone()
        ])),
        vec![ten.id, jack.id, queen.id, king.id, ace.id]
    );
    assert_eq!(
        ids(&order_meld_cards(&[c(0, 3), ace.clone(), c(0, 2)])),
        vec![ace.id, c(0, 2).id, c(0, 3).id]
    );
    let no_joker_after_ace =
        order_meld_cards(&[ace.clone(), queen.clone(), ten.clone(), king.clone(), j.clone()]);
    assert_eq!(no_joker_after_ace.last().unwrap().id, ace.id);

    let set = vec![c(2, 7), c(0, 7), joker(9906), c(1, 7)];
    assert_eq!(
        ids(&order_meld_cards(&set)),
        vec![c(0, 7).id, c(1, 7).id, c(2, 7).id, 9906]
    );
    let odd = vec![c(0, 1), c(1, 4), joker(9907)];
    assert_eq!(order_meld_cards(&odd).len(), 3);
    assert!(order_meld_cards(&[]).is_empty());
}

#[test]
fn lay_off_cards_and_settlement_use_kaf_values() {
    let run = vec![c(0, 10), c(0, 11), c(0, 12), c(0, 13)];
    let mut hand = run.clone();
    hand.push(c(2, 2));
    let lay = lay_off_cards(&hand);
    assert_eq!(ids(&lay.remaining), vec![c(2, 2).id]);
    assert_eq!(lay.groups.len(), 1);
    assert_eq!(ids(&lay.groups[0]), ids(&run));
    assert_eq!(hand.len(), 5, "input hand unchanged");

    let mut two_meld_hand = run;
    two_meld_hand.extend([c(2, 8), c(3, 8), c(1, 8), c(2, 3)]);
    let lay2 = lay_off_cards(&two_meld_hand);
    assert_eq!(lay2.groups.len(), 2);
    assert_eq!(ids(&lay2.remaining), vec![c(2, 3).id]);

    let only_meld = vec![c(0, 5), c(0, 6), c(0, 7)];
    let lay3 = lay_off_cards(&only_meld);
    assert_eq!(lay3.remaining.len(), 3);
    assert!(lay3.groups.is_empty());

    let hands: [Vec<Card>; 4] = [
        vec![],
        hand,
        vec![c(3, 4), c(3, 5)],
        vec![],
    ];
    let opened = [false, true, false, false];
    let add = settlement(&hands, &opened, 0, &std::collections::BTreeMap::new());
    assert_eq!(add, [0, 2, 100, 100]);
}

#[test]
fn center_penalty_is_repeatable_and_preserves_turn_and_drawn() {
    let mut s = base_state();
    s.hands[0] = man3a_hand();
    s.drawn = true;
    s.scores = [10, 20, 30, 40];
    let hand_len = s.hands[0].len();
    let p1 = center_penalty(&s, 0).unwrap();
    assert_eq!(p1.penalty, CENTER_PLACEMENT_PENALTY);
    assert_eq!(p1.penalty, 50);
    assert_eq!(p1.score, 60);
    assert_eq!(p1.state.scores[0], 60);
    assert_eq!(p1.state.turn, 0);
    assert!(p1.state.drawn);
    assert_eq!(p1.state.hands[0].len(), hand_len);
    let p2 = center_penalty(&p1.state, 0).unwrap();
    assert_eq!(p2.score, 110);
    assert_eq!(p2.state.scores[1], 20);
    assert_eq!(s.scores[0], 10, "input state unchanged");
    assert_eq!(center_penalty(&s, 1).unwrap_err().code, "not_your_turn");
    let mut over_state = s.clone();
    over_state.phase = "roundOver".to_string();
    assert_eq!(center_penalty(&over_state, 0).unwrap_err().code, "not_playing");
    over_state = s.clone();
    over_state.over = true;
    assert_eq!(center_penalty(&over_state, 0).unwrap_err().code, "not_playing");
    let t = throw_card(&p2.state, 0, c(2, 1).id).unwrap();
    assert_eq!(t.state.scores[0], 110);
    assert_eq!(t.state.turn, 1);
}

#[test]
fn center_placement_requires_a_draw_and_cannot_interrupt_farcha() {
    let mut s = base_state();
    s.drawn = false;
    s.stock.push(c(2, 13));
    assert_eq!(center_penalty(&s, 0).unwrap_err().code, "must_draw");
    s.jarey_first = true;
    assert_eq!(center_penalty(&s, 0).unwrap_err().code, "jarey_throw_first");
    s.jarey_first = false;
    s.drawn = true;
    s.farcha_laid = true;
    assert_eq!(center_penalty(&s, 0).unwrap_err().code, "farcha_close");
}

#[test]
fn drawing_into_fifteen_cards_offers_farcha_and_a_single_card_completes_it() {
    let base = vec![
        c(0, 4), c(0, 5), c(0, 6), c(0, 7),
        c(1, 2), c(1, 3), c(1, 4), c(1, 5),
        c(2, 5), c(2, 6), c(2, 7),
        c(3, 8), c(3, 9),
        c(1, 13),
    ];
    assert!(find_farcha(&base, false).is_none());
    let mut s = base_state();
    s.hands[0] = base;
    s.stock = vec![c(3, 10)];
    let mut r = rng();
    let d = draw(&s, 0, &mut r).unwrap();
    let opt = d.state.farcha_option.clone().expect("drawing the missing 10 offers Farcha");
    assert_eq!(opt.seat, 0);
    assert_eq!(opt.after_draw, Some(true));
    assert_eq!(opt.closing_card.id, c(1, 13).id);
    assert_eq!(opt.groups.iter().map(|g| g.len()).sum::<usize>(), 14);
    let lay = stage_meld(&d.state, 0, &[c(3, 8).id]).unwrap();
    assert_eq!(lay.action, "farcha");
    assert!(lay.complete);
    assert_eq!(lay.state.melds.len(), 4);
    assert_eq!(lay.state.hands[0].len(), 1);
    assert_eq!(lay.state.hands[0][0].id, c(1, 13).id);
    assert!(lay.state.opened[0]);
    assert!(lay.laid_value > 0);
    let close = throw_card(&lay.state, 0, c(1, 13).id).unwrap();
    assert!(close.closed);
    assert_eq!(close.state.winner, Some(0));
}

#[test]
fn farcha_lays_partially_and_enforces_closing_constraints() {
    let mut s0 = base_state();
    s0.hands[0] = farcha_hand();
    s0.hands[3] = vec![c(2, 2), c(2, 4)];
    s0.turn = 3;
    s0.drawn = true;
    // The missing J♠ makes 14 meld cards plus the K♦ closing card on the draw.
    s0.stock = vec![c(3, 11)];
    let s1 = throw_card(&s0, 3, c(2, 2).id).unwrap().state;
    assert_eq!(s1.turn, 0);
    // A 14-card hand gets no Farcha offer: draw to 15 first.
    assert!(s1.farcha_option.is_none());
    assert_eq!(throw_card(&s1, 0, c(0, 4).id).unwrap_err().code, "must_draw");
    let mut r = rng();
    let d = draw(&s1, 0, &mut r).unwrap();
    let s1 = d.state;
    let opt = s1.farcha_option.clone().expect("drawing the 14th meld card offers Farcha");
    assert_eq!(opt.seat, 0);
    assert_eq!(opt.closing_card.id, c(1, 13).id);

    let first = stage_meld(&s1, 0, &[c(2, 5).id, c(2, 6).id, c(2, 7).id]).unwrap();
    assert_eq!(first.action, "farcha");
    assert!(!first.complete);
    assert_eq!(first.laid_value, 18);
    assert_eq!(first.state.melds.len(), 1);
    assert_eq!(first.state.hands[0].len(), 12);
    assert_eq!(first.state.farcha_option.as_ref().unwrap().groups.len(), 3);
    assert!(first.state.farcha_laid);
    assert!(first.state.opened[0]);
    assert_eq!(throw_card(&first.state, 0, c(0, 4).id).unwrap_err().code, "farcha_unlaid");
    assert_eq!(
        add_to_meld(&first.state, 0, 0, &[c(0, 4).id]).unwrap_err().code,
        "farcha_close"
    );
    let bad = stage_meld(&first.state, 0, &[c(0, 4).id, c(0, 5).id]).unwrap_err();
    assert_eq!(bad.code, "farcha_group");
    let rest = stage_meld(&first.state, 0, &[c(0, 4).id]).unwrap();
    assert_eq!(rest.action, "farcha");
    assert!(rest.complete);
    assert_eq!(rest.state.melds.len(), 4);
    assert_eq!(rest.state.farcha_option.as_ref().unwrap().groups.len(), 0);
    assert_eq!(rest.state.hands[0].len(), 1);
    assert_eq!(rest.state.hands[0][0].id, c(1, 13).id);
    let close = throw_card(&rest.state, 0, c(1, 13).id).unwrap();
    assert!(close.closed);
    assert_eq!(close.state.winner, Some(0));
    assert_eq!(close.state.phase, "roundOver");

    // The Farcha offer alone is not binding: a normal throw stays legal once drawn.
    let mut ready = s1.clone();
    ready.drawn = true;
    ready.stock = vec![];
    let normal = throw_card(&ready, 0, c(0, 4).id).unwrap();
    assert!(!normal.closed);
    assert!(normal.state.farcha_option.is_none());
    assert_eq!(normal.state.turn, 1);
    // Selecting the closing card at the start does not trigger the intercept.
    assert!(stage_meld(&s1, 0, &[c(1, 13).id]).is_err());
}

#[test]
fn add_to_meld_orders_the_extended_meld_and_checks_farcha_first() {
    let mut s = base_state();
    s.opened[0] = true;
    s.drawn = true;
    s.melds.push(Meld {
        owner: 0,
        cards: vec![c(0, 12), c(0, 10), c(0, 11)],
    });
    s.hands[0] = vec![c(0, 13), c(2, 2)];
    let out = add_to_meld(&s, 0, 0, &[c(0, 13).id]).unwrap();
    assert_eq!(
        ids(&out.state.melds[0].cards),
        vec![c(0, 10).id, c(0, 11).id, c(0, 12).id, c(0, 13).id]
    );
    assert_eq!(out.added.len(), 1);

    // farchaLaid is checked before mustDraw on addToMeld.
    let mut f = base_state();
    f.farcha_laid = true;
    let fch = find_farcha(&farcha_hand(), false).unwrap();
    f.farcha_option = Some(FarchaOption {
        seat: 0,
        value: fch.value,
        groups: fch.groups,
        closing_card: fch.closing_card,
        leftover_jokers: fch.leftover_jokers,
        via_take: None,
        after_draw: None,
    });
    f.hands[0] = farcha_hand();
    assert_eq!(add_to_meld(&f, 0, 0, &[c(0, 4).id]).unwrap_err().code, "farcha_close");
}

#[test]
fn settings_shape_the_deal_and_frich_vote() {
    let mut r = rng();
    let s = create_match_with(
        MatchSettings {
            goal: 1001,
            initial_need: 95,
            frich_every_round: true,
            ser9a: true,
        },
        &mut r,
    );
    assert_eq!(s.goal, 1001);
    assert_eq!(s.initial_need, 95);
    assert_eq!(s.need, 95);
    assert!(s.frich_every_round);
    assert!(s.ser9a);
    let dealt = begin_round_online(&s, &mut r).unwrap();
    assert_eq!(dealt.phase, "frich");
    assert!(dealt.frich);
    assert_eq!(dealt.need, 95);
    assert_eq!(dealt.hands.iter().map(|h| h.len()).sum::<usize>(), 57);

    let s2 = create_match_with(
        MatchSettings {
            goal: 601,
            initial_need: 50,
            frich_every_round: false,
            ser9a: false,
        },
        &mut r,
    );
    let dealt2 = begin_round_online(&s2, &mut r).unwrap();
    assert_eq!(dealt2.phase, "play");
    assert!(!dealt2.frich);
    assert_eq!(dealt2.need, 50);
    // Frich is asked every round when enabled, not only round 1.
    let mut later = dealt.clone();
    later.phase = "roundOver".to_string();
    later.jarey_first = false;
    later.winner = Some(0);
    let next = next_round(&later, &mut r).unwrap();
    let next = finish_dealing(&next).unwrap();
    assert_eq!(next.phase, "frich");
}

#[test]
fn ser9a_steals_once_out_of_turn_once_on_turn_and_never_throws_out_of_turn() {
    let mut s = base_state();
    s.ser9a = true;
    s.turn = 2;
    s.stock = vec![c(3, 5), c(2, 9)];
    s.pile = vec![c(0, 4)];
    s.hands[0] = vec![c(0, 2), c(0, 3)];
    s.hands[1] = vec![c(1, 2), c(1, 3), c(1, 4)];
    let mut r = rng();

    // Out of turn: one steal per round only.
    let d = ser9a_steal_deck(&s, 0, &mut r).unwrap();
    assert_eq!(d.card.id, c(2, 9).id);
    assert_eq!(d.state.hands[0].len(), 3);
    assert_eq!(d.state.ser9a_out[0], 1);
    assert_eq!(ser9a_steal_deck(&d.state, 0, &mut r).unwrap_err().code, "ser9a_limit");
    assert_eq!(ser9a_steal_pile(&d.state, 0).unwrap_err().code, "ser9a_limit");
    assert_eq!(ser9a_steal_neighbor(&d.state, 0, 1, &mut r).unwrap_err().code, "ser9a_limit");
    // Out-of-turn throw is refused, even after a steal.
    assert_eq!(ser9a_throw(&d.state, 0, c(0, 2).id).unwrap_err().code, "not_your_turn");
    assert_eq!(throw_card(&d.state, 0, c(0, 2).id).unwrap_err().code, "not_your_turn");

    // 18-card cap (19 for El Jarey).
    let mut full = s.clone();
    full.dealer = 0;
    full.turn = 0;
    full.hands[0] = (0..19).map(|i| Card::normal(0, (i % 13 + 1) as u8, 900 + i)).collect();
    assert_eq!(ser9a_steal_deck(&full, 0, &mut r).unwrap_err().code, "hand_full");
    assert_eq!(draw(&full, 0, &mut r).unwrap_err().code, "hand_full");

    // Another seat takes the pile once out of turn.
    let p = ser9a_steal_pile(&s, 2).unwrap();
    assert_eq!(p.card.id, c(0, 4).id);
    assert_eq!(p.state.hands[2].len(), 1);
    assert!(!p.state.deuxieme);
    assert_eq!(
        ser9a_steal_neighbor(&s, 0, 2, &mut r).unwrap_err().code,
        "not_neighbor"
    );
    let n = ser9a_steal_neighbor(&s, 0, 1, &mut r).unwrap();
    assert_eq!(n.state.hands[0].len(), 3);
    assert_eq!(n.state.hands[1].len(), 2);
    // Give a card to a neighbour.
    let give = ser9a_give_card(&s, 1, 2, c(1, 2).id).unwrap();
    assert!(give.state.hands[1].iter().all(|x| x.id != c(1, 2).id));
    assert!(give.state.hands[2].iter().any(|x| x.id == c(1, 2).id));
    assert_eq!(
        ser9a_give_all(&s, 0, 2, 0, 2).unwrap_err().code,
        "not_neighbor"
    );
    let give_all = ser9a_give_all(&s, 1, 2, 1, 2).unwrap();
    assert_eq!(give_all.cards.len(), 1);
    assert!(give_all.state.hands[1].iter().all(|x| x.id != c(1, 2).id));
    assert!(give_all.state.hands[2].iter().any(|x| x.id == c(1, 2).id));

    // On your own turn a steal counts as the draw: one steal, then throw.
    let mut t = s.clone();
    t.turn = 0;
    t.hands[0] = vec![c(0, 7), c(0, 8), c(0, 9)];
    let os = ser9a_steal_neighbor(&t, 0, 1, &mut r).unwrap();
    assert!(os.state.drawn, "stealing on your own turn counts as the draw");
    assert_eq!(os.state.ser9a_out[0], 0, "own-turn steal is not an out-of-turn steal");
    assert_eq!(ser9a_steal_pile(&os.state, 0).unwrap_err().code, "already_drew");
    let th = throw_card(&os.state, 0, c(0, 7).id).unwrap();
    assert!(!th.closed);
    assert_eq!(th.state.turn, 1);
    // Closing with the last normal card ends the round without a centre penalty.
    let mut close_s = s.clone();
    close_s.turn = 0;
    close_s.drawn = true;
    close_s.hands[0] = vec![c(0, 7)];
    let close = ser9a_throw(&close_s, 0, c(0, 7).id).unwrap();
    assert!(close.closed);
    assert_eq!(close.state.winner, Some(0));
    assert_eq!(close.state.scores[0], 0);
}

