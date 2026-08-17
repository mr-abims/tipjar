#![no_std]


use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token, Address, Env, String, Vec,
};

/// Ledgers are ~5 seconds, so this is roughly one day.
const LEDGERS_PER_DAY: u32 = 17_280;

/// When a stored entry has fewer than this many ledgers left, extend it.
const TTL_THRESHOLD: u32 = LEDGERS_PER_DAY * 30;

/// Extend entries out to roughly 90 days each time they are touched.
const TTL_EXTEND_TO: u32 = LEDGERS_PER_DAY * 90;

/// Upper bound on a tip message, in bytes.
///
/// Unlike a classic memo's hard 28-byte cap this is our own choice, but some
/// limit is necessary: message bytes live in contract storage, and storage is
/// rent-bearing.
const MAX_MESSAGE_BYTES: u32 = 280;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The jar has already been set up.
    AlreadyInitialized = 1,
    /// Caller is not the jar owner.
    NotOwner = 2,
    /// Amount was zero or negative.
    InvalidAmount = 3,
    /// Message exceeded `MAX_MESSAGE_BYTES`.
    MessageTooLong = 4,
    /// Requested withdrawal exceeds the jar's balance.
    InsufficientBalance = 5,
}

/// A single tip, as stored on-chain.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TipRecord {
    /// Who sent it.
    pub from: Address,
    /// How much, in stroops.
    pub amount: i128,
    /// Their message. May be empty.
    pub message: String,
    /// Ledger sequence the tip landed in.
    pub ledger: u32,
}

/// Storage keys.
///
/// A single enum keeps every key in one place, so it is obvious what the
/// contract stores and impossible to typo a raw symbol.
#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    /// Address allowed to withdraw.
    Owner,
    /// SAC address of the asset this jar accepts (native XLM in practice).
    Token,
    /// How many tips have been recorded.
    Count,
    /// Lifetime sum of all tips, in stroops.
    Total,
    /// An individual tip, by zero-based index.
    Tip(u32),
}

#[contract]
pub struct TipJar;

#[contractimpl]
impl TipJar {
    /// Set up the jar at deploy time.
    ///
    /// Using `__constructor` rather than a separate `init` function removes an
    /// entire class of bug: there is no window between deployment and
    /// initialisation in which someone else could claim ownership, because
    /// construction happens atomically as part of the deploy.
    ///
    /// * `owner` — the only address permitted to withdraw
    /// * `token` — SAC address of the accepted asset (native XLM's SAC)
    pub fn __constructor(env: Env, owner: Address, token: Address) {
        let storage = env.storage().instance();

        storage.set(&DataKey::Owner, &owner);
        storage.set(&DataKey::Token, &token);
        storage.set(&DataKey::Count, &0u32);
        storage.set(&DataKey::Total, &0i128);

        storage.extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    /// Send a tip into the jar.
    ///
    /// `from` must authorize the call. That single authorization also covers
    /// the nested SAC transfer below, so the tipper approves once in their
    /// wallet and both the invocation and the token movement are permitted.
    pub fn tip(
        env: Env,
        from: Address,
        amount: i128,
        message: String,
    ) -> Result<u32, Error> {
        // Proves the caller controls `from`. Without this, anyone could pass
        // someone else's address and spend their balance.
        from.require_auth();

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        if message.len() > MAX_MESSAGE_BYTES {
            return Err(Error::MessageTooLong);
        }

        let storage = env.storage().instance();
        let token_address: Address = storage
            .get(&DataKey::Token)
            .expect("jar is not initialised");

        // Pull the XLM in. This fails and reverts the whole invocation if the
        // tipper cannot cover it, so no partial state is ever written.
        token::Client::new(&env, &token_address).transfer(
            &from,
            &env.current_contract_address(),
            &amount,
        );

        let index: u32 = storage.get(&DataKey::Count).unwrap_or(0);
        let total: i128 = storage.get(&DataKey::Total).unwrap_or(0);

        let record = TipRecord {
            from,
            amount,
            message,
            ledger: env.ledger().sequence(),
        };

        // Individual tips go in persistent storage rather than instance
        // storage: the list grows without bound, and instance storage is
        // loaded in full on every single invocation. Keeping the unbounded
        // part out of it stops the jar getting more expensive with every tip.
        env.storage().persistent().set(&DataKey::Tip(index), &record);
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::Tip(index), TTL_THRESHOLD, TTL_EXTEND_TO);

        storage.set(&DataKey::Count, &(index + 1));
        storage.set(&DataKey::Total, &(total + amount));
        storage.extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);

        Ok(index)
    }

    /// Read a page of tips, oldest first, starting at `start`.
    ///
    /// Paginated because returning every tip would eventually exceed the
    /// invocation's memory budget and make the call fail outright.
    pub fn get_tips(env: Env, start: u32, limit: u32) -> Vec<TipRecord> {
        let count: u32 = env
            .storage()
            .instance()
            .get(&DataKey::Count)
            .unwrap_or(0);

        let mut tips = Vec::new(&env);

        if start >= count {
            return tips;
        }

        // Saturating so a caller asking for more than exists just gets what
        // there is, rather than reading past the end.
        let end = start.saturating_add(limit).min(count);

        for index in start..end {
            if let Some(tip) = env
                .storage()
                .persistent()
                .get::<DataKey, TipRecord>(&DataKey::Tip(index))
            {
                tips.push_back(tip);
            }
            // A missing entry means its TTL lapsed and it was archived. Skip
            // it rather than failing the whole read.
        }

        tips
    }

    /// Aggregate figures: `(lifetime_total, tip_count, current_balance)`.
    ///
    /// `current_balance` is read live from the token contract rather than
    /// tracked in storage, so it stays correct after withdrawals and reflects
    /// any XLM sent directly to the contract address.
    pub fn stats(env: Env) -> (i128, u32, i128) {
        let storage = env.storage().instance();

        let total: i128 = storage.get(&DataKey::Total).unwrap_or(0);
        let count: u32 = storage.get(&DataKey::Count).unwrap_or(0);

        let balance = match storage.get::<DataKey, Address>(&DataKey::Token) {
            Some(token_address) => token::Client::new(&env, &token_address)
                .balance(&env.current_contract_address()),
            None => 0,
        };

        (total, count, balance)
    }

    /// Move XLM out of the jar. Owner only.
    pub fn withdraw(env: Env, to: Address, amount: i128) -> Result<(), Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let storage = env.storage().instance();
        let owner: Address = storage
            .get(&DataKey::Owner)
            .ok_or(Error::NotOwner)?;

        // The authorization check *is* the access control. Checking the owner
        // against some caller-supplied argument would be trivially bypassable;
        // requiring the owner's signature is not.
        owner.require_auth();

        let token_address: Address = storage
            .get(&DataKey::Token)
            .expect("jar is not initialised");
        let client = token::Client::new(&env, &token_address);

        let balance = client.balance(&env.current_contract_address());
        if amount > balance {
            return Err(Error::InsufficientBalance);
        }

        client.transfer(&env.current_contract_address(), &to, &amount);

        storage.extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);

        Ok(())
    }

    /// The jar's owner.
    pub fn owner(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Owner)
            .expect("jar is not initialised")
    }

    /// The asset this jar accepts.
    pub fn token(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Token)
            .expect("jar is not initialised")
    }
}

#[cfg(test)]
mod test;
