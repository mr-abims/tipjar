/**
 * Network configuration for the Tip Jar dApp.
 *
 * This project targets Stellar **Testnet** only. Every value here is a testnet
 * endpoint, and `assertTestnet` is used as a guard before any signing flow so a
 * wallet left on Mainnet can never accidentally send real funds.
 */

/** Stellar Testnet network passphrase. Used to scope every signature. */
export const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";

/** Human-readable network name Freighter reports for testnet. */
export const NETWORK_NAME = "TESTNET";

/** Horizon REST API — used for classic accounts, balances and payments. */
export const HORIZON_URL = "https://horizon-testnet.stellar.org";

/** Soroban JSON-RPC — used for smart contract simulation and submission. */
export const SOROBAN_RPC_URL = "https://soroban-testnet.stellar.org";

/** Friendbot funds brand-new testnet accounts with 10,000 XLM. */
export const FRIENDBOT_URL = "https://friendbot.stellar.org";

/**
 * The Stellar Asset Contract (SAC) address for native XLM on testnet.
 *
 * Every classic asset has a deterministic contract address so it can be used
 * from Soroban. Verify with:
 *   stellar contract id asset --asset native --network testnet
 */
export const NATIVE_SAC_ID =
  process.env.NEXT_PUBLIC_NATIVE_SAC_ID ??
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

/**
 * Deployed Tip Jar contract ID. Set after `stellar contract deploy`.
 * When absent the UI hides the Soroban ("jar") path and only offers the
 * classic payment path, so the app is always usable.
 */
export const TIPJAR_CONTRACT_ID = process.env.NEXT_PUBLIC_TIPJAR_CONTRACT_ID ?? "";

/**
 * Address that receives direct (classic) tips. Defaults to the contract owner.
 */
export const TIP_DESTINATION = process.env.NEXT_PUBLIC_TIP_DESTINATION ?? "";

/** True when a Tip Jar contract has been configured. */
export const hasContract = (): boolean => TIPJAR_CONTRACT_ID.startsWith("C");

/** True when a classic tip destination has been configured. */
export const hasDestination = (): boolean => TIP_DESTINATION.startsWith("G");

/** Block explorer link for a transaction hash. */
export const explorerTxUrl = (hash: string): string =>
  `https://stellar.expert/explorer/testnet/tx/${hash}`;

/** Block explorer link for an account. */
export const explorerAccountUrl = (address: string): string =>
  `https://stellar.expert/explorer/testnet/account/${address}`;

/** Block explorer link for a contract. */
export const explorerContractUrl = (contractId: string): string =>
  `https://stellar.expert/explorer/testnet/contract/${contractId}`;

/**
 * Throws when the connected wallet is not on testnet.
 *
 * Freighter reports the passphrase of whatever network the user has selected.
 * Comparing passphrases (rather than the display name) is the reliable check,
 * because the passphrase is what actually scopes a signature to a network.
 */
export function assertTestnet(networkPassphrase: string | null | undefined): void {
  if (networkPassphrase !== NETWORK_PASSPHRASE) {
    throw new Error(
      "Your wallet is not on Stellar Testnet. Open Freighter and switch the network to Testnet.",
    );
  }
}

/** Shorten an address for display: GABC…WXYZ */
export function truncateAddress(address: string, lead = 4, tail = 4): string {
  if (address.length <= lead + tail + 1) return address;
  return `${address.slice(0, lead)}…${address.slice(-tail)}`;
}
