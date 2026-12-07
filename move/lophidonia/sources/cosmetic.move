/// Tradable skins and tints. Sold by the shop; resold through Kiosk under a royalty.
module lophidonia::cosmetic;

use lophidonia::admin::AdminCap;
use lophidonia::royalty;
use std::string::String;
use sui::display_registry::DisplayRegistry;
use sui::package;
use sui::transfer_policy;

const ROYALTY_BPS: u64 = 500;

public struct COSMETIC has drop {}

public struct Cosmetic has key, store {
    id: UID,
    /// what the game unlocks, e.g. "skin.flurry"
    item: String,
    name: String,
    image_url: String,
}

#[allow(lint(share_owned))]
fun init(otw: COSMETIC, ctx: &mut TxContext) {
    let publisher = package::claim(otw, ctx);
    let (mut policy, cap) = transfer_policy::new<Cosmetic>(&publisher, ctx);
    royalty::add(&mut policy, &cap, ROYALTY_BPS);
    transfer::public_share_object(policy);
    transfer::public_transfer(cap, ctx.sender());
    transfer::public_transfer(publisher, ctx.sender());
}

public(package) fun mint(item: String, name: String, image_url: String, ctx: &mut TxContext): Cosmetic {
    Cosmetic { id: object::new(ctx), item, name, image_url }
}

public fun item(c: &Cosmetic): String { c.item }

#[allow(lint(self_transfer))]
public fun create_display(registry: &mut DisplayRegistry, _: &AdminCap, ctx: &mut TxContext) {
    let (mut display, cap) = sui::display_registry::new(registry, std::internal::permit<Cosmetic>(), ctx);
    display.set(&cap, b"name".to_string(), b"{name}".to_string());
    display.set(&cap, b"image_url".to_string(), b"{image_url}".to_string());
    display.set(&cap, b"description".to_string(), b"A Lophidonia cosmetic: {item}".to_string());
    display.set(&cap, b"project_url".to_string(), b"https://github.com/0xDeon/Legend-of-Lofidonia".to_string());
    display.share();
    transfer::public_transfer(cap, ctx.sender());
}
