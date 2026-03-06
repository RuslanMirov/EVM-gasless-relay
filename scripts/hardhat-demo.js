// scripts/hardhat-demo.js
//
// Hardhat script that uses relay.js.
// Run: npx hardhat run scripts/hardhat-demo.js --config hardhat.config.js --no-compile

"use strict";

const hre        = require("hardhat");
const { ethers } = hre;
const relay      = require("../relay");   // ← pure relay lib

const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";

function walletFromIndex(i, provider) {
  return ethers.HDNodeWallet
    .fromPhrase(HARDHAT_MNEMONIC, "", `m/44'/60'/0'/0/${i}`)
    .connect(provider);
}

const fmt = (wei) => parseFloat(ethers.formatEther(wei)).toFixed(6) + " ETH";
const hr  = ()    => console.log("─".repeat(60));

async function main() {
  const provider = ethers.provider;
  const [deployer] = await ethers.getSigners();

  // Real wallets (private keys) for owner + executor
  const owner    = walletFromIndex(1, provider);
  const executor = walletFromIndex(2, provider);

  hr();
  console.log(" Hardhat demo — using relay.js");
  hr();
  console.log(" owner   :", owner.address);
  console.log(" executor:", executor.address);

  // ── Deploy contracts ──────────────────────────────────────────────────────

  const GasRelay = await ethers.getContractFactory("GasRelay");
  const gasRelay = await GasRelay.connect(deployer).deploy();
  await gasRelay.waitForDeployment();
  const relayAddress = await gasRelay.getAddress();

  const Counter = await ethers.getContractFactory("Counter");
  const counter = await Counter.connect(deployer).deploy();
  await counter.waitForDeployment();
  const counterAddress = await counter.getAddress();

  // Transfer Counter ownership to GasRelay
  await counter.connect(deployer).transferOwnership(relayAddress);

  console.log("\n Deployed:");
  console.log("  GasRelay :", relayAddress);
  console.log("  Counter  :", counterAddress);
  console.log("  owner    :", await counter.owner(), "(= GasRelay)");

  // ── Balances before ───────────────────────────────────────────────────────

  const ownerBal0    = await provider.getBalance(owner.address);
  const executorBal0 = await provider.getBalance(executor.address);
  console.log("\n Balances BEFORE:");
  console.log("  owner   :", fmt(ownerBal0));
  console.log("  executor:", fmt(executorBal0));

  // ── Owner signs via relay.js ──────────────────────────────────────────────

  const iface = new ethers.Interface([
    "function increment()",
    "function incrementBy(uint256)",
  ]);

  console.log("\n [owner] signing increment()...");
  const { request, sig } = await relay.ownerSign({
    owner,
    relayAddress,
    target: counterAddress,
    data:   iface.encodeFunctionData("increment"),
  });
  console.log("  nonce :", request.nonce.toString());
  console.log("  sig   :", sig.slice(0, 20) + "...");

  // Off-chain verify before sending
  const valid = await relay.verifyRequest({
    provider, relayAddress, request, sig,
  });
  console.log("  valid :", valid);

  // ── Executor submits via relay.js ─────────────────────────────────────────

  console.log("\n [executor] submitting...");
  const receipt = await relay.executorRelay({
    executor,
    relayAddress,
    request,
    sig,
  });
  console.log("  gasUsed     :", receipt.gasUsed.toString());
  console.log("  count after :", (await counter.count()).toString());

  // ── Balances after ────────────────────────────────────────────────────────

  const ownerBal1    = await provider.getBalance(owner.address);
  const executorBal1 = await provider.getBalance(executor.address);
  const gasCost      = receipt.gasUsed * receipt.gasPrice;

  console.log("\n Balances AFTER:");
  console.log("  owner   :", fmt(ownerBal1),    " Δ", fmt(ownerBal1    - ownerBal0));
  console.log("  executor:", fmt(executorBal1), " Δ", fmt(executorBal1 - executorBal0));
  console.log("  gas cost:", fmt(gasCost));

  // ── Second: incrementBy(5) ────────────────────────────────────────────────

  const { request: req2, sig: sig2 } = await relay.ownerSign({
    owner, relayAddress, target: counterAddress,
    data: iface.encodeFunctionData("incrementBy", [5]),
  });
  await relay.executorRelay({ executor, relayAddress, request: req2, sig: sig2 });
  console.log("\n After incrementBy(5):", (await counter.count()).toString());

  hr();
  console.log(" ✅  owner paid 0 ETH.  executor paid gas.");
  hr();
}

main().catch((e) => { console.error(e); process.exit(1); });
