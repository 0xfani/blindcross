// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title SpikeAccumulator — BlindCross gas spike (fase 1: go/no-go)
/// @notice Minimal two-sided encrypted accumulator: buyBuckets + sellBuckets updated via
///         FHE.add (the cheapest FHE op), aggregates made publicly decryptable on close.
///         Purpose: measure REAL gas of submitOrder + closeSession on BSC testnet (chain 97)
///         before committing to the full BlindCrossSession design.
/// @dev Scope decisions for the spike (documented so the numbers stay honest):
///      - `side` and `tick` are PLAINTEXT routing metadata (like address/timing in the real design);
///        only `size` is encrypted. This keeps comparisons out of the hot path (BRIEF 3.6).
///        In the full design, side/tick get bound into the same Zama input proof (Zaku pattern)
///        so terms cannot be swapped — that binding is a phase-2 concern, not a gas question.
///      - Submitters are NOT allowed to decrypt aggregate buckets (depth stays hidden);
///        only the contract (allowThis) can, until closeSession makes aggregates public.
///      - Guardrail from BRIEF 2.1: 8–16 ticks enforced in constructor.
contract SpikeAccumulator is ZamaBscConfig {
    enum Side {
        Buy,
        Sell
    }

    uint8 public immutable numTicks;
    uint256 public orderCount;
    bool public closed;

    euint64[] public buyBuckets;
    euint64[] public sellBuckets;

    event OrderSubmitted(address indexed submitter, Side side, uint8 tick, uint256 timestamp);
    event SessionClosed(uint256 timestamp, uint256 totalOrders);

    constructor(uint8 _numTicks) {
        require(_numTicks >= 8 && _numTicks <= 16, "ticks must be 8-16");
        numTicks = _numTicks;
        buyBuckets = new euint64[](_numTicks);
        sellBuckets = new euint64[](_numTicks);
    }

    /// @notice Submit one encrypted order; size accumulates into the encrypted bucket.
    /// @param side Buy or Sell.
    /// @param tick Price tick index (0..numTicks-1), public routing metadata.
    /// @param encryptedSize Encrypted order size (euint64) with Zama input proof.
    /// @param inputProof Zama input proof binding the encrypted input to this sender.
    function submitOrder(Side side, uint8 tick, externalEuint64 encryptedSize, bytes calldata inputProof)
        external
    {
        require(!closed, "session closed");
        require(tick < numTicks, "tick out of bounds");

        euint64 size = FHE.fromExternal(encryptedSize, inputProof);

        euint64 bucket;
        if (side == Side.Buy) {
            bucket = FHE.add(buyBuckets[tick], size);
            buyBuckets[tick] = bucket;
        } else {
            bucket = FHE.add(sellBuckets[tick], size);
            sellBuckets[tick] = bucket;
        }
        // Only the contract can see bucket depth; submitters cannot decrypt the aggregate.
        FHE.allowThis(bucket);

        unchecked {
            orderCount++;
        }
        emit OrderSubmitted(msg.sender, side, tick, block.timestamp);
    }

    /// @notice Permissionless close: aggregates become publicly decryptable (VeilBid pattern).
    ///         Clears the door for anyone to verify the clearing result from public handles.
    function closeSession() external {
        require(!closed, "session closed");
        closed = true;
        for (uint8 t = 0; t < numTicks; t++) {
            FHE.makePubliclyDecryptable(buyBuckets[t]);
            FHE.makePubliclyDecryptable(sellBuckets[t]);
        }
        emit SessionClosed(block.timestamp, orderCount);
    }
}