/// Mystic Shards: the soft currency players earn in expeditions.
///
/// Shards are a closed-loop `Token`: no `TokenPolicy` exists, so nothing can approve a transfer
/// or a conversion to `Coin`. Players can only split, join, keep and spend them in this game,
/// and every spend is burned. On-chain caps bound what any player, or a leaked server key,
/// can mint per day.
module lophidonia::shard;

use lophidonia::admin::AdminCap;
use lophidonia::voucher::{Self, Issuer};
use sui::clock::Clock;
use sui::coin::TreasuryCap;
use sui::coin_registry;
use sui::table::{Self, Table};
use sui::token::{Self, Token};

const KIND: u8 = 0;
const DAY_MS: u64 = 86_400_000;

#[error(code = 0)]
const EPlayerDailyLimit: vector<u8> = b"This player has claimed all the shards allowed today.";
#[error(code = 1)]
const EGlobalDailyLimit: vector<u8> = b"The game has minted all the shards allowed today.";
#[error(code = 2)]
const EWrongAmount: vector<u8> = b"Pay the exact price.";

public struct SHARD has drop {}

public struct Shards has key {
    id: UID,
    cap: TreasuryCap<SHARD>,
    per_player_daily: u64,
    global_daily: u64,
    day: u64,
    minted_today: u64,
    /// shards each player claimed on `day`
    claimed: Table<address, Claimed>,
}

public struct Claimed has store, drop { day: u64, amount: u64 }

fun init(otw: SHARD, ctx: &mut TxContext) {
    let (currency, cap) = coin_registry::new_currency_with_otw(
        otw,
        0,
        b"SHARD".to_string(),
        b"Mystic Shard".to_string(),
        b"Earned in Lophidonia's expeditions. Spent in its store. Never traded.".to_string(),
        b"".to_string(),
        ctx,
    );
    let metadata = currency.finalize(ctx);
    transfer::public_transfer(metadata, ctx.sender());
    share(cap, ctx);
}

fun share(cap: TreasuryCap<SHARD>, ctx: &mut TxContext) {
    transfer::share_object(Shards {
        id: object::new(ctx),
        cap,
        per_player_daily: 1500,
        global_daily: 1_000_000,
        day: 0,
        minted_today: 0,
        claimed: table::new(ctx),
    });
}

public fun set_limits(shards: &mut Shards, _: &AdminCap, per_player_daily: u64, global_daily: u64) {
    shards.per_player_daily = per_player_daily;
    shards.global_daily = global_daily;
}

/// Redeem a server voucher for `amount` shards, kept by the sender.
public fun claim(
    shards: &mut Shards,
    issuer: &mut Issuer,
    amount: u64,
    nonce: u64,
    expires_ms: u64,
    signature: vector<u8>,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    voucher::redeem(issuer, KIND, amount, nonce, expires_ms, signature, clock, ctx);
    let day = clock.timestamp_ms() / DAY_MS;
    if (day != shards.day) {
        shards.day = day;
        shards.minted_today = 0;
    };
    assert!(shards.minted_today + amount <= shards.global_daily, EGlobalDailyLimit);
    shards.minted_today = shards.minted_today + amount;

    let player = ctx.sender();
    if (!shards.claimed.contains(player)) shards.claimed.add(player, Claimed { day, amount: 0 });
    let mine = &mut shards.claimed[player];
    if (mine.day != day) *mine = Claimed { day, amount: 0 };
    assert!(mine.amount + amount <= shards.per_player_daily, EPlayerDailyLimit);
    mine.amount = mine.amount + amount;

    token::keep(token::mint(&mut shards.cap, amount, ctx), ctx);
}

/// Spend exactly `price` shards; they are burned.
public(package) fun spend(shards: &mut Shards, payment: Token<SHARD>, price: u64, ctx: &mut TxContext) {
    assert!(payment.value() == price, EWrongAmount);
    let request = token::spend(payment, ctx);
    token::confirm_with_treasury_cap(&mut shards.cap, request, ctx);
}

public fun supply(shards: &Shards): u64 { shards.cap.total_supply() }

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) {
    share(sui::coin::create_treasury_cap_for_testing<SHARD>(ctx), ctx);
}

#[test_only]
public fun mint_for_testing(shards: &mut Shards, amount: u64, ctx: &mut TxContext): Token<SHARD> {
    token::mint(&mut shards.cap, amount, ctx)
}
