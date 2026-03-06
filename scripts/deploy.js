// scripts/deploy.js
//
// Deploys GasRelay + Counter, transfers Counter ownership to GasRelay,
// and saves the addresses to .deployed.json for use by standalone.js.
//
// Usage:
//   npx hardhat run scripts/deploy.js --config hardhat.config.js --network localhost
//   npx hardhat run scripts/deploy.js --config hardhat.config.js --network sepolia
//
// After running, copy addresses to .env:
//   RELAY_ADDRESS=...
//   COUNTER_ADDRESS=...

"use strict";

const hre    = require("hardhat");
const ethers = hre.ethers;
const fs     = require("fs");
const path   = require("path");

async function main() {
  const [deployer] = await ethers.getSigners();
  const network    = await ethers.provider.getNetwork();

  console.log("Network  :", network.name, `(chainId ${network.chainId})`);
  console.log("Deployer :", deployer.address);
  console.log("Balance  :", ethers.formatEther(await ethers.provider.getBalance(deployer.address)), "ETH");
  console.log();

  // ── Deploy GasRelay ────────────────────────────────────────────────────────

  console.log("Deploying GasRelay...");
  const GasRelay = await ethers.getContractFactory("GasRelay");
  const gasRelay = await GasRelay.connect(deployer).deploy();
  await gasRelay.waitForDeployment();
  const relayAddress = await gasRelay.getAddress();
  console.log("  GasRelay :", relayAddress);

  // ── Deploy Counter ─────────────────────────────────────────────────────────

  console.log("Deploying Counter...");
  const Counter = await ethers.getContractFactory("Counter");
  const counter = await Counter.connect(deployer).deploy();
  await counter.waitForDeployment();
  const counterAddress = await counter.getAddress();
  console.log("  Counter  :", counterAddress);

  // ── Transfer Counter ownership to GasRelay ─────────────────────────────────

  console.log("Transferring Counter ownership to GasRelay...");
  const tx = await counter.connect(deployer).transferOwnership(relayAddress);
  await tx.wait();
  console.log("  Counter.owner :", await counter.owner(), "(= GasRelay ✓)");

  // ── Save addresses ─────────────────────────────────────────────────────────

  const deployed = {
    network:        network.name,
    chainId:        network.chainId.toString(),
    deployer:       deployer.address,
    RELAY_ADDRESS:   relayAddress,
    COUNTER_ADDRESS: counterAddress,
  };

  const outPath = path.join(__dirname, "../.deployed.json");
  fs.writeFileSync(outPath, JSON.stringify(deployed, null, 2));

  console.log();
  console.log("Saved to .deployed.json");
  console.log();
  console.log("Add to your .env:");
  console.log(`  RELAY_ADDRESS=${relayAddress}`);
  console.log(`  COUNTER_ADDRESS=${counterAddress}`);
}

main().catch((e) => { console.error(e); process.exit(1); });