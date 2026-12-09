#[test_only]
module lophidonia::claim_tests;

use lophidonia::admin;
use lophidonia::relic::{Self, Relic, Relics};
use lophidonia::cosmetic::Cosmetic;
use lophidonia::shard::{Self, Shards, SHARD};
use lophidonia::shop::{Self, Shop};
use lophidonia::voucher::{Self, Issuer};
use sui::clock::{Self, Clock};
use sui::test_scenario as ts;
use sui::token::Token;

const TEAM: address = @0xA;
const PLAYER: address = @0xB;
const THIEF: address = @0xC;
const EXPIRES: u64 = 2000;

// Vectors from server/voucher.ts: seed [7; 32], issuer = the Issuer `setup` creates, player @0xB.
const PUBKEY: vector<u8> = x"ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22c";
const SIG_SHARDS_100_N1: vector<u8> = x"94e8aac7b34d69cb6ea06cc9e7a9e37d1a129c9bddcc16ba315dadc05c58466f0085a6fc958ea4aa3ca9d668a6d9d1827bdf7498ea2ec63bc6ef81471f8b1306";
const SIG_SHARDS_2000_N2: vector<u8> = x"3a88a1a3c4e56b1d21c65d3dac387a377a20d51eff0c8c10b4b599a41673f20627d0c9130e01c1e36e781dd6df855167616657c92c312be6e2d9dcf13fface07";
const SIG_RELIC_1_N3: vector<u8> = x"1d2f09fcad6e1fc66bdde928a9bc9e1d89c3b189f5ec1b1e9fb2f4f98f84e3bb0d4fa92a1da7af5e9b190fc4e430c1b402feafd28ed7c120b96f500a6102430d";
const SIG_CRAFT_1_N5: vector<u8> = x"481b5b455050aae1bb0c5f144c09fc752777bd59042d9ae2f22aca4695a84d5884a269f180c7e756f058363d6f3d151bb20b761133e70f51bad5d009fd19c105";
const SIG_CRAFT_9_N6: vector<u8> = x"e9e75708a84e52fee044c37af11398e562d82739864b50a79b21640cc8f39354371fddbc69025494b07d291369d60462e56de7e5b4a16daad81f5502d51f6500";
const SIG_RELIC_1_N4: vector<u8> = x"0084649fefef320339e1f06bb9f142877ae72f233898340ad84262666a5af6989e8af07ac861233116eb1e0305e1cf7f7c70dbd76975c3e53d5733691ae21800";

/// Object creation order here fixes the Issuer's ID the vectors were signed for: keep it.
#[allow(deprecated_usage)]
fun setup(): ts::Scenario {
    let mut s = ts::begin(TEAM);
    shard::init_for_testing(s.ctx());
    relic::init_for_testing(s.ctx());
    voucher::create_with_id_for_testing(PUBKEY, s.ctx());
    let mut clock = clock::create_for_testing(s.ctx());
    clock.set_for_testing(1000);
    clock.share_for_testing();
    shop::init_for_testing(s.ctx());
    let cap = admin::new_for_testing(s.ctx());
    s.next_tx(TEAM);
    let mut shop = s.take_shared<Shop>();
    shop.set_item(&cap, b"craft:saddle".to_string(), b"Elk-hide Saddle".to_string(), b"https://x/saddle.png".to_string(), 0, 0);
    shop.set_recipe(&cap, 1, b"craft:saddle".to_string());
    ts::return_shared(shop);
    let mut relics = s.take_shared<Relics>();
    relics.set_kind(&cap, 1, b"Hilt of Dawnsplitter".to_string(), b"https://x/hilt.png".to_string());
    ts::return_shared(relics);
    transfer::public_transfer(cap, TEAM);
    s
}

fun claim_shards(s: &mut ts::Scenario, who: address, amount: u64, nonce: u64, sig: vector<u8>) {
    s.next_tx(who);
    let mut shards = s.take_shared<Shards>();
    let mut issuer = s.take_shared<Issuer>();
    let clock = s.take_shared<Clock>();
    shards.claim(&mut issuer, amount, nonce, EXPIRES, sig, &clock, s.ctx());
    ts::return_shared(shards);
    ts::return_shared(issuer);
    ts::return_shared(clock);
}

fun claim_relic(s: &mut ts::Scenario, nonce: u64, sig: vector<u8>) {
    s.next_tx(PLAYER);
    let mut relics = s.take_shared<Relics>();
    let mut issuer = s.take_shared<Issuer>();
    let clock = s.take_shared<Clock>();
    relics.claim(&mut issuer, 1, nonce, EXPIRES, sig, &clock, s.ctx());
    ts::return_shared(relics);
    ts::return_shared(issuer);
    ts::return_shared(clock);
}

#[test]
fun a_signed_voucher_mints_shards_to_its_player() {
    let mut s = setup();
    claim_shards(&mut s, PLAYER, 100, 1, SIG_SHARDS_100_N1);
    s.next_tx(PLAYER);
    let t = s.take_from_sender<Token<SHARD>>();
    assert!(t.value() == 100);
    s.return_to_sender(t);
    let issuer = s.take_shared<Issuer>();
    assert!(issuer.last_nonce(PLAYER) == 1);
    ts::return_shared(issuer);
    s.end();
}

#[test, expected_failure(abort_code = voucher::EUsedNonce)]
fun a_voucher_works_only_once() {
    let mut s = setup();
    claim_shards(&mut s, PLAYER, 100, 1, SIG_SHARDS_100_N1);
    claim_shards(&mut s, PLAYER, 100, 1, SIG_SHARDS_100_N1);
    s.end();
}

#[test, expected_failure(abort_code = voucher::EBadSignature)]
fun another_player_cannot_use_my_voucher() {
    let mut s = setup();
    claim_shards(&mut s, THIEF, 100, 1, SIG_SHARDS_100_N1);
    s.end();
}

#[test, expected_failure(abort_code = voucher::EBadSignature)]
fun a_changed_amount_breaks_the_signature() {
    let mut s = setup();
    claim_shards(&mut s, PLAYER, 101, 1, SIG_SHARDS_100_N1);
    s.end();
}

#[test, expected_failure(abort_code = voucher::EExpired)]
#[allow(deprecated_usage)]
fun an_expired_voucher_is_refused() {
    let mut s = setup();
    s.next_tx(TEAM);
    let mut clock = s.take_shared<Clock>();
    clock.set_for_testing(EXPIRES);
    ts::return_shared(clock);
    claim_shards(&mut s, PLAYER, 100, 1, SIG_SHARDS_100_N1);
    s.end();
}

#[test, expected_failure(abort_code = shard::EPlayerDailyLimit)]
fun even_a_signed_voucher_cannot_pass_the_daily_cap() {
    let mut s = setup();
    claim_shards(&mut s, PLAYER, 2000, 2, SIG_SHARDS_2000_N2);
    s.end();
}

#[test]
fun a_relic_is_minted_soulbound_to_its_finder() {
    let mut s = setup();
    claim_relic(&mut s, 3, SIG_RELIC_1_N3);
    s.next_tx(PLAYER);
    let r = s.take_from_sender<Relic>();
    assert!(r.kind() == 1);
    s.return_to_sender(r);
    let relics = s.take_shared<Relics>();
    assert!(relics.owns(PLAYER, 1));
    ts::return_shared(relics);
    s.end();
}

#[test, expected_failure(abort_code = relic::EAlreadyOwned)]
fun each_relic_is_earned_once() {
    let mut s = setup();
    claim_relic(&mut s, 3, SIG_RELIC_1_N3);
    claim_relic(&mut s, 4, SIG_RELIC_1_N4);
    s.end();
}

fun claim_crafted(s: &mut ts::Scenario, recipe: u64, nonce: u64, sig: vector<u8>) {
    s.next_tx(PLAYER);
    let shop = s.take_shared<Shop>();
    let mut issuer = s.take_shared<Issuer>();
    let clock = s.take_shared<Clock>();
    let item = shop.claim_crafted(&mut issuer, recipe, nonce, EXPIRES, sig, &clock, s.ctx());
    transfer::public_transfer(item, PLAYER);
    ts::return_shared(shop);
    ts::return_shared(issuer);
    ts::return_shared(clock);
}

#[test]
fun a_crafting_voucher_makes_its_recipes_item() {
    let mut s = setup();
    claim_crafted(&mut s, 1, 5, SIG_CRAFT_1_N5);
    s.next_tx(PLAYER);
    let c = s.take_from_sender<Cosmetic>();
    assert!(c.item() == b"craft:saddle".to_string());
    s.return_to_sender(c);
    s.end();
}

#[test, expected_failure(abort_code = shop::ENoSuchRecipe)]
fun an_unknown_recipe_makes_nothing() {
    let mut s = setup();
    claim_crafted(&mut s, 9, 6, SIG_CRAFT_9_N6);
    s.end();
}

#[test, expected_failure(abort_code = voucher::EBadSignature)]
fun a_relic_voucher_cannot_be_used_for_crafting() {
    let mut s = setup();
    claim_crafted(&mut s, 1, 3, SIG_RELIC_1_N3);
    s.end();
}
