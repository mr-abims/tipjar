#![cfg(test)]

//! Tip Jar contract tests.
//!
//! These run against an in-memory ledger with a **mock Stellar Asset
//! Contract** standing in for native XLM. That keeps the suite fast, offline
//! and deterministic — no testnet, no funding, no waiting for ledgers.
//!
//! Auth is exercised both ways: `mock_all_auths` for the happy paths, and
//! `try_*` without mocked auth to prove the guards actually bite.

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token, Address, Env, String,
};

/// A jar wired up to a freshly minted mock token, plus funded tippers.
struct Harness<'a> {
    env: Env,
    client: TipJarClient<'a>,
    token: token::Client<'a>,
    owner: Address,
    alice: Address,
    bob: Address,
}

fn setup() -> Harness<'static> {
    let env = Env::default();

    let owner = Address::generate(&env);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    // Register a mock SAC. On testnet this role is played by the real native
    // XLM SAC; here it is a throwaway token we control so we can mint freely.
    let issuer = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(issuer.clone());
    let token_address = sac.address();

    let token = token::Client::new(&env, &token_address);
    let token_admin = token::StellarAssetClient::new(&env, &token_address);

    // Minting requires the issuer's authorization.
    env.mock_all_auths();
    token_admin.mint(&alice, &1_000_0000000);
    token_admin.mint(&bob, &1_000_0000000);

    // Deploy the jar, passing constructor arguments.
    let contract_id = env.register(TipJar, (owner.clone(), token_address.clone()));
    let client = TipJarClient::new(&env, &contract_id);

    // Clear the blanket auth used for minting. `mock_all_auths` applies to the
    // whole Env for the rest of the test, so leaving it on would silently
    // authorize every later call and make the negative auth tests vacuous.
    // Each test opts back in explicitly.
    env.set_auths(&[]);

    Harness {
        env,
        client,
        token,
        owner,
        alice,
        bob,
    }
}

#[test]
fn constructor_stores_owner_and_token() {
    let h = setup();

    assert_eq!(h.client.owner(), h.owner);
    assert_eq!(h.client.token(), h.token.address);

    let (total, count, balance) = h.client.stats();
    assert_eq!(total, 0);
    assert_eq!(count, 0);
    assert_eq!(balance, 0);
}

#[test]
fn tip_moves_xlm_and_records_the_tip() {
    let h = setup();
    h.env.mock_all_auths();

    let alice_before = h.token.balance(&h.alice);

    let index = h.client.tip(
        &h.alice,
        &50_0000000,
        &String::from_str(&h.env, "great work"),
    );

    // First tip gets index 0.
    assert_eq!(index, 0);

    // The XLM actually moved: out of Alice, into the contract.
    assert_eq!(h.token.balance(&h.alice), alice_before - 50_0000000);
    assert_eq!(h.token.balance(&h.client.address), 50_0000000);

    let (total, count, balance) = h.client.stats();
    assert_eq!(total, 50_0000000);
    assert_eq!(count, 1);
    assert_eq!(balance, 50_0000000);

    // And the record itself is readable.
    let tips = h.client.get_tips(&0, &10);
    assert_eq!(tips.len(), 1);

    let tip = tips.get(0).unwrap();
    assert_eq!(tip.from, h.alice);
    assert_eq!(tip.amount, 50_0000000);
    assert_eq!(tip.message, String::from_str(&h.env, "great work"));
}

#[test]
fn tips_accumulate_across_senders() {
    let h = setup();
    h.env.mock_all_auths();

    h.client
        .tip(&h.alice, &10_0000000, &String::from_str(&h.env, "one"));
    h.client
        .tip(&h.bob, &25_0000000, &String::from_str(&h.env, "two"));
    h.client
        .tip(&h.alice, &5_0000000, &String::from_str(&h.env, "three"));

    let (total, count, balance) = h.client.stats();
    assert_eq!(total, 40_0000000);
    assert_eq!(count, 3);
    assert_eq!(balance, 40_0000000);

    // Stored oldest-first, in arrival order.
    let tips = h.client.get_tips(&0, &10);
    assert_eq!(tips.len(), 3);
    assert_eq!(tips.get(0).unwrap().from, h.alice);
    assert_eq!(tips.get(1).unwrap().from, h.bob);
    assert_eq!(tips.get(2).unwrap().amount, 5_0000000);
}

#[test]
fn tip_records_the_ledger_sequence() {
    let h = setup();
    h.env.mock_all_auths();

    h.env.ledger().set_sequence_number(4_242);

    h.client
        .tip(&h.alice, &1_0000000, &String::from_str(&h.env, ""));

    let tips = h.client.get_tips(&0, &1);
    assert_eq!(tips.get(0).unwrap().ledger, 4_242);
}

#[test]
fn tip_accepts_an_empty_message() {
    let h = setup();
    h.env.mock_all_auths();

    h.client
        .tip(&h.alice, &1_0000000, &String::from_str(&h.env, ""));

    let tips = h.client.get_tips(&0, &1);
    assert_eq!(tips.get(0).unwrap().message, String::from_str(&h.env, ""));
}

#[test]
fn tip_rejects_zero_and_negative_amounts() {
    let h = setup();
    h.env.mock_all_auths();

    let empty = String::from_str(&h.env, "");

    assert_eq!(
        h.client.try_tip(&h.alice, &0, &empty),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        h.client.try_tip(&h.alice, &-5, &empty),
        Err(Ok(Error::InvalidAmount))
    );

    // Nothing was recorded by either failed attempt.
    let (_, count, _) = h.client.stats();
    assert_eq!(count, 0);
}

#[test]
fn tip_rejects_an_oversized_message() {
    let h = setup();
    h.env.mock_all_auths();

    // 281 bytes — one past the limit.
    let long = "x".repeat((MAX_MESSAGE_BYTES + 1) as usize);
    let message = String::from_str(&h.env, &long);

    assert_eq!(
        h.client.try_tip(&h.alice, &1_0000000, &message),
        Err(Ok(Error::MessageTooLong))
    );
}

#[test]
fn tip_accepts_a_message_exactly_at_the_limit() {
    let h = setup();
    h.env.mock_all_auths();

    let exact = "x".repeat(MAX_MESSAGE_BYTES as usize);
    let message = String::from_str(&h.env, &exact);

    h.client.tip(&h.alice, &1_0000000, &message);

    let (_, count, _) = h.client.stats();
    assert_eq!(count, 1);
}

#[test]
#[should_panic]
fn tip_without_authorization_fails() {
    let h = setup();

    // Deliberately no mock_all_auths: `from.require_auth()` has nothing to
    // satisfy it, so the invocation must panic rather than move Alice's funds.
    h.client
        .tip(&h.alice, &1_0000000, &String::from_str(&h.env, "sneaky"));
}

#[test]
fn tip_fails_when_the_tipper_cannot_cover_it() {
    let h = setup();
    h.env.mock_all_auths();

    // Alice holds 1,000 XLM; ask for far more. The SAC transfer panics, which
    // unwinds the whole invocation.
    let result = h.client.try_tip(
        &h.alice,
        &10_000_0000000,
        &String::from_str(&h.env, "too much"),
    );
    assert!(result.is_err());

    // Critically, no partial state was written.
    let (total, count, _) = h.client.stats();
    assert_eq!(total, 0);
    assert_eq!(count, 0);
}

#[test]
fn get_tips_paginates() {
    let h = setup();
    h.env.mock_all_auths();

    for index in 0..5 {
        h.client.tip(
            &h.alice,
            &((index + 1) as i128 * 1_0000000),
            &String::from_str(&h.env, "t"),
        );
    }

    // A window in the middle.
    let page = h.client.get_tips(&1, &2);
    assert_eq!(page.len(), 2);
    assert_eq!(page.get(0).unwrap().amount, 2_0000000);
    assert_eq!(page.get(1).unwrap().amount, 3_0000000);

    // A limit running past the end returns only what exists.
    let tail = h.client.get_tips(&3, &50);
    assert_eq!(tail.len(), 2);

    // Starting past the end is empty, not an error.
    assert_eq!(h.client.get_tips(&99, &10).len(), 0);

    // A zero limit is empty too.
    assert_eq!(h.client.get_tips(&0, &0).len(), 0);
}

#[test]
fn get_tips_on_an_empty_jar_is_empty() {
    let h = setup();
    assert_eq!(h.client.get_tips(&0, &10).len(), 0);
}

#[test]
fn owner_can_withdraw() {
    let h = setup();
    h.env.mock_all_auths();

    h.client
        .tip(&h.alice, &100_0000000, &String::from_str(&h.env, "here"));

    let owner_before = h.token.balance(&h.owner);

    h.client.withdraw(&h.owner, &40_0000000);

    assert_eq!(h.token.balance(&h.owner), owner_before + 40_0000000);
    assert_eq!(h.token.balance(&h.client.address), 60_0000000);

    // Lifetime total is history and must not move; only the balance drops.
    let (total, count, balance) = h.client.stats();
    assert_eq!(total, 100_0000000);
    assert_eq!(count, 1);
    assert_eq!(balance, 60_0000000);
}

#[test]
fn owner_can_withdraw_to_a_third_party() {
    let h = setup();
    h.env.mock_all_auths();

    h.client
        .tip(&h.alice, &10_0000000, &String::from_str(&h.env, ""));

    h.client.withdraw(&h.bob, &10_0000000);

    assert_eq!(h.token.balance(&h.client.address), 0);
}

#[test]
fn withdraw_rejects_more_than_the_jar_holds() {
    let h = setup();
    h.env.mock_all_auths();

    h.client
        .tip(&h.alice, &10_0000000, &String::from_str(&h.env, ""));

    assert_eq!(
        h.client.try_withdraw(&h.owner, &50_0000000),
        Err(Ok(Error::InsufficientBalance))
    );

    // Funds untouched.
    assert_eq!(h.token.balance(&h.client.address), 10_0000000);
}

#[test]
fn withdraw_rejects_non_positive_amounts() {
    let h = setup();
    h.env.mock_all_auths();

    assert_eq!(
        h.client.try_withdraw(&h.owner, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        h.client.try_withdraw(&h.owner, &-1),
        Err(Ok(Error::InvalidAmount))
    );
}

#[test]
#[should_panic]
fn withdraw_without_owner_authorization_fails() {
    let h = setup();

    // Fund the jar with auth mocked, then clear it so the withdrawal below has
    // nothing to satisfy `owner.require_auth()`.
    h.env.mock_all_auths();
    h.client
        .tip(&h.alice, &10_0000000, &String::from_str(&h.env, ""));

    h.env.set_auths(&[]);
    h.client.withdraw(&h.owner, &1_0000000);
}
