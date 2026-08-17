/**
 * The "jar tip" path — a Soroban smart contract invocation.
 *
 * Where a classic payment is one operation and one submit, a contract call has
 * five distinct stages, and each exists for a reason:
 *
 *   1. build      — describe the call (contract, function, arguments)
 *   2. simulate   — the network dry-runs it to discover which ledger entries it
 *                   touches (the "footprint"), how much CPU/memory it burns,
 *                   and what authorizations it needs. Fees are resource-based,
 *                   so they cannot be known before this step.
 *   3. assemble   — fold the simulation results (footprint, resource fee, auth
 *                   entries) back into the transaction
 *   4. sign       — Freighter signs the assembled envelope
 *   5. send+poll  — submit, then poll until the ledger closes
 *
 * ## The polling trap
 *
 * `sendTransaction` returns as soon as the network *accepts* the transaction,
 * with `status: "PENDING"`. That is not success — it only means "queued". The
 * actual result arrives when a ledger closes a few seconds later.
 *
 * Critically, `getTransaction` **returns** `status: "NOT_FOUND"` while pending
 * rather than throwing. Code that wraps it in try/catch and returns the first
 * response resolves immediately with NOT_FOUND and reports a false success.
 * The SDK's `pollTransaction` handles the retry loop correctly, so we use it
 * instead of hand-rolling one.
 */

import {
  Address,
  BASE_FEE,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { Api, Server, assembleTransaction } from "@stellar/stellar-sdk/rpc";
import { SOROBAN_RPC_URL, TIPJAR_CONTRACT_ID, assertTestnet } from "./config";
import { signTransaction } from "./freighter";

/** Shared Soroban RPC client. Distinct from the Horizon client. */
export const soroban = new Server(SOROBAN_RPC_URL);

/** A tip as recorded on-chain by the contract. */
export interface TipRecord {
  from: string;
  amount: bigint;
  message: string;
  ledger: number;
}

/** Aggregate jar figures returned by the contract's `stats` function. */
export interface JarStats {
  /** Lifetime total tipped, in stroops. */
  total: bigint;
  /** Number of tips ever recorded. */
  count: number;
  /** Current undrawn balance held by the contract, in stroops. */
  balance: bigint;
}

/** Raised when a contract call fails, carrying the diagnostic text. */
export class ContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContractError";
  }
}

function requireContractId(): string {
  if (!TIPJAR_CONTRACT_ID) {
    throw new ContractError(
      "No Tip Jar contract is configured. Set NEXT_PUBLIC_TIPJAR_CONTRACT_ID after deploying.",
    );
  }
  return TIPJAR_CONTRACT_ID;
}

/**
 * Build an unsigned transaction that invokes a contract function.
 * `source` only supplies the sequence number and pays the fee at this stage.
 */
async function buildInvocation(
  source: string,
  method: string,
  args: xdr.ScVal[],
  networkPassphrase: string,
) {
  const account = await soroban.getAccount(source);

  return new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: requireContractId(),
        function: method,
        args,
      }),
    )
    .setTimeout(120)
    .build();
}

/**
 * Turn a failed simulation into a readable message.
 *
 * Contract panics surface here as text containing the host error code, e.g.
 * `Error(Contract, #3)`, which maps to our contract's error enum.
 */
function describeSimulationError(error: string): string {
  const contractErrors: Record<string, string> = {
    "#1": "The jar has already been initialised.",
    "#2": "Only the jar owner can do that.",
    "#3": "Tip amount must be greater than zero.",
    "#4": "That message is too long for the jar.",
    "#5": "The jar does not hold enough XLM for that withdrawal.",
  };

  for (const [code, message] of Object.entries(contractErrors)) {
    if (error.includes(`Error(Contract, ${code})`)) return message;
  }

  if (error.includes("InsufficientBalance") || error.includes("#10")) {
    return "Not enough XLM in your wallet to cover that tip.";
  }

  if (error.includes("MissingValue")) {
    return "The contract is not initialised, or that entry has expired from storage.";
  }

  return `The contract rejected the call. ${error}`;
}

/**
 * Read-only contract call.
 *
 * Simulation alone is enough for a query — nothing is signed, nothing is
 * submitted, and no fee is paid. The return value comes straight out of the
 * simulation result, which is why the tip feed loads instantly and for free.
 */
async function readContract<T>(
  method: string,
  args: xdr.ScVal[],
  readerAddress: string,
  networkPassphrase: string,
): Promise<T> {
  const tx = await buildInvocation(readerAddress, method, args, networkPassphrase);
  const sim = await soroban.simulateTransaction(tx);

  if (Api.isSimulationError(sim)) {
    throw new ContractError(describeSimulationError(sim.error));
  }

  if (!Api.isSimulationSuccess(sim) || !sim.result) {
    throw new ContractError(`The contract returned no value for ${method}.`);
  }

  return scValToNative(sim.result.retval) as T;
}

export interface SorobanTipParams {
  /** Tipper's public key. */
  from: string;
  /** Amount in stroops. */
  amountStroops: bigint;
  /** Message stored on-chain. No 28-byte memo limit applies here. */
  message: string;
  networkPassphrase: string;
}

/**
 * Send a tip into the jar contract.
 * @returns the transaction hash
 */
export async function sendSorobanTip(
  params: SorobanTipParams,
): Promise<string> {
  const { from, amountStroops, message, networkPassphrase } = params;

  assertTestnet(networkPassphrase);

  if (amountStroops <= 0n) {
    throw new Error("Amount must be greater than zero.");
  }

  // i128 must be passed as a BigInt. Passing a JS number here would silently
  // lose precision above 2^53 stroops (~900M XLM).
  const args = [
    new Address(from).toScVal(),
    nativeToScVal(amountStroops, { type: "i128" }),
    nativeToScVal(message.trim(), { type: "string" }),
  ];

  const tx = await buildInvocation(from, "tip", args, networkPassphrase);

  // Simulate explicitly rather than using prepareTransaction, so a contract
  // panic can be translated into a readable message before the user is asked
  // to sign anything.
  const sim = await soroban.simulateTransaction(tx);

  if (Api.isSimulationError(sim)) {
    throw new ContractError(describeSimulationError(sim.error));
  }

  // Fold footprint, resource fees and the authorization tree into the envelope.
  // The user's `require_auth` in the contract propagates down to the nested SAC
  // transfer, so no separate approve step is needed.
  const prepared = assembleTransaction(tx, sim).build();

  const signedXdr = await signTransaction(prepared.toXDR(), {
    networkPassphrase,
    address: from,
  });

  const signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
  const sent = await soroban.sendTransaction(signedTx);

  if (sent.status === "ERROR") {
    throw new ContractError(
      "The network rejected the transaction. It may be underfunded or malformed.",
    );
  }

  if (sent.status === "TRY_AGAIN_LATER") {
    throw new ContractError(
      "The network is congested and asked us to retry. Please try again in a moment.",
    );
  }

  // PENDING (or DUPLICATE) means accepted but not yet applied. Poll until a
  // ledger closes — this is the step that distinguishes real success from
  // "merely queued".
  const result = await soroban.pollTransaction(sent.hash, { attempts: 30 });

  if (result.status === Api.GetTransactionStatus.NOT_FOUND) {
    throw new ContractError(
      `The transaction did not confirm in time. It may still land — check hash ${sent.hash}.`,
    );
  }

  if (result.status === Api.GetTransactionStatus.FAILED) {
    throw new ContractError(
      "The transaction was applied but the contract call failed. Check the explorer for details.",
    );
  }

  return sent.hash;
}

/**
 * Withdraw XLM from the jar. Owner only — the contract enforces this, and a
 * non-owner attempt fails during simulation, before any signature is requested.
 */
export async function withdrawFromJar(params: {
  owner: string;
  to: string;
  amountStroops: bigint;
  networkPassphrase: string;
}): Promise<string> {
  const { owner, to, amountStroops, networkPassphrase } = params;

  assertTestnet(networkPassphrase);

  if (amountStroops <= 0n) {
    throw new Error("Amount must be greater than zero.");
  }

  const args = [
    new Address(to).toScVal(),
    nativeToScVal(amountStroops, { type: "i128" }),
  ];

  const tx = await buildInvocation(owner, "withdraw", args, networkPassphrase);
  const sim = await soroban.simulateTransaction(tx);

  if (Api.isSimulationError(sim)) {
    throw new ContractError(describeSimulationError(sim.error));
  }

  const prepared = assembleTransaction(tx, sim).build();

  const signedXdr = await signTransaction(prepared.toXDR(), {
    networkPassphrase,
    address: owner,
  });

  const signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
  const sent = await soroban.sendTransaction(signedTx);

  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
    throw new ContractError("The network rejected the withdrawal. Please try again.");
  }

  const result = await soroban.pollTransaction(sent.hash, { attempts: 30 });

  if (result.status !== Api.GetTransactionStatus.SUCCESS) {
    throw new ContractError("The withdrawal did not confirm. Check the explorer.");
  }

  return sent.hash;
}

/** Read aggregate jar figures. */
export async function getJarStats(
  readerAddress: string,
  networkPassphrase: string,
): Promise<JarStats> {
  // The contract returns a 3-tuple, which scValToNative gives back as an array.
  const [total, count, balance] = await readContract<[bigint, number, bigint]>(
    "stats",
    [],
    readerAddress,
    networkPassphrase,
  );

  return {
    total: BigInt(total),
    count: Number(count),
    balance: BigInt(balance),
  };
}

/** Read the jar owner's address. */
export async function getJarOwner(
  readerAddress: string,
  networkPassphrase: string,
): Promise<string> {
  return readContract<string>("owner", [], readerAddress, networkPassphrase);
}

/**
 * Read a page of tips, newest first.
 *
 * The contract stores tips under an incrementing index, so "newest first"
 * means walking backwards from the current count.
 */
export async function getTips(
  readerAddress: string,
  networkPassphrase: string,
  limit = 20,
): Promise<TipRecord[]> {
  const stats = await getJarStats(readerAddress, networkPassphrase);

  if (stats.count === 0) return [];

  const start = Math.max(0, stats.count - limit);
  const size = stats.count - start;

  const raw = await readContract<
    Array<{ from: string; amount: bigint; message: string; ledger: number }>
  >(
    "get_tips",
    [
      nativeToScVal(start, { type: "u32" }),
      nativeToScVal(size, { type: "u32" }),
    ],
    readerAddress,
    networkPassphrase,
  );

  return raw
    .map((tip) => ({
      from: tip.from,
      amount: BigInt(tip.amount),
      message: tip.message,
      ledger: Number(tip.ledger),
    }))
    .reverse();
}
