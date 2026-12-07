/// A Kiosk transfer-policy rule: every resale pays a share of its price, in SUI, to the policy.
module lophidonia::royalty;

use sui::coin::Coin;
use sui::sui::SUI;
use sui::transfer_policy::{Self as policy, TransferPolicy, TransferPolicyCap, TransferRequest};

const BPS: u64 = 10_000;

#[error(code = 0)]
const EWrongFee: vector<u8> = b"Pay exactly the royalty for this sale.";

public struct Rule has drop {}

public struct Config has store, drop { bps: u64 }

public fun add<T>(policy: &mut TransferPolicy<T>, cap: &TransferPolicyCap<T>, bps: u64) {
    policy::add_rule(Rule {}, policy, cap, Config { bps });
}

public fun fee<T>(policy: &TransferPolicy<T>, paid: u64): u64 {
    let config: &Config = policy::get_rule(Rule {}, policy);
    paid * config.bps / BPS
}

public fun pay<T>(policy: &mut TransferPolicy<T>, request: &mut TransferRequest<T>, payment: Coin<SUI>) {
    assert!(payment.value() == fee(policy, request.paid()), EWrongFee);
    policy::add_to_balance(Rule {}, policy, payment);
    policy::add_receipt(Rule {}, request);
}
