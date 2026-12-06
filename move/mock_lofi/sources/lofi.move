/// Testnet stand-in for $LOFI (which exists only on mainnet). Anyone may take a small amount
/// from the faucet so judges and players can try premium purchases for free.
module mock_lofi::lofi;

use sui::coin::{Coin, TreasuryCap};
use sui::coin_registry;

const FAUCET_AMOUNT: u64 = 1_000_000_000_000; // 1,000 LOFI at 9 decimals

public struct LOFI has drop {}

public struct Faucet has key { id: UID, cap: TreasuryCap<LOFI> }

fun init(otw: LOFI, ctx: &mut TxContext) {
    let (currency, cap) = coin_registry::new_currency_with_otw(
        otw,
        9,
        b"LOFI".to_string(),
        b"Mock LOFI".to_string(),
        b"Testnet stand-in for Lofi the Yeti's $LOFI. No value.".to_string(),
        b"".to_string(),
        ctx,
    );
    let metadata = currency.finalize(ctx);
    transfer::public_transfer(metadata, ctx.sender());
    transfer::share_object(Faucet { id: object::new(ctx), cap });
}

public fun drip(faucet: &mut Faucet, ctx: &mut TxContext): Coin<LOFI> {
    faucet.cap.mint(FAUCET_AMOUNT, ctx)
}
