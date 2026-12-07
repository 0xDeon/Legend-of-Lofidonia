/// Horses: owned, ridden at the stables, bred for better foals, resold through Kiosk.
///
/// A foal's speed and stamina sit near its parents' average, with a small random swing that
/// leans upward, so good lines take many generations. Its coat comes from a parent, or rarely
/// mutates. Each foal a horse sires doubles its next breeding fee.
module lophidonia::horse;

use lophidonia::admin::AdminCap;
use lophidonia::royalty;
use std::string::String;
use sui::display_registry::DisplayRegistry;
use sui::package;
use sui::random::RandomGenerator;
use sui::transfer_policy;

const ROYALTY_BPS: u64 = 500;
const COATS: u8 = 8;
const MAX_STAT: u8 = 100;
const MAX_FEE_DOUBLINGS: u64 = 10;

public struct HORSE has drop {}

public struct Horse has key, store {
    id: UID,
    name: String,
    coat: u8,
    speed: u8,
    stamina: u8,
    generation: u64,
    foals: u64,
}

#[allow(lint(share_owned))]
fun init(otw: HORSE, ctx: &mut TxContext) {
    let publisher = package::claim(otw, ctx);
    let (mut policy, cap) = transfer_policy::new<Horse>(&publisher, ctx);
    royalty::add(&mut policy, &cap, ROYALTY_BPS);
    transfer::public_share_object(policy);
    transfer::public_transfer(cap, ctx.sender());
    transfer::public_transfer(publisher, ctx.sender());
}

/// A first-generation horse with middling stats.
public(package) fun mint_random(g: &mut RandomGenerator, ctx: &mut TxContext): Horse {
    Horse {
        id: object::new(ctx),
        name: b"Wild horse".to_string(),
        coat: g.generate_u8_in_range(0, COATS - 1),
        speed: g.generate_u8_in_range(40, 60),
        stamina: g.generate_u8_in_range(40, 60),
        generation: 0,
        foals: 0,
    }
}

public(package) fun foal(a: &mut Horse, b: &mut Horse, g: &mut RandomGenerator, ctx: &mut TxContext): Horse {
    let coat = if (g.generate_u8_in_range(0, 9) == 0) g.generate_u8_in_range(0, COATS - 1)
        else if (g.generate_bool()) a.coat
        else b.coat;
    let speed = inherit(a.speed, b.speed, g);
    let stamina = inherit(a.stamina, b.stamina, g);
    a.foals = a.foals + 1;
    b.foals = b.foals + 1;
    Horse {
        id: object::new(ctx),
        name: b"Foal".to_string(),
        coat,
        speed,
        stamina,
        generation: a.generation.max(b.generation) + 1,
        foals: 0,
    }
}

/// Parents' average, then -5..+8.
fun inherit(x: u8, y: u8, g: &mut RandomGenerator): u8 {
    let mid = ((x as u64) + (y as u64)) / 2;
    let swing = g.generate_u64_in_range(0, 13);
    let v = if (mid + swing < 5) 1 else mid + swing - 5;
    if (v > (MAX_STAT as u64)) MAX_STAT else if (v == 0) 1 else (v as u8)
}

/// What breeding `a` with `b` costs: `base`, doubled for each foal the busier parent has sired.
public fun breed_fee(a: &Horse, b: &Horse, base: u64): u64 {
    base << (a.foals.max(b.foals).min(MAX_FEE_DOUBLINGS) as u8)
}

public fun rename(h: &mut Horse, name: String) { h.name = name }

public fun coats(): u8 { COATS }
public fun coat(h: &Horse): u8 { h.coat }
public fun speed(h: &Horse): u8 { h.speed }
public fun stamina(h: &Horse): u8 { h.stamina }
public fun generation(h: &Horse): u64 { h.generation }
public fun foals(h: &Horse): u64 { h.foals }

/// `image_url` is a template such as "https://<walrus>/coats/{coat}.png".
#[allow(lint(self_transfer))]
public fun create_display(registry: &mut DisplayRegistry, _: &AdminCap, image_url: String, ctx: &mut TxContext) {
    let (mut display, cap) = sui::display_registry::new(registry, std::internal::permit<Horse>(), ctx);
    display.set(&cap, b"name".to_string(), b"{name}".to_string());
    display.set(&cap, b"image_url".to_string(), image_url);
    display.set(&cap, b"description".to_string(), b"Generation {generation} horse. Speed {speed}, stamina {stamina}.".to_string());
    display.set(&cap, b"project_url".to_string(), b"https://github.com/0xDeon/Legend-of-Lofidonia".to_string());
    display.share();
    transfer::public_transfer(cap, ctx.sender());
}
