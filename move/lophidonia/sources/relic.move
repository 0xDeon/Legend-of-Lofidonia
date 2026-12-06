/// Soulbound proof of play: one relic of each kind per player, earned in the story
/// (the hilt, blade and heart-stone of Dawnsplitter, and so on). Relics have no `store`,
/// so they can never be sold or moved.
module lophidonia::relic;

use lophidonia::admin::AdminCap;
use lophidonia::voucher::{Self, Issuer};
use std::string::String;
use sui::clock::Clock;
use sui::display_registry::DisplayRegistry;
use sui::table::{Self, Table};

const KIND: u8 = 1;

#[error(code = 0)]
const EUnknownRelic: vector<u8> = b"No relic of that kind.";
#[error(code = 1)]
const EAlreadyOwned: vector<u8> = b"This player already has that relic.";

public struct Relic has key {
    id: UID,
    kind: u64,
    name: String,
    image_url: String,
}

public struct Owned has copy, drop, store { player: address, kind: u64 }

public struct Kind has store, drop { name: String, image_url: String }

public struct Relics has key {
    id: UID,
    kinds: Table<u64, Kind>,
    owned: Table<Owned, bool>,
}

fun init(ctx: &mut TxContext) {
    transfer::share_object(Relics { id: object::new(ctx), kinds: table::new(ctx), owned: table::new(ctx) });
}

public fun set_kind(relics: &mut Relics, _: &AdminCap, kind: u64, name: String, image_url: String) {
    if (relics.kinds.contains(kind)) { relics.kinds.remove(kind); };
    relics.kinds.add(kind, Kind { name, image_url });
}

/// Redeem a server voucher for relic `kind` (the voucher's amount).
public fun claim(
    relics: &mut Relics,
    issuer: &mut Issuer,
    kind: u64,
    nonce: u64,
    expires_ms: u64,
    signature: vector<u8>,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    voucher::redeem(issuer, KIND, kind, nonce, expires_ms, signature, clock, ctx);
    assert!(relics.kinds.contains(kind), EUnknownRelic);
    let player = ctx.sender();
    let key = Owned { player, kind };
    assert!(!relics.owned.contains(key), EAlreadyOwned);
    relics.owned.add(key, true);
    let k = &relics.kinds[kind];
    transfer::transfer(Relic { id: object::new(ctx), kind, name: k.name, image_url: k.image_url }, player);
}

public fun owns(relics: &Relics, player: address, kind: u64): bool {
    relics.owned.contains(Owned { player, kind })
}

public fun kind(relic: &Relic): u64 { relic.kind }

#[allow(lint(self_transfer))]
public fun create_display(registry: &mut DisplayRegistry, _: &AdminCap, ctx: &mut TxContext) {
    let (mut display, cap) = sui::display_registry::new(registry, std::internal::permit<Relic>(), ctx);
    display.set(&cap, b"name".to_string(), b"{name}".to_string());
    display.set(&cap, b"image_url".to_string(), b"{image_url}".to_string());
    display.set(&cap, b"description".to_string(), b"Recovered in Lophidonia. Bound to its finder.".to_string());
    display.set(&cap, b"project_url".to_string(), b"https://github.com/0xDeon/Legend-of-Lofidonia".to_string());
    display.share();
    transfer::public_transfer(cap, ctx.sender());
}

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) { init(ctx) }
