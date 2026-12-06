/// The in-game store: cosmetics for Shards or the premium coin, horses for Shards, and breeding.
/// Every Shard spent is burned; every premium payment goes through the season vault.
module lophidonia::shop;

use lophidonia::admin::AdminCap;
use lophidonia::cosmetic::{Self, Cosmetic};
use lophidonia::horse::{Self, Horse};
use lophidonia::shard::{Self, Shards, SHARD};
use lophidonia::vault::{Self, Vault};
use lophidonia::voucher::{Self, Issuer};
use std::string::String;
use sui::clock::Clock;
use sui::coin::Coin;
use sui::dynamic_field as df;
use sui::random::Random;
use sui::table::{Self, Table};
use sui::token::Token;

#[error(code = 0)]
const ENoSuchItem: vector<u8> = b"The store does not sell that.";
#[error(code = 1)]
const ENotForSale: vector<u8> = b"That item is not sold for this currency.";
#[error(code = 2)]
const EWrongAmount: vector<u8> = b"Pay the exact price.";
#[error(code = 3)]
const ENoSuchRecipe: vector<u8> = b"Nothing is crafted from that recipe.";

/// Voucher kind for crafted items (shards are 0, relics 1).
const CRAFT_KIND: u8 = 2;

/// Recipe number -> the shop item it makes, kept on the shop as a dynamic field.
public struct RecipeKey(u64) has copy, drop, store;

public struct Item has store, drop {
    name: String,
    image_url: String,
    /// price in Shards, 0 when not sold for Shards
    shards: u64,
    /// price in the premium coin, 0 when not sold for it
    lofi: u64,
}

public struct Shop has key {
    id: UID,
    items: Table<String, Item>,
    horse_shards: u64,
    breed_base: u64,
}

fun init(ctx: &mut TxContext) {
    transfer::share_object(Shop { id: object::new(ctx), items: table::new(ctx), horse_shards: 0, breed_base: 0 });
}

public fun set_item(shop: &mut Shop, _: &AdminCap, item: String, name: String, image_url: String, shards: u64, lofi: u64) {
    if (shop.items.contains(item)) { shop.items.remove(item); };
    shop.items.add(item, Item { name, image_url, shards, lofi });
}

public fun remove_item(shop: &mut Shop, _: &AdminCap, item: String) {
    shop.items.remove(item);
}

public fun set_horse_prices(shop: &mut Shop, _: &AdminCap, horse_shards: u64, breed_base: u64) {
    shop.horse_shards = horse_shards;
    shop.breed_base = breed_base;
}

public fun buy_with_shards(shop: &mut Shop, shards: &mut Shards, payment: Token<SHARD>, item: String, ctx: &mut TxContext): Cosmetic {
    assert!(shop.items.contains(item), ENoSuchItem);
    let it = &shop.items[item];
    assert!(it.shards > 0, ENotForSale);
    shard::spend(shards, payment, it.shards, ctx);
    cosmetic::mint(item, it.name, it.image_url, ctx)
}

public fun buy_with_lofi<T>(shop: &mut Shop, vault: &mut Vault<T>, payment: Coin<T>, item: String, ctx: &mut TxContext): Cosmetic {
    assert!(shop.items.contains(item), ENoSuchItem);
    let it = &shop.items[item];
    assert!(it.lofi > 0, ENotForSale);
    assert!(payment.value() == it.lofi, EWrongAmount);
    vault::take(vault, payment, ctx);
    cosmetic::mint(item, it.name, it.image_url, ctx)
}

/// A first-generation horse with random coat and stats, kept by the sender.
entry fun buy_horse(shop: &Shop, shards: &mut Shards, payment: Token<SHARD>, r: &Random, ctx: &mut TxContext) {
    assert!(shop.horse_shards > 0, ENotForSale);
    shard::spend(shards, payment, shop.horse_shards, ctx);
    let mut g = r.new_generator(ctx);
    transfer::public_transfer(horse::mint_random(&mut g, ctx), ctx.sender());
}

/// Breed two of the sender's horses for `horse::breed_fee` Shards; the foal is kept by the sender.
entry fun breed(shop: &Shop, shards: &mut Shards, a: &mut Horse, b: &mut Horse, payment: Token<SHARD>, r: &Random, ctx: &mut TxContext) {
    assert!(shop.breed_base > 0, ENotForSale);
    shard::spend(shards, payment, horse::breed_fee(a, b, shop.breed_base), ctx);
    let mut g = r.new_generator(ctx);
    transfer::public_transfer(horse::foal(a, b, &mut g, ctx), ctx.sender());
}

/// Crafted items live in the shop's catalog (usually priced 0, so they cannot be bought) and are
/// made from a recipe the server signs for, once it has taken the player's materials.
public fun set_recipe(shop: &mut Shop, _: &AdminCap, recipe: u64, item: String) {
    if (df::exists(&shop.id, RecipeKey(recipe))) { let _: String = df::remove(&mut shop.id, RecipeKey(recipe)); };
    df::add(&mut shop.id, RecipeKey(recipe), item);
}

/// Redeem a server voucher for the item `recipe` makes (the voucher's amount).
public fun claim_crafted(
    shop: &Shop,
    issuer: &mut Issuer,
    recipe: u64,
    nonce: u64,
    expires_ms: u64,
    signature: vector<u8>,
    clock: &Clock,
    ctx: &mut TxContext,
): Cosmetic {
    voucher::redeem(issuer, CRAFT_KIND, recipe, nonce, expires_ms, signature, clock, ctx);
    assert!(df::exists(&shop.id, RecipeKey(recipe)), ENoSuchRecipe);
    let item: String = *df::borrow(&shop.id, RecipeKey(recipe));
    let it = &shop.items[item];
    cosmetic::mint(item, it.name, it.image_url, ctx)
}

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) { init(ctx) }
