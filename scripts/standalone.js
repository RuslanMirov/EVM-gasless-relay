// scripts/standalone.js
//
// Standalone script — no hardhat. Reads private keys from env.
// Works against any RPC (local, testnet, mainnet).
//
// Usage:
//   OWNER_KEY=0x...    EXECUTOR_KEY=0x...    \
//   RELAY_ADDRESS=0x.. COUNTER_ADDRESS=0x..  \
//   RPC_URL=http://127.0.0.1:8545            \
//   node scripts/standalone.js

"use strict";

require("dotenv").config();
const { ethers } = require("ethers");
const relay      = require("../relay");   // ← same pure relay lib

// ── Config from env ───────────────────────────────────────────────────────────

const {
  RPC_URL          = "http://127.0.0.1:8545",
  OWNER_KEY,
  EXECUTOR_KEY,
  RELAY_ADDRESS,
  COUNTER_ADDRESS,
} = process.env;

function require_env(name, val) {
  if (!val) { console.error(`Missing env: ${name}`); process.exit(1); }
  return val;
}

// ── Counter ABI (only what we need) ──────────────────────────────────────────

const COUNTER_ABI = [
  "function count() view returns (uint256)",
  "function owner() view returns (address)",
  "function increment()",
  "function incrementBy(uint256)",
];

const fmt = (wei) => parseFloat(ethers.formatEther(wei)).toFixed(6) + " ETH";
const hr  = ()    => console.log("─".repeat(60));

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  // Validate env
  const ownerKey        = require_env("OWNER_KEY",        OWNER_KEY);
  const executorKey     = require_env("EXECUTOR_KEY",     EXECUTOR_KEY);
  const relayAddress    = require_env("RELAY_ADDRESS",    RELAY_ADDRESS);
  const counterAddress  = require_env("COUNTER_ADDRESS",  COUNTER_ADDRESS);

  // Connect
  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const owner    = new ethers.Wallet(ownerKey,    provider);
  const executor = new ethers.Wallet(executorKey, provider);

  const counter  = new ethers.Contract(counterAddress, COUNTER_ABI, provider);

  hr();
  console.log(" Standalone relay script");
  console.log(" RPC     :", RPC_URL);
  console.log(" owner   :", owner.address);
  console.log(" executor:", executor.address);
  console.log(" relay   :", relayAddress);
  console.log(" counter :", counterAddress);
  hr();

  // Sanity check
  const counterOwner = await counter.owner();
  if (counterOwner.toLowerCase() !== relayAddress.toLowerCase()) {
    console.error(`Counter.owner is ${counterOwner}, expected GasRelay ${relayAddress}`);
    console.error("Transfer ownership first: counter.transferOwnership(relayAddress)");
    process.exit(1);
  }

  console.log(" count before:", (await counter.count()).toString());

  // ── Balances before ───────────────────────────────────────────────────────

  const ownerBal0    = await provider.getBalance(owner.address);
  const executorBal0 = await provider.getBalance(executor.address);
  console.log("\n Balances BEFORE:");
  console.log("  owner   :", fmt(ownerBal0));
  console.log("  executor:", fmt(executorBal0));

  // ── Step 1: owner signs ───────────────────────────────────────────────────

  const iface = new ethers.Interface(COUNTER_ABI);
  const data  = iface.encodeFunctionData("increment");

  console.log("\n [owner] signing increment()...");
  const { request, sig } = await relay.ownerSign({
    owner,
    relayAddress,
    target: counterAddress,
    data,
  });
  console.log("  nonce :", request.nonce.toString());
  console.log("  sig   :", sig.slice(0, 20) + "...");

  // Off-chain verify
  const valid = await relay.verifyRequest({ provider, relayAddress, request, sig });
  console.log("  valid :", valid);
  if (!valid) { console.error("Signature invalid — aborting"); process.exit(1); }

  // ── Step 2: executor submits ──────────────────────────────────────────────

  console.log("\n [executor] submitting to chain...");
  const receipt = await relay.executorRelay({ executor, relayAddress, request, sig });

  console.log("  tx hash :", receipt.hash);
  console.log("  block   :", receipt.blockNumber);
  console.log("  gasUsed :", receipt.gasUsed.toString());

  // ── Results ───────────────────────────────────────────────────────────────

  const ownerBal1    = await provider.getBalance(owner.address);
  const executorBal1 = await provider.getBalance(executor.address);
  const gasCost      = receipt.gasUsed * receipt.gasPrice;

  console.log("\n Balances AFTER:");
  console.log("  owner   :", fmt(ownerBal1),    " Δ", fmt(ownerBal1    - ownerBal0));
  console.log("  executor:", fmt(executorBal1), " Δ", fmt(executorBal1 - executorBal0));
  console.log("  gas cost:", fmt(gasCost));
  console.log("\n count after:", (await counter.count()).toString());

  hr();
  console.log(" ✅  owner paid 0.  executor paid", fmt(gasCost));
  hr();
}

main().catch((e) => { console.error(e); process.exit(1); });
