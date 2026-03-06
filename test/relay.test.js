// test/relay.test.js
"use strict";

const { expect } = require("chai");
const { ethers } = require("hardhat");
const relay      = require("../relay");   // ← pure relay lib, no hardhat inside

// Hardhat default keys for testing
const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";
function walletFromIndex(i, provider) {
  return ethers.HDNodeWallet
    .fromPhrase(HARDHAT_MNEMONIC, "", `m/44'/60'/0'/0/${i}`)
    .connect(provider);
}

// ─────────────────────────────────────────────────────────────────────────────

describe("GasRelay + Counter  (via relay.js)", function () {

  let gasRelay, counter, relayAddress, counterAddress;
  let owner, executor, stranger;
  let provider;

  beforeEach(async () => {
    provider = ethers.provider;
    const [deployer] = await ethers.getSigners();

    owner    = walletFromIndex(1, provider);
    executor = walletFromIndex(2, provider);
    stranger = walletFromIndex(3, provider);

    const GasRelay = await ethers.getContractFactory("GasRelay");
    gasRelay = await GasRelay.connect(deployer).deploy();
    await gasRelay.waitForDeployment();
    relayAddress = await gasRelay.getAddress();

    const Counter = await ethers.getContractFactory("Counter");
    counter = await Counter.connect(deployer).deploy();
    await counter.waitForDeployment();
    counterAddress = await counter.getAddress();

    await counter.connect(deployer).transferOwnership(relayAddress);
  });

  // ── helpers ───────────────────────────────────────────────────────────────

  const iface = new ethers.Interface([
    "function increment()",
    "function incrementBy(uint256)",
    "function transferOwnership(address)",
  ]);

  async function sign(data, signerWallet = owner) {
    return relay.ownerSign({
      owner:    signerWallet,
      relayAddress,
      target:   counterAddress,
      data,
    });
  }

  async function submit(request, sig) {
    return relay.executorRelay({ executor, relayAddress, request, sig });
  }

  // ── deployment ─────────────────────────────────────────────────────────────

  describe("Deployment", () => {
    it("Counter.owner == GasRelay", async () => {
      expect(await counter.owner()).to.equal(relayAddress);
    });
    it("count == 0", async () => {
      expect(await counter.count()).to.equal(0n);
    });
    it("owner nonce == 0", async () => {
      expect(await gasRelay.nonces(owner.address)).to.equal(0n);
    });
  });

  // ── relay.ownerSign ───────────────────────────────────────────────────────

  describe("relay.ownerSign()", () => {
    it("returns request with correct fields", async () => {
      const { request } = await sign(iface.encodeFunctionData("increment"));
      expect(request.owner).to.equal(owner.address);
      expect(request.target).to.equal(counterAddress);
      expect(request.nonce).to.equal(0n);
    });

    it("produces valid EIP-712 signature (verify = true)", async () => {
      const { request, sig } = await sign(iface.encodeFunctionData("increment"));
      const valid = await relay.verifyRequest({ provider, relayAddress, request, sig });
      expect(valid).to.be.true;
    });

    it("wrong signer → verify = false", async () => {
      const { request } = await sign(iface.encodeFunctionData("increment"));
      // stranger signs same request
      const chainId = (await provider.getNetwork()).chainId;
      const domain  = { name:"GasRelay", version:"1", chainId, verifyingContract: relayAddress };
      const badSig  = await stranger.signTypedData(domain, relay.EIP712_TYPES, request);
      const valid   = await relay.verifyRequest({ provider, relayAddress, request, sig: badSig });
      expect(valid).to.be.false;
    });
  });

  // ── relay.executorRelay ───────────────────────────────────────────────────

  describe("relay.executorRelay()", () => {
    it("increments count", async () => {
      const { request, sig } = await sign(iface.encodeFunctionData("increment"));
      await submit(request, sig);
      expect(await counter.count()).to.equal(1n);
    });

    it("owner ETH balance unchanged — owner paid 0 gas", async () => {
      const before = await provider.getBalance(owner.address);
      const { request, sig } = await sign(iface.encodeFunctionData("increment"));
      await submit(request, sig);
      expect(await provider.getBalance(owner.address)).to.equal(before);
    });

    it("executor ETH balance decreases by exact gas cost", async () => {
      const before           = await provider.getBalance(executor.address);
      const { request, sig } = await sign(iface.encodeFunctionData("increment"));
      const receipt          = await submit(request, sig);
      const gasCost          = receipt.gasUsed * receipt.gasPrice;
      expect(await provider.getBalance(executor.address)).to.equal(before - gasCost);
    });

    it("incrementBy(7) via relay", async () => {
      const { request, sig } = await sign(iface.encodeFunctionData("incrementBy", [7]));
      await submit(request, sig);
      expect(await counter.count()).to.equal(7n);
    });
  });

  // ── nonce / replay ────────────────────────────────────────────────────────

  describe("Replay protection", () => {
    it("nonce increments after relay", async () => {
      const { request, sig } = await sign(iface.encodeFunctionData("increment"));
      await submit(request, sig);
      expect(await gasRelay.nonces(owner.address)).to.equal(1n);
    });

    it("replaying same sig reverts", async () => {
      const { request, sig } = await sign(iface.encodeFunctionData("increment"));
      await submit(request, sig);
      await expect(gasRelay.connect(executor).relay(request, sig))
        .to.be.revertedWith("GasRelay: bad sig or nonce");
    });

    it("3 sequential relays — count = 3", async () => {
      for (let i = 0; i < 3; i++) {
        const { request, sig } = await sign(iface.encodeFunctionData("increment"));
        await submit(request, sig);
      }
      expect(await counter.count()).to.equal(3n);
    });
  });

  // ── forgery ───────────────────────────────────────────────────────────────

  describe("Forgery protection", () => {
    it("executor cannot call Counter directly", async () => {
      await expect(counter.connect(executor).increment())
        .to.be.revertedWithCustomError(counter, "NotOwner");
    });
    it("stranger cannot call Counter directly", async () => {
      await expect(counter.connect(stranger).increment())
        .to.be.revertedWithCustomError(counter, "NotOwner");
    });
  });

  // ── gas ───────────────────────────────────────────────────────────────────

  describe("Gas", () => {
    it("relayed increment() < 120 000 gas", async () => {
      const { request, sig } = await sign(iface.encodeFunctionData("increment"));
      const receipt          = await submit(request, sig);
      console.log("      gasUsed:", receipt.gasUsed.toString());
      expect(receipt.gasUsed).to.be.lt(120_000n);
    });
  });

});
