/// One-time claims signed by the game server.
///
/// The server signs the BCS bytes of `Claim` with ed25519. A claim names its issuer and its player,
/// expires, and carries a nonce that must rise with every claim the player redeems, so a voucher
/// works once, for one player, on one deployment.
module lophidonia::voucher;

use lophidonia::admin::AdminCap;
use sui::bcs;
use sui::clock::Clock;
use sui::ed25519;
use sui::table::{Self, Table};

const DOMAIN: vector<u8> = b"LOPHIDONIA_CLAIM_V1";

#[error(code = 0)]
const EBadSignature: vector<u8> = b"The server did not sign this claim.";
#[error(code = 1)]
const EExpired: vector<u8> = b"This claim has expired.";
#[error(code = 2)]
const EUsedNonce: vector<u8> = b"This claim was already used.";

public struct Issuer has key {
    id: UID,
    pubkey: vector<u8>,
    /// highest nonce each player has redeemed
    nonces: Table<address, u64>,
}

public struct Claim has drop {
    domain: vector<u8>,
    issuer: ID,
    player: address,
    kind: u8,
    amount: u64,
    nonce: u64,
    expires_ms: u64,
}

public fun create(_: &AdminCap, pubkey: vector<u8>, ctx: &mut TxContext) {
    transfer::share_object(Issuer { id: object::new(ctx), pubkey, nonces: table::new(ctx) });
}

public fun rotate(issuer: &mut Issuer, _: &AdminCap, pubkey: vector<u8>) {
    issuer.pubkey = pubkey;
}

/// The bytes the server signs.
public fun message(issuer: ID, player: address, kind: u8, amount: u64, nonce: u64, expires_ms: u64): vector<u8> {
    bcs::to_bytes(&Claim { domain: DOMAIN, issuer, player, kind, amount, nonce, expires_ms })
}

/// Check and consume a claim for the sender. Callers decide what the claim pays.
public(package) fun redeem(
    issuer: &mut Issuer,
    kind: u8,
    amount: u64,
    nonce: u64,
    expires_ms: u64,
    signature: vector<u8>,
    clock: &Clock,
    ctx: &TxContext,
) {
    let player = ctx.sender();
    let msg = message(object::id(issuer), player, kind, amount, nonce, expires_ms);
    assert!(ed25519::ed25519_verify(&signature, &issuer.pubkey, &msg), EBadSignature);
    assert!(clock.timestamp_ms() < expires_ms, EExpired);
    if (issuer.nonces.contains(player)) {
        let last = &mut issuer.nonces[player];
        assert!(nonce > *last, EUsedNonce);
        *last = nonce;
    } else {
        issuer.nonces.add(player, nonce);
    };
}

public fun last_nonce(issuer: &Issuer, player: address): u64 {
    if (issuer.nonces.contains(player)) issuer.nonces[player] else 0
}

#[test_only]
public fun create_with_id_for_testing(pubkey: vector<u8>, ctx: &mut TxContext): ID {
    let issuer = Issuer { id: object::new(ctx), pubkey, nonces: table::new(ctx) };
    let id = object::id(&issuer);
    transfer::share_object(issuer);
    id
}
