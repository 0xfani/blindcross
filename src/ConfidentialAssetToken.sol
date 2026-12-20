// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

// ---------------------------------------------------------------------------
// ConfidentialAssetToken — demo asset ("ACME" mock equity) for BlindCross.
//
// Adapted from VeilBid's ConfidentialLaunchToken (wallechj/veilbid, MIT):
// ERC-7984 silent-zero-transfer semantics (insufficient balance transfers 0,
// never reverts — anti balance-probing), operator model with uint48 expiry,
// encrypted balances only. Trimmed: no ERC165, no Ownable library (inline
// owner), name/symbol/decimals as constants.
//
// Decimals = 6 to match cUSDCMock conventions. 1 lot = 1_000_000 token units.
// ---------------------------------------------------------------------------

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

contract ConfidentialAssetToken is ZamaBscConfig {
    string public constant name = "ACME Mock Equity";
    string public constant symbol = "ACME";
    uint8 public constant decimals = 6;

    address public owner;

    euint64 private _totalSupply;
    mapping(address => euint64) private _balances;
    mapping(address => mapping(address => uint48)) private _operators; // holder => operator => until

    error UnauthorizedCiphertext();
    error NotOwner();
    error ZeroAddress();
    error OperatorNotApproved(address holder, address operator);
    error OperatorExpired(address holder, address operator);

    event OperatorSet(address indexed holder, address indexed operator, uint48 until);
    event ConfidentialTransfer(address indexed from, address indexed to, euint64 amount);

    constructor() {
        owner = msg.sender;
        _totalSupply = FHE.asEuint64(0);
        FHE.allowThis(_totalSupply);
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    // ------------------------------------------------------------- operators

    function setOperator(address operator, uint48 until) external {
        _operators[msg.sender][operator] = until;
        emit OperatorSet(msg.sender, operator, until);
    }

    function isOperator(address holder, address spender) external view returns (bool) {
        uint48 until = _operators[holder][spender];
        return until != 0 && block.timestamp < until;
    }

    // -------------------------------------------------------------- views

    function confidentialBalanceOf(address account) external view returns (euint64) {
        return _balances[account];
    }

    function confidentialTotalSupply() external view returns (euint64) {
        return _totalSupply;
    }

    // -------------------------------------------------------------- mint

    /// @notice Plaintext mint (owner-only). Public supply is by design for a
    ///         demo asset token — VeilBid precedent.
    /// @dev Testnet only: the owner must keep cumulative mints within uint64 to avoid encrypted wraparound.
    function mint(address to, uint64 amount) external onlyOwner returns (euint64) {
        if (to == address(0)) revert ZeroAddress();
        euint64 enc = FHE.asEuint64(amount);
        FHE.allowThis(enc);
        _balances[to] = FHE.add(_balances[to], enc);
        FHE.allowThis(_balances[to]);
        FHE.allow(_balances[to], to); // holder can decrypt their own balance
        _totalSupply = FHE.add(_totalSupply, enc);
        FHE.allowThis(_totalSupply);
        return enc;
    }

    // ---------------------------------------------------------- transfers

    function confidentialTransfer(address to, euint64 amount) external returns (euint64) {
        if (!FHE.isSenderAllowed(amount)) revert UnauthorizedCiphertext();
        if (to == address(0)) revert ZeroAddress();
        return _transfer(msg.sender, to, amount);
    }

    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64) {
        if (!FHE.isSenderAllowed(amount)) revert UnauthorizedCiphertext();
        if (to == address(0)) revert ZeroAddress();
        uint48 until = _operators[from][msg.sender];
        if (until == 0) revert OperatorNotApproved(from, msg.sender);
        if (block.timestamp >= until) revert OperatorExpired(from, msg.sender);
        return _transfer(from, to, amount);
    }

    /// @dev Silent-zero semantics: if balance < amount, transfer 0 (no revert).
    ///      All-or-nothing — VeilBid/CipherOdds precedent.
    function _transfer(address from, address to, euint64 amount) internal returns (euint64) {
        euint64 bal = _balances[from];
        ebool sufficient = FHE.ge(bal, amount);
        euint64 actual = FHE.select(sufficient, amount, FHE.asEuint64(0));

        _balances[from] = FHE.sub(bal, actual);
        FHE.allowThis(_balances[from]);
        FHE.allow(_balances[from], from);
        _balances[to] = FHE.add(_balances[to], actual);
        FHE.allowThis(_balances[to]);
        FHE.allow(_balances[to], to); // holder can decrypt their own balance
        // The caller (e.g. BlindCrossSession) uses the returned handle right
        // away for funded-checks; a transient grant keeps it tx-scoped.
        FHE.allowTransient(actual, msg.sender);

        emit ConfidentialTransfer(from, to, actual);
        return actual;
    }
}
