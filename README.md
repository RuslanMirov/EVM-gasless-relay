# Gas Relay — owner signs, executor pays gas

## File structure

```
relay.js                  ← pure relay library (no hardhat, takes private keys)
contracts/
  Counter.sol             ← plain onlyOwner counter — zero meta-tx code
  GasRelay.sol            ← thin EIP-712 wrapper; executor calls this, pays gas
scripts/
  compile.js              ← compile contracts with bundled solc
  hardhat-demo.js         ← hardhat script that uses relay.js
  standalone.js           ← env-based script, runs against any RPC
test/
  relay.test.js           ← 16 tests using relay.js directly
hardhat.config.js
package.json
.env.example
```

---

## Quick start

```bash
npm install
npm run compile
npm test
npm run demo
```

---

## relay.js — the library

Zero hardhat dependency. Takes `ethers.Wallet` instances directly.

```js
const relay    = require('./relay');
const { ethers } = require('ethers');

const provider = new ethers.JsonRpcProvider(RPC_URL);
const owner    = new ethers.Wallet(OWNER_PRIVATE_KEY,    provider);
const executor = new ethers.Wallet(EXECUTOR_PRIVATE_KEY, provider);

// 1. Owner signs — zero gas
const { request, sig } = await relay.ownerSign({
  owner,
  relayAddress,          // deployed GasRelay contract
  target: counterAddress,
  data:   iface.encodeFunctionData('increment'),
});

// 2. Optional: verify before submitting
const valid = await relay.verifyRequest({ provider, relayAddress, request, sig });

// 3. Executor submits — pays gas
const receipt = await relay.executorRelay({ executor, relayAddress, request, sig });
```

### API

| Function | Description |
|---|---|
| `ownerSign({ owner, relayAddress, target, data })` | Owner builds + signs CallRequest (EIP-712). Returns `{ request, sig }`. Zero gas. |
| `verifyRequest({ provider, relayAddress, request, sig })` | Off-chain validity check. Returns `true/false`. |
| `executorRelay({ executor, relayAddress, request, sig })` | Executor submits to chain. Returns `TransactionReceipt`. |

---

## scripts/hardhat-demo.js — using relay.js inside hardhat

```js
const relay = require('../relay');  // ← import the lib

const { request, sig } = await relay.ownerSign({ owner, relayAddress, target, data });
const receipt = await relay.executorRelay({ executor, relayAddress, request, sig });
```

Run: `npm run demo`

---

## scripts/standalone.js — using relay.js with .env

No hardhat. Run against any chain.

```bash
# 1. Start a local node
npx hardhat node --config hardhat.config.js

# 2. Deploy contracts
npx hardhat run scripts/deploy.js --config hardhat.config.js --network localhost

# 3. Copy addresses to .env
cp .env.example .env
# fill in RELAY_ADDRESS and COUNTER_ADDRESS from step 2

# 4. Run
node scripts/standalone.js
```

Expected output:
```
[owner]    signing increment()...
           nonce : 0   valid : true

[executor] submitting to chain...
           gasUsed : 81183

Balances AFTER:
  owner   : 10000.000000 ETH   Δ  0.000000 ETH  ← owner paid nothing
  executor: 9999.999871 ETH   Δ -0.000129 ETH  ← executor paid gas
```

---

## How it works

```
Owner (key A)                         Executor (key B)
    │                                       │
    │  relay.ownerSign()                    │
    │  EIP-712 sign CallRequest             │
    │  no broadcast, no gas                 │
    │                                       │
    │ ─── { request, sig } ────────────────►│
    │                                       │
    │                                       │  relay.executorRelay()
    │                                       │  GasRelay.relay(request, sig)
    │                                       │  executor pays gas ✓
    │                                       ▼
    │                               GasRelay contract
    │                               • EIP-712 sig verify
    │                               • nonce++ (replay guard)
    │                               • counter.increment()
    │                                 msg.sender = GasRelay
    │                                       │
    │                                       ▼
    │                                Counter contract
    │                                owner == GasRelay ✓
    │                                count++
```

**Setup requirement:** `Counter.owner = address(GasRelay)`.
Deploy script handles this automatically.

---

## Test results — 16 passing

```
Deployment                             3 tests
relay.ownerSign()                      3 tests  (fields, valid sig, wrong signer)
relay.executorRelay()                  4 tests  (count, owner Δ=0, executor Δ=gas, incrementBy)
Replay protection                      3 tests  (nonce++, replay reverts, sequential)
Forgery protection                     2 tests  (executor/stranger direct call rejected)
Gas                                    1 test   (81 183 gas < 120 000)
```
