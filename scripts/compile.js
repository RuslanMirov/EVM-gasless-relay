const solc = require("solc");
const fs   = require("fs");
const path = require("path");

// Always resolve from the project root (where package.json lives),
// regardless of which directory you run the script from.
const ROOT = path.resolve(__dirname, "..")

const sources = {
  "Counter.sol":  { content: fs.readFileSync(path.join(ROOT, "contracts/Counter.sol"),  "utf8") },
  "GasRelay.sol": { content: fs.readFileSync(path.join(ROOT, "contracts/GasRelay.sol"), "utf8") },
};

const out = JSON.parse(solc.compile(JSON.stringify({
  language: "Solidity",
  sources,
  settings: {
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { "*": { "*": ["abi", "evm.bytecode", "evm.deployedBytecode"] } },
  },
})));

const errs = (out.errors || []).filter(e => e.severity === "error");
if (errs.length) { console.error(errs); process.exit(1); }

for (const [file, contracts] of Object.entries(out.contracts)) {
  for (const [name, data] of Object.entries(contracts)) {
    const dir = path.join(ROOT, "artifacts/contracts", file);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({
      _format:               "hh-sol-artifact-1",
      contractName:          name,
      sourceName:            file,
      abi:                   data.abi,
      bytecode:              "0x" + data.evm.bytecode.object,
      deployedBytecode:      "0x" + data.evm.deployedBytecode.object,
      linkReferences:        {},
      deployedLinkReferences:{},
    }, null, 2));
    console.log("compiled", name, "→", path.relative(process.cwd(), path.join(dir, `${name}.json`)));
  }
}