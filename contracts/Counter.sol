// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title  Counter
 * @notice Plain contract — zero meta-tx logic inside.
 *         Only the owner (msg.sender) can increment.
 */
contract Counter {
    address public owner;
    uint256 public count;

    event Incremented(address indexed by, uint256 newCount);
    event OwnershipTransferred(address indexed prev, address indexed next);

    error NotOwner(address caller);
    error ZeroAddress();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner(msg.sender);
        _;
    }

    constructor() { owner = msg.sender; }

    function increment() external onlyOwner {
        unchecked { count++; }
        emit Incremented(msg.sender, count);
    }

    function incrementBy(uint256 amount) external onlyOwner {
        unchecked { count += amount; }
        emit Incremented(msg.sender, count);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }
}
