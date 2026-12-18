// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";

/// @title IERC7984Token — minimal ERC-7984 surface used by BlindCrossSession
/// @notice Trimmed from VeilBid's IERC7984 (wallechj/veilbid, MIT license).
///         Only the five functions the session contract actually calls are kept.
interface IERC7984Token {
    function setOperator(address operator, uint48 until) external;

    function isOperator(address holder, address spender) external view returns (bool);

    function confidentialBalanceOf(address account) external view returns (euint64);

    function confidentialTransfer(address to, euint64 amount) external returns (euint64);

    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64);
}