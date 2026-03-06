// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title  GasRelay
 * @notice Thin relay contract that lets an executor pay gas on behalf
 *         of an owner, for ANY target contract — no changes to target needed.
 *
 * Pattern
 * ───────
 *  1. Owner signs a CallRequest off-chain (EIP-712) — zero gas.
 *  2. Executor calls GasRelay.relay(req, sig) — executor pays gas.
 *  3. GasRelay verifies sig, then calls target.call(data) FROM ITSELF.
 *     → BUT: target sees msg.sender == GasRelay, not owner.
 *
 * Limitation
 * ──────────
 *  This works for contracts where GasRelay IS the authorized caller
 *  (e.g. GasRelay == Counter.owner).
 *  For msg.sender == owner inside target, you need EIP-2771 (target must
 *  support _msgSender()) or EIP-4337 (Account Abstraction).
 *
 *  The correct usage: set Counter.owner = address(GasRelay).
 *  Owner controls GasRelay via signature; executor triggers it.
 */
contract GasRelay {

    // ── EIP-712 ──────────────────────────────────────────────────────────────

    bytes32 private constant _DOMAIN_TYPEHASH = keccak256(
        "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
    );
    bytes32 private constant _CALL_TYPEHASH = keccak256(
        "CallRequest(address owner,address target,bytes data,uint256 nonce)"
    );

    bytes32 public immutable DOMAIN_SEPARATOR;

    constructor() {
        DOMAIN_SEPARATOR = keccak256(abi.encode(
            _DOMAIN_TYPEHASH,
            keccak256("GasRelay"),
            keccak256("1"),
            block.chainid,
            address(this)
        ));
    }

    // ── Struct ───────────────────────────────────────────────────────────────

    struct CallRequest {
        address owner;   // who authorises this call
        address target;  // contract to call
        bytes   data;    // calldata
        uint256 nonce;   // replay protection
    }

    // ── Nonces ───────────────────────────────────────────────────────────────

    mapping(address => uint256) public nonces;

    // ── Verify ───────────────────────────────────────────────────────────────

    function verify(CallRequest calldata req, bytes calldata sig)
        public view returns (bool)
    {
        return nonces[req.owner] == req.nonce && _recover(req, sig) == req.owner;
    }

    // ── Relay ────────────────────────────────────────────────────────────────

    /**
     * @notice Executor calls this — pays gas — on behalf of the owner.
     *         GasRelay.relay() calls target on behalf of itself (GasRelay).
     *         For this to work the target must authorise GasRelay as caller.
     *         e.g.  Counter.owner == address(this GasRelay)
     */
    function relay(CallRequest calldata req, bytes calldata sig)
        external returns (bytes memory)
    {
        require(verify(req, sig), "GasRelay: bad sig or nonce");
        unchecked { nonces[req.owner]++; }

        (bool ok, bytes memory ret) = req.target.call(req.data);
        if (!ok) {
            if (ret.length > 0) {
                assembly { revert(add(ret, 32), mload(ret)) }
            }
            revert("GasRelay: call failed");
        }
        return ret;
    }

    // ── Internal ─────────────────────────────────────────────────────────────

    function _hash(CallRequest calldata req) internal view returns (bytes32) {
        return keccak256(abi.encodePacked(
            "\x19\x01",
            DOMAIN_SEPARATOR,
            keccak256(abi.encode(
                _CALL_TYPEHASH,
                req.owner,
                req.target,
                keccak256(req.data),
                req.nonce
            ))
        ));
    }

    function _recover(CallRequest calldata req, bytes calldata sig)
        internal view returns (address)
    {
        require(sig.length == 65, "GasRelay: bad sig length");
        bytes32 r; bytes32 s; uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        return ecrecover(_hash(req), v, r, s);
    }
}
