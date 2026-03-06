// relay.js — pure relay library, zero hardhat dependency
//
// Takes private keys directly. Works in any environment:
// scripts, backend services, CLI tools, etc.
//
// Usage:
//   const relay = require('./relay');
//   const provider = new ethers.JsonRpcProvider(RPC_URL);
//   const owner    = new ethers.Wallet(OWNER_PRIVATE_KEY,    provider);
//   const executor = new ethers.Wallet(EXECUTOR_PRIVATE_KEY, provider);
//   const { request, sig } = await relay.ownerSign({ owner, relayAddress, relayAbi, target, data });
//   await relay.executorRelay({ executor, relayAddress, relayAbi, request, sig });

"use strict";

const { ethers } = require("ethers");

// ─── ABI (minimal — only what relay.js needs) ────────────────────────────────

const RELAY_ABI = [
  "function nonces(address) view returns (uint256)",
  "function verify((address owner, address target, bytes data, uint256 nonce), bytes) view returns (bool)",
  "function relay((address owner, address target, bytes data, uint256 nonce), bytes) returns (bytes)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
];

// ─── EIP-712 types (must match GasRelay.sol) ────────────────────────────────

const DOMAIN_NAME    = "GasRelay";
const DOMAIN_VERSION = "1";

const EIP712_TYPES = {
  CallRequest: [
    { name: "owner",  type: "address" },
    { name: "target", type: "address" },
    { name: "data",   type: "bytes"   },
    { name: "nonce",  type: "uint256" },
  ],
};

// ─── ownerSign ───────────────────────────────────────────────────────────────

/**
 * Owner builds and signs a CallRequest — spends zero gas.
 *
 * @param {object} params
 * @param {ethers.Wallet} params.owner          Private-key wallet of the owner
 * @param {string}        params.relayAddress   Deployed GasRelay contract address
 * @param {string}        params.target         Contract address to call
 * @param {string}        params.data           ABI-encoded calldata (e.g. iface.encodeFunctionData(...))
 * @param {string|number} [params.chainId]      Optional — auto-fetched if omitted
 * @param {Array}         [params.relayAbi]     Optional custom ABI (defaults to RELAY_ABI)
 *
 * @returns {Promise<{ request: object, sig: string }>}
 */
async function ownerSign({ owner, relayAddress, target, data, chainId, relayAbi }) {
  const abi      = relayAbi ?? RELAY_ABI;
  const contract = new ethers.Contract(relayAddress, abi, owner.provider);

  const [nonce, network] = await Promise.all([
    contract.nonces(owner.address),
    chainId != null
      ? Promise.resolve({ chainId: BigInt(chainId) })
      : owner.provider.getNetwork(),
  ]);

  const domain = {
    name:              DOMAIN_NAME,
    version:           DOMAIN_VERSION,
    chainId:           network.chainId,
    verifyingContract: relayAddress,
  };

  const request = {
    owner:  owner.address,
    target,
    data,
    nonce,
  };

  const sig = await owner.signTypedData(domain, EIP712_TYPES, request);

  return { request, sig };
}

// ─── verify (off-chain pre-check) ───────────────────────────────────────────

/**
 * Returns true if sig is valid and nonce is correct (pure read — no gas).
 *
 * @param {object} params
 * @param {ethers.Provider} params.provider
 * @param {string}          params.relayAddress
 * @param {object}          params.request
 * @param {string}          params.sig
 * @param {Array}           [params.relayAbi]
 */
async function verifyRequest({ provider, relayAddress, request, sig, relayAbi }) {
  const abi      = relayAbi ?? RELAY_ABI;
  const contract = new ethers.Contract(relayAddress, abi, provider);
  return contract.verify(request, sig);
}

// ─── executorRelay ───────────────────────────────────────────────────────────

/**
 * Executor submits the signed request — executor's wallet pays gas.
 *
 * @param {object} params
 * @param {ethers.Wallet} params.executor      Private-key wallet of the executor
 * @param {string}        params.relayAddress  Deployed GasRelay contract address
 * @param {object}        params.request       From ownerSign()
 * @param {string}        params.sig           From ownerSign()
 * @param {Array}         [params.relayAbi]    Optional custom ABI
 *
 * @returns {Promise<ethers.TransactionReceipt>}
 */
async function executorRelay({ executor, relayAddress, request, sig, relayAbi }) {
  const abi      = relayAbi ?? RELAY_ABI;
  const contract = new ethers.Contract(relayAddress, abi, executor);
  const tx       = await contract.relay(request, sig);
  return tx.wait();
}

// ─── Exports ─────────────────────────────────────────────────────────────────

module.exports = {
  ownerSign,
  verifyRequest,
  executorRelay,
  RELAY_ABI,
  EIP712_TYPES,
};
