#[test_only]
module lophidonia::economy_tests;

use lophidonia::admin;
use lophidonia::horse;
use lophidonia::shard::{Self, Shards};
use lophidonia::shop::{Self, Shop};
use lophidonia::vault::{Self, Vault};
use sui::coin;
use sui::random;
use sui::test_scenario as ts;

public struct FAKE_LOFI has drop {}

const TEAM: address = @0xA;
const PLAYER: address = @0xB;

fun setup(): ts::Scenario {
    let mut s = ts::begin(TEAM);
    shard::init_for_testing(s.ctx());
    shop::init_for_testing(s.ctx());
    let cap = admin::new_for_testing(s.ctx());
    vault::create<FAKE_LOFI>(&cap, 2000, s.ctx());
    s.next_tx(TEAM);
    let mut shop = s.take_shared<Shop>();
    shop.set_item(&cap, b"skin.flurry".to_string(), b"Flurry Lofi".to_string(), b"https://x/flurry.png".to_string(), 200, 50);
    shop.set_horse_prices(&cap, 300, 100);
    ts::return_shared(shop);
    transfer::public_transfer(cap, TEAM);
    s.next_tx(PLAYER);
    s
}

#[test]
fun shards_buy_a_cosmetic_and_are_burned() {
    let mut s = setup();
    let mut shards = s.take_shared<Shards>();
    let mut shop = s.take_shared<Shop>();
    let pay = shards.mint_for_testing(200, s.ctx());
    assert!(shards.supply() == 200);
    let skin = shop.buy_with_shards(&mut shards, pay, b"skin.flurry".to_string(), s.ctx());
    assert!(shards.supply() == 0);
    assert!(skin.item() == b"skin.flurry".to_string());
    transfer::public_transfer(skin, PLAYER);
    ts::return_shared(shards);
    ts::return_shared(shop);
    s.end();
}

#[test, expected_failure(abort_code = shard::EWrongAmount)]
fun shards_must_pay_the_exact_price() {
    let mut s = setup();
    let mut shards = s.take_shared<Shards>();
    let mut shop = s.take_shared<Shop>();
    let pay = shards.mint_for_testing(199, s.ctx());
    let skin = shop.buy_with_shards(&mut shards, pay, b"skin.flurry".to_string(), s.ctx());
    transfer::public_transfer(skin, PLAYER);
    abort
}

#[test]
fun lofi_purchase_burns_a_share_and_funds_the_vault() {
    let mut s = setup();
    let mut v = s.take_shared<Vault<FAKE_LOFI>>();
    let mut shop = s.take_shared<Shop>();
    let skin = shop.buy_with_lofi(&mut v, coin::mint_for_testing<FAKE_LOFI>(50, s.ctx()), b"skin.flurry".to_string(), s.ctx());
    transfer::public_transfer(skin, PLAYER);
    assert!(v.balance() == 40); // 20% of 50 burned
    assert!(v.burned() == 10);
    ts::return_shared(v);
    ts::return_shared(shop);
    s.end();
}

#[test]
fun the_vault_pays_out_only_what_it_holds() {
    let mut s = setup();
    let mut v = s.take_shared<Vault<FAKE_LOFI>>();
    v.fund(coin::mint_for_testing<FAKE_LOFI>(1000, s.ctx()));
    s.next_tx(TEAM);
    let cap = s.take_from_sender<admin::AdminCap>();
    v.pay(&cap, PLAYER, 600, s.ctx());
    assert!(v.balance() == 400);
    s.return_to_sender(cap);
    s.next_tx(PLAYER);
    let prize = s.take_from_sender<coin::Coin<FAKE_LOFI>>();
    assert!(prize.value() == 600);
    s.return_to_sender(prize);
    ts::return_shared(v);
    s.end();
}

#[test, expected_failure]
fun the_vault_cannot_overpay() {
    let mut s = setup();
    let mut v = s.take_shared<Vault<FAKE_LOFI>>();
    v.fund(coin::mint_for_testing<FAKE_LOFI>(100, s.ctx()));
    s.next_tx(TEAM);
    let cap = s.take_from_sender<admin::AdminCap>();
    v.pay(&cap, PLAYER, 101, s.ctx());
    abort
}

#[test]
fun foals_inherit_from_their_parents_and_breeding_gets_dearer() {
    let mut s = setup();
    let mut g = random::new_generator_from_seed_for_testing(b"lophidonia");
    let mut a = horse::mint_random(&mut g, s.ctx());
    let mut b = horse::mint_random(&mut g, s.ctx());
    assert!(horse::breed_fee(&a, &b, 100) == 100);
    let foal = horse::foal(&mut a, &mut b, &mut g, s.ctx());
    assert!(foal.generation() == 1);
    assert!(foal.speed() >= 1 && foal.speed() <= 100);
    assert!(foal.coat() < horse::coats());
    assert!(a.foals() == 1 && b.foals() == 1);
    assert!(horse::breed_fee(&a, &b, 100) == 200);
    transfer::public_transfer(a, PLAYER);
    transfer::public_transfer(b, PLAYER);
    transfer::public_transfer(foal, PLAYER);
    s.end();
}

#[test]
fun a_horse_bought_with_shards_burns_the_price() {
    let mut s = setup();
    s.next_tx(@0x0);
    random::create_for_testing(s.ctx());
    s.next_tx(@0x0);
    let mut r = s.take_shared<random::Random>();
    r.update_randomness_state_for_testing(0, x"1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F1F", s.ctx());
    s.next_tx(PLAYER);
    let mut shards = s.take_shared<Shards>();
    let shop = s.take_shared<Shop>();
    let pay = shards.mint_for_testing(300, s.ctx());
    shop::buy_horse(&shop, &mut shards, pay, &r, s.ctx());
    assert!(shards.supply() == 0);
    s.next_tx(PLAYER);
    let h = s.take_from_sender<horse::Horse>();
    assert!(h.generation() == 0);
    s.return_to_sender(h);
    ts::return_shared(shards);
    ts::return_shared(shop);
    ts::return_shared(r);
    s.end();
}
