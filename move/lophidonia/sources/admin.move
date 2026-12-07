/// The team's key to the game's shared objects: prices, relic names, vaults, the claim signer.
module lophidonia::admin;

public struct AdminCap has key, store { id: UID }

fun init(ctx: &mut TxContext) {
    transfer::public_transfer(AdminCap { id: object::new(ctx) }, ctx.sender());
}

#[test_only]
public fun new_for_testing(ctx: &mut TxContext): AdminCap {
    AdminCap { id: object::new(ctx) }
}
