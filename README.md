# Tip Jar — Stellar Testnet

Send XLM tips two ways, side by side: a **classic payment**, or a **Soroban
contract** that records every tip on-chain.

| | Direct tip | Jar tip |
|---|---|---|
| Mechanism | Classic `payment` operation | Soroban contract call |
| Fee | 100 stroops, flat | Resource-based, ~10–100× more |
| Message | 28 **bytes** (memo) | 280 bytes, stored on-chain |
| Leaves a record? | Only the payment | Tipper, amount, message, ledger |

If you only want to move XLM, the classic payment wins on every axis. The
contract earns its place because it *remembers* — the tip feed is rebuilt from
contract storage, with no database and no indexer.

---

## Screenshots

### Wallet connected
![Freighter connected, showing the account and disconnect control](screenshots/wallet-connected.png)

### Balance displayed
![The connected wallet's XLM balance](screenshots/balance-displayed.png)

### Successful testnet transaction
![Success state with the full transaction hash](screenshots/transaction-success.png)

### Transaction result on-chain
![The same hash confirmed on stellar.expert](screenshots/transaction-explorer.png)

---

## Live on testnet

| | |
|---|---|
| **Contract** | [`CALLTYQL…GXSB3FA6`](https://stellar.expert/explorer/testnet/contract/CALLTYQLAFL273ESWYFG5ALN37M4ZEMWU3ARJZWOK6RNM6GLGXSB3FA6) |
| **Tip recipient** | [`GDDTZMXY…RPJUAENDA`](https://stellar.expert/explorer/testnet/account/GDDTZMXYNAMGRBLT6N4FBJWITWIO6KNBUVHNIERLJVLOU66RPJUAENDA) |
| **Example tip** | [`9ad3cf21…65d41731`](https://stellar.expert/explorer/testnet/tx/9ad3cf21d2cf3ee0ad239605b8c8c7ad1ebd06221998dbc4f74e605765d41731) — 5 XLM, ledger 4193559 |

Both paths have been exercised on-chain.

---

## Stack

Next.js 16 · TypeScript · Tailwind v4 · Freighter (`@stellar/freighter-api` v6) ·
`@stellar/stellar-sdk` v16 · Soroban contract in Rust (`soroban-sdk` 27)

Testnet only — the XLM has no value.

---

## Running it

**Prerequisites:** Node 20+, the [Freighter extension](https://www.freighter.app/)
set to Testnet. For contract work, Rust with the `wasm32v1-none` target and the
Stellar CLI (`brew install stellar-cli`).

```bash
npm install
cp .env.example .env.local     # set NEXT_PUBLIC_TIP_DESTINATION
npm run dev
```

The app works at this point — connect, fund via Friendbot, check your balance
and send a direct tip. The jar path stays hidden until a contract is configured.

### Deploy the contract

```bash
stellar keys generate --global tipjar-owner --network testnet --fund
stellar contract build

stellar contract deploy \
  --wasm target/wasm32v1-none/release/tipjar.wasm \
  --source tipjar-owner --network testnet \
  -- \
  --owner "$(stellar keys address tipjar-owner)" \
  --token CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC
```

Everything after the bare `--` goes to the contract's constructor. Put the
printed contract ID into `.env.local` as `NEXT_PUBLIC_TIPJAR_CONTRACT_ID` and
restart the dev server — Next.js inlines env vars at startup.

---

## Tests

```bash
npm run check     # typecheck + 21 JS tests + 17 contract tests
```

Contract tests run against an in-memory ledger with a mock Stellar Asset
Contract, so they need no network: unauthorized tipping and withdrawal,
over-withdrawal, invalid amounts, oversized messages, pagination bounds.

---

## Contract

| Function | Auth | Notes |
|---|---|---|
| `__constructor(owner, token)` | — | Runs at deploy, so ownership can't be claimed in between |
| `tip(from, amount, message)` | `from` | Pulls XLM via the SAC, stores the record |
| `get_tips(start, limit)` | — | Paginated |
| `stats()` | — | `(lifetime_total, count, live_balance)` |
| `withdraw(to, amount)` | `owner` | Authorization *is* the access control |

Soroban has no `payable` — moving XLM means calling the Stellar Asset Contract.
The tipper's single `require_auth()` propagates through the authorization tree
into the nested SAC `transfer`, so there's no separate approve step.
