/// The season prize vault for a premium coin (real $LOFI on mainnet, mock LOFI on testnet).
///
/// $LOFI cannot be minted by anyone, so the game never creates it: players pay it in, a fixed
/// share of every payment is burned, and the rest waits for season prizes. Payouts can only
/// come out of what the vault holds.
module lophidonia::vault;

use lophidonia::admin::AdminCap;
use sui::balance::{Self, Balance};
use sui::coin::Coin;
use sui::event;

const BURN_ADDRESS: address = @0x0;
const BPS: u64 = 10_000;

#[error(code = 0)]
const EBadBurn: vector<u8> = b"The burn share is in basis points, at most 10000.";

public struct Vault<phantom T> has key {
    id: UID,
    balance: Balance<T>,
    burn_bps: u64,
    burned: u64,
    season: u64,
}

public struct Burned has copy, drop { amount: u64 }
public struct Payout has copy, drop { season: u64, to: address, amount: u64 }

public fun create<T>(_: &AdminCap, burn_bps: u64, ctx: &mut TxContext) {
    assert!(burn_bps <= BPS, EBadBurn);
    transfer::share_object(Vault<T> { id: object::new(ctx), balance: balance::zero(), burn_bps, burned: 0, season: 1 });
}

/// Anyone can top up the prize pool.
public fun fund<T>(vault: &mut Vault<T>, coin: Coin<T>) {
    vault.balance.join(coin.into_balance());
}

/// A player's payment: burn the vault's share, keep the rest for prizes.
public(package) fun take<T>(vault: &mut Vault<T>, mut payment: Coin<T>, ctx: &mut TxContext) {
    let burn = payment.value() * vault.burn_bps / BPS;
    if (burn > 0) {
        transfer::public_transfer(payment.split(burn, ctx), BURN_ADDRESS);
        vault.burned = vault.burned + burn;
        event::emit(Burned { amount: burn });
    };
    vault.balance.join(payment.into_balance());
}

public fun pay<T>(vault: &mut Vault<T>, _: &AdminCap, to: address, amount: u64, ctx: &mut TxContext) {
    transfer::public_transfer(vault.balance.split(amount).into_coin(ctx), to);
    event::emit(Payout { season: vault.season, to, amount });
}

public fun next_season<T>(vault: &mut Vault<T>, _: &AdminCap) {
    vault.season = vault.season + 1;
}

public fun balance<T>(vault: &Vault<T>): u64 { vault.balance.value() }
public fun burned<T>(vault: &Vault<T>): u64 { vault.burned }
public fun season<T>(vault: &Vault<T>): u64 { vault.season }
