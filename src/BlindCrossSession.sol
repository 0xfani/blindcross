// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

// ---------------------------------------------------------------------------
// BlindCrossSession — two-sided confidential call auction on Zama FHEVM.
//
// Lifecycle: Open -> Closed -> Cleared -> Settled.
//   * submitOrder : side/tick/size arrive as ONE KMS input proof (Zaku binding
//     pattern); deposit collateral is pulled silently (ERC-7984 zero-transfer);
//     demand accumulates into per-tick encrypted buckets (VeilBid masked-add).
//   * closeSession: permissionless; bucket handles become publicly decryptable.
//   * finalizeClearing: ANYONE submits KMS decryption of the bucket handles;
//     FHE.checkSignatures verifies it on-chain, then the two-sided uniform-price
//     clearing is recomputed in plaintext from the verified inputs and published.
//   * claimOrder  : maker-only, branchless (VeilBid pattern) pro-rata fills at
//     the uniform clearing price; payouts via ERC-7984 confidential transfers.
//
// Clearing rule (variant "a", uniform pro-rata):
//   executable buys  = tick >= clearingTick ; executable sells = tick <= clearingTick
//   V(t)  = min(buyAbove(t), sellBelow(t)) ; clearingTick = argmax V(t), ties -> HIGHEST tick
//           (VeilBid's top-down sweep precedent)
//   Settle V / side demand in token units, rounding debits up and credits down.
//   BPS are display-only. No claimant depends on earlier claims or other books.
//
// Deposit bounds guarantee euint64 never wraps:
//   minPrice <= 1e12, priceStep <= 1e11, size <= 10_000
//   => max cash deposit = 10_000 * (1e12 + 15*1e11) = 2.5e16 << 2^64.
// ---------------------------------------------------------------------------

import {FHE, ebool, euint8, euint64, externalEbool, externalEuint8, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984Token} from "./interfaces/IERC7984Token.sol";

contract BlindCrossSession is ZamaBscConfig {
    // ------------------------------------------------------------- constants

    uint8 public constant MAX_TICKS = 16;
    uint8 public constant MIN_TICKS = 8;
    uint256 public constant MAX_ORDERS = 50;
    uint8 public constant MAX_CANCELS_PER_MAKER = 2;
    uint64 public constant MAX_SIZE_PER_ORDER = 10_000;
    uint64 public constant MAX_BUCKET = uint64(MAX_ORDERS) * MAX_SIZE_PER_ORDER; // 500_000 lots
    uint64 public constant ACME_UNITS = 1_000_000; // 1 lot = 1 ACME (6 decimals)
    uint64 public constant BPS_DENOMINATOR = 10_000;
    uint64 public constant MAX_MIN_PRICE = 1e12; // 1,000,000 cUSDC (6dp)
    uint64 public constant MAX_PRICE_STEP = 1e11;
    uint256 public constant MAX_WINDOW_MINUTES = 60;

    // ----------------------------------------------------------------- types

    enum Phase {
        Open,
        Closed,
        Cleared,
        Settled
    }

    struct Order {
        address maker; // public by design (Zaku/VeilBid precedent)
        ebool isBuy; // true = buy
        euint8 tick; // sanitized (0 if invalid input)
        euint64 size; // accepted lots (0 if rejected)
        euint64 deposit; // collateral actually locked (0 if rejected)
        bool claimed;
        bool cancelled;
    }

    struct Session {
        Phase phase;
        address creator;
        address asset; // ACME token (sell collateral + settlement asset)
        address paymentToken; // cUSDCMock (buy collateral + settlement cash)
        uint8 numTicks;
        uint64 minPrice; // price at tick 0, micro-cUSDC per lot
        uint64 priceStep; // micro-cUSDC per tick
        uint40 windowEnds;
        euint64[MAX_TICKS] buyBuckets; // encrypted demand per tick
        euint64[MAX_TICKS] sellBuckets; // encrypted supply per tick
        Order[] orders;
        mapping(address => bool) hasOrdered;
        uint32 resolvedCount; // claimed or cancelled; order IDs remain stable
        bool swept;
        euint64 assetEscrow;
        euint64 cashEscrow;
        // public clearing results (set once, KMS-verified at finalize)
        uint8 clearingTick;
        uint64 clearingPrice;
        uint64 fillBpsBuy;
        uint64 fillBpsSell;
        uint64 clearedVolume;
        uint64 buyDemand; // total accepted buy lots at/above clearingTick
        uint64 sellDemand; // total accepted sell lots at/below clearingTick
    }

    // --------------------------------------------------------------- storage

    mapping(uint256 => Session) private _sessions;
    mapping(uint256 sessionId => mapping(address maker => uint8)) public cancelCount;
    uint256 public sessionCount;

    // ---------------------------------------------------------------- errors

    error SessionNotFound(uint256 sessionId);
    error InvalidPhase(uint8 phase);
    error WindowNotEnded();
    error WindowEnded();
    error OrderLimitReached();
    error AlreadyOrdered();
    error OperatorNotApproved();
    error InvalidParams();
    error SessionEmpty();
    error CorruptDecryption();
    error NotOrderMaker();
    error AlreadyClaimed();
    error AlreadyCancelled();
    error OrderNotFound(uint256 orderId);
    error NotSessionCreator();
    error CancelLimitReached();
    error AlreadySwept();
    error ReentrantCall();

    bool private _entered;

    modifier nonReentrant() {
        if (_entered) revert ReentrantCall();
        _entered = true;
        _;
        _entered = false;
    }

    // ---------------------------------------------------------------- events

    event SessionOpened(
        uint256 indexed sessionId,
        address indexed creator,
        address asset,
        address paymentToken,
        uint8 numTicks,
        uint64 minPrice,
        uint64 priceStep,
        uint40 windowEnds
    );
    event OrderSubmitted(uint256 indexed sessionId, uint256 indexed orderId, address indexed maker);
    event OrderCancelled(uint256 indexed sessionId, uint256 indexed orderId, address indexed maker);
    event SessionClosed(uint256 indexed sessionId, uint256 orderCount);
    event ClearingFinalized(
        uint256 indexed sessionId,
        uint8 clearingTick,
        uint64 clearingPrice,
        uint64 clearedVolume,
        uint64 fillBpsBuy,
        uint64 fillBpsSell,
        uint64 buyDemand,
        uint64 sellDemand
    );
    event OrderClaimed(uint256 indexed sessionId, uint256 indexed orderId);
    event ResidualSwept(uint256 indexed sessionId);

    // ----------------------------------------------------------- openSession

    function openSession(
        address asset,
        address paymentToken,
        uint8 numTicks,
        uint64 minPrice,
        uint64 priceStep,
        uint256 windowMinutes
    ) external returns (uint256 sessionId) {
        if (asset == address(0) || paymentToken == address(0) || asset == paymentToken) revert InvalidParams();
        if (numTicks < MIN_TICKS || numTicks > MAX_TICKS) revert InvalidParams();
        if (minPrice == 0 || minPrice > MAX_MIN_PRICE) revert InvalidParams();
        if (priceStep == 0 || priceStep > MAX_PRICE_STEP) revert InvalidParams();
        if (windowMinutes == 0 || windowMinutes > MAX_WINDOW_MINUTES) revert InvalidParams();

        sessionId = ++sessionCount;
        Session storage s = _sessions[sessionId];
        s.phase = Phase.Open;
        s.creator = msg.sender;
        s.asset = asset;
        s.paymentToken = paymentToken;
        s.numTicks = numTicks;
        s.minPrice = minPrice;
        s.priceStep = priceStep;
        s.windowEnds = uint40(block.timestamp) + uint40(windowMinutes * 60);

        emit SessionOpened(sessionId, msg.sender, asset, paymentToken, numTicks, minPrice, priceStep, s.windowEnds);
    }

    // ---------------------------------------------------------- submitOrder

    /// @notice One KMS input proof covers side+tick+size (Zaku binding pattern):
    ///         the proof binds the three ciphertexts to the sender.
    function submitOrder(
        uint256 sessionId,
        externalEbool extSide,
        externalEuint8 extTick,
        externalEuint64 extSize,
        bytes calldata inputProof
    ) external nonReentrant {
        Session storage s = _sessions[sessionId];
        if (s.creator == address(0)) revert SessionNotFound(sessionId);
        if (s.phase != Phase.Open) revert InvalidPhase(uint8(s.phase));
        if (block.timestamp >= s.windowEnds) revert WindowEnded();
        if (s.orders.length >= MAX_ORDERS) revert OrderLimitReached();
        if (s.hasOrdered[msg.sender]) revert AlreadyOrdered();

        IERC7984Token asset = IERC7984Token(s.asset);
        IERC7984Token payment = IERC7984Token(s.paymentToken);
        if (!asset.isOperator(msg.sender, address(this)) || !payment.isOperator(msg.sender, address(this)))
            revert OperatorNotApproved();

        ebool side = FHE.fromExternal(extSide, inputProof);
        euint8 tick = FHE.fromExternal(extTick, inputProof);
        euint64 size = FHE.fromExternal(extSize, inputProof);

        // --- branchless input sanitization (VeilBid pattern) ---
        ebool validTick = FHE.lt(tick, FHE.asEuint8(s.numTicks));
        ebool validSize = FHE.and(FHE.gt(size, FHE.asEuint64(0)), FHE.le(size, FHE.asEuint64(MAX_SIZE_PER_ORDER)));
        ebool validInputs = FHE.and(validTick, validSize);
        euint8 safeTick = FHE.select(validInputs, tick, FHE.asEuint8(0));
        euint64 safeSize = FHE.select(validInputs, size, FHE.asEuint64(0));

        // --- encrypted price + deposits ---
        // price(tick) = minPrice + tick * priceStep  (encrypted; tick is sanitized)
        euint64 encTickPrice = FHE.add(FHE.asEuint64(s.minPrice), FHE.mul(FHE.asEuint64(safeTick), s.priceStep));
        // buy collateral : size * limitPrice  (cUSDC)
        // sell collateral: size * ACME_UNITS  (ACME token units)
        euint64 encCashDeposit = FHE.mul(safeSize, encTickPrice);
        euint64 encAssetDeposit = FHE.mul(safeSize, FHE.asEuint64(ACME_UNITS));
        euint64 encDeposit = FHE.select(side, encCashDeposit, encAssetDeposit);

        // --- pull collateral: both tokens, branchless-selected amounts ---
        // Silent-zero semantics: the non-deposit side transfers 0 (no-op);
        // insufficient balance transfers 0 (anti balance-probing).
        euint64 cashAmount = FHE.select(side, encCashDeposit, FHE.asEuint64(0));
        euint64 assetAmount = FHE.select(side, FHE.asEuint64(0), encAssetDeposit);
        FHE.allowTransient(cashAmount, s.paymentToken);
        FHE.allowTransient(assetAmount, s.asset);
        euint64 actualCash = payment.confidentialTransferFrom(msg.sender, address(this), cashAmount);
        euint64 actualAsset = asset.confidentialTransferFrom(msg.sender, address(this), assetAmount);

        ebool fundedBuy = FHE.and(FHE.eq(actualCash, encCashDeposit), FHE.gt(actualCash, FHE.asEuint64(0)));
        ebool fundedSell = FHE.and(FHE.eq(actualAsset, encAssetDeposit), FHE.gt(actualAsset, FHE.asEuint64(0)));
        ebool funded = FHE.select(side, fundedBuy, fundedSell);

        euint64 acceptedSize = FHE.select(funded, safeSize, FHE.asEuint64(0));
        euint64 acceptedDeposit = FHE.select(funded, encDeposit, FHE.asEuint64(0));

        // Each transfer is all-or-zero. Even 50 maximum deposits total only 1.25e18.
        s.assetEscrow = FHE.add(s.assetEscrow, actualAsset);
        s.cashEscrow = FHE.add(s.cashEscrow, actualCash);
        FHE.allowThis(s.assetEscrow);
        FHE.allowThis(s.cashEscrow);

        // --- masked-add into per-tick buckets (VeilBid pattern) ---
        for (uint8 t = 0; t < s.numTicks; t++) {
            ebool atTick = FHE.eq(safeTick, FHE.asEuint8(t));
            euint64 buyDelta = FHE.select(side, FHE.select(atTick, acceptedSize, FHE.asEuint64(0)), FHE.asEuint64(0));
            euint64 sellDelta = FHE.select(side, FHE.asEuint64(0), FHE.select(atTick, acceptedSize, FHE.asEuint64(0)));
            s.buyBuckets[t] = FHE.add(s.buyBuckets[t], buyDelta);
            s.sellBuckets[t] = FHE.add(s.sellBuckets[t], sellDelta);
            FHE.allowThis(s.buyBuckets[t]);
            FHE.allowThis(s.sellBuckets[t]);
        }

        // --- record order + ACL so the maker can decrypt their own order ---
        uint256 orderId = s.orders.length;
        s.orders.push(Order({
            maker: msg.sender, isBuy: side, tick: safeTick, size: acceptedSize,
            deposit: acceptedDeposit, claimed: false, cancelled: false
        }));
        s.hasOrdered[msg.sender] = true;

        FHE.allowThis(side);
        FHE.allowThis(safeTick); // stored in the order; claimOrder reads o.tick cross-tx
        FHE.allowThis(acceptedSize);
        FHE.allowThis(acceptedDeposit);
        FHE.allow(side, msg.sender);
        FHE.allow(safeTick, msg.sender);
        FHE.allow(size, msg.sender);
        FHE.allow(acceptedSize, msg.sender);
        FHE.allow(acceptedDeposit, msg.sender);

        emit OrderSubmitted(sessionId, orderId, msg.sender);
    }

    /// @notice Withdraw an open order without revealing its side, tick or size.
    function cancelOrder(uint256 sessionId, uint256 orderId) external nonReentrant {
        Session storage s = _sessions[sessionId];
        if (s.creator == address(0)) revert SessionNotFound(sessionId);
        if (s.phase != Phase.Open) revert InvalidPhase(uint8(s.phase));
        if (block.timestamp >= s.windowEnds) revert WindowEnded();
        if (orderId >= s.orders.length) revert OrderNotFound(orderId);

        Order storage o = s.orders[orderId];
        if (o.maker != msg.sender) revert NotOrderMaker();
        if (o.claimed) revert AlreadyClaimed();
        if (o.cancelled) revert AlreadyCancelled();
        if (cancelCount[sessionId][msg.sender] >= MAX_CANCELS_PER_MAKER) revert CancelLimitReached();
        cancelCount[sessionId][msg.sender]++;

        // Reverse only the accepted contribution, including silent-zero orders.
        euint64 zero = FHE.asEuint64(0);
        euint64 buySize = FHE.select(o.isBuy, o.size, zero);
        euint64 sellSize = FHE.select(o.isBuy, zero, o.size);
        for (uint8 t; t < s.numTicks; t++) {
            ebool atTick = FHE.eq(o.tick, FHE.asEuint8(t));
            s.buyBuckets[t] = FHE.sub(s.buyBuckets[t], FHE.select(atTick, buySize, zero));
            s.sellBuckets[t] = FHE.sub(s.sellBuckets[t], FHE.select(atTick, sellSize, zero));
            FHE.allowThis(s.buyBuckets[t]);
            FHE.allowThis(s.sellBuckets[t]);
        }

        euint64 cashRefund = FHE.select(o.isBuy, o.deposit, zero);
        euint64 assetRefund = FHE.select(o.isBuy, zero, o.deposit);
        o.size = zero;
        o.deposit = zero;
        FHE.allowThis(zero);
        FHE.allow(zero, o.maker);
        o.cancelled = true;
        s.resolvedCount++;
        s.hasOrdered[msg.sender] = false;

        _pay(s, o.maker, assetRefund, cashRefund);
        emit OrderCancelled(sessionId, orderId, o.maker);
    }

    // ---------------------------------------------------------- closeSession

    /// @notice Permissionless (Zaku/VeilBid precedent). After this call the
    ///         bucket handles are publicly decryptable via KMS — the clearing
    ///         INPUTS are revealed; nobody can decrypt individual orders.
    function closeSession(uint256 sessionId) external nonReentrant {
        Session storage s = _sessions[sessionId];
        if (s.creator == address(0)) revert SessionNotFound(sessionId);
        if (s.phase != Phase.Open) revert InvalidPhase(uint8(s.phase));
        if (block.timestamp < s.windowEnds) revert WindowNotEnded();

        s.phase = Phase.Closed;
        for (uint8 t = 0; t < s.numTicks; t++) {
            if (euint64.unwrap(s.buyBuckets[t]) != 0) FHE.makePubliclyDecryptable(s.buyBuckets[t]);
            if (euint64.unwrap(s.sellBuckets[t]) != 0) FHE.makePubliclyDecryptable(s.sellBuckets[t]);
        }
        emit SessionClosed(sessionId, s.orders.length);
    }

    // ------------------------------------------------------ finalizeClearing

    /// @notice Anyone may finalize. The KMS decryption proof over the bucket
    ///         handles is verified on-chain (FHE.checkSignatures), then the
    ///         clearing is recomputed in plaintext from the VERIFIED inputs.
    ///         A session without orders skips straight to the terminal phase.
    /// @param abiEncodedCleartexts  KMS cleartexts: one 32-byte word per bucket
    ///        handle, in _bucketHandles() order (buy/sell per tick, non-zero only).
    /// @param decryptionProof       KMS signature bundle from the relayer.
    function finalizeClearing(uint256 sessionId, bytes calldata abiEncodedCleartexts, bytes calldata decryptionProof)
        external
        nonReentrant
    {
        Session storage s = _sessions[sessionId];
        if (s.creator == address(0)) revert SessionNotFound(sessionId);
        if (s.phase != Phase.Closed) revert InvalidPhase(uint8(s.phase));
        if (s.orders.length == 0) {
            // An orderless book has nothing to clear. Move it to the same
            // terminal phase so a stale empty session cannot block the
            // creator's one-time residual sweep forever.
            s.phase = Phase.Settled;
            emit ClearingFinalized(sessionId, 0, 0, 0, 0, 0, 0, 0);
            return;
        }

        bytes32[] memory handles = _bucketHandles(s);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);

        // KMS cleartexts layout: one 32-byte ABI word per handle, in handle
        // order (no array header) — the same layout the relayer and the forge
        // test host (Plaintexts.abiEncoded) produce.
        bytes memory cleartexts = abiEncodedCleartexts;
        if (cleartexts.length != handles.length * 32) revert CorruptDecryption();

        uint64[] memory buys = new uint64[](s.numTicks);
        uint64[] memory sells = new uint64[](s.numTicks);
        uint256 vi = 0;
        for (uint8 t = 0; t < s.numTicks; t++) {
            if (euint64.unwrap(s.buyBuckets[t]) != 0) {
                uint256 w = _word(cleartexts, vi++);
                if (w > MAX_BUCKET) revert CorruptDecryption();
                buys[t] = uint64(w);
            }
            if (euint64.unwrap(s.sellBuckets[t]) != 0) {
                uint256 w = _word(cleartexts, vi++);
                if (w > MAX_BUCKET) revert CorruptDecryption();
                sells[t] = uint64(w);
            }
        }

        (uint8 tStar, uint64 bpsBuy, uint64 bpsSell, uint64 volume, uint64 B, uint64 S) =
            computeClearing(s.numTicks, s.minPrice, s.priceStep, buys, sells);
        uint64 price = s.minPrice + uint64(tStar) * s.priceStep;

        s.clearingTick = tStar;
        s.clearingPrice = price;
        s.fillBpsBuy = bpsBuy;
        s.fillBpsSell = bpsSell;
        s.clearedVolume = volume;
        s.buyDemand = B;
        s.sellDemand = S;
        s.phase = s.resolvedCount == s.orders.length ? Phase.Settled : Phase.Cleared;

        emit ClearingFinalized(sessionId, tStar, price, volume, bpsBuy, bpsSell, B, S);
    }

    // ----------------------------------------------------------- claimOrder

    /// @notice Maker-only. Branchless pro-rata fill at the uniform clearing
    ///         price; payouts via ERC-7984 confidential transfers.
    function claimOrder(uint256 sessionId, uint256 orderId) external nonReentrant {
        Session storage s = _sessions[sessionId];
        if (s.creator == address(0)) revert SessionNotFound(sessionId);
        if (s.phase != Phase.Cleared) revert InvalidPhase(uint8(s.phase));
        if (orderId >= s.orders.length) revert OrderNotFound(orderId);

        Order storage o = s.orders[orderId];
        if (o.maker != msg.sender) revert NotOrderMaker();
        if (o.claimed) revert AlreadyClaimed();
        if (o.cancelled) revert AlreadyCancelled();
        o.claimed = true; // checks-effects-interactions

        euint8 ct = FHE.asEuint8(s.clearingTick);
        ebool executable = FHE.select(o.isBuy, FHE.ge(o.tick, ct), FHE.le(o.tick, ct));

        euint64 size = FHE.select(executable, o.size, FHE.asEuint64(0));
        uint64 v = s.clearedVolume;
        // Select the debit before subtracting: the other side's units need not fit the deposit.
        euint64 debit = FHE.select(
            o.isBuy,
            _share(size, s.clearingPrice, v, s.buyDemand, true),
            _share(size, ACME_UNITS, v, s.sellDemand, true)
        );
        euint64 refund = FHE.sub(o.deposit, debit);
        euint64 assetOut = FHE.select(o.isBuy, _share(size, ACME_UNITS, v, s.buyDemand, false), refund);
        euint64 cashOut = FHE.select(o.isBuy, refund, _share(size, s.clearingPrice, v, s.sellDemand, false));

        FHE.allowThis(debit);
        FHE.allowThis(refund);
        FHE.allowThis(assetOut);
        FHE.allowThis(cashOut);
        FHE.allow(debit, msg.sender);
        FHE.allow(refund, msg.sender);
        FHE.allow(assetOut, msg.sender);
        FHE.allow(cashOut, msg.sender);

        s.resolvedCount++;
        if (s.resolvedCount == s.orders.length) s.phase = Phase.Settled;
        _pay(s, o.maker, assetOut, cashOut);
        emit OrderClaimed(sessionId, orderId);
    }

    // Only public inputs control branches. V <= demand, so size * whole <= 2.5e16
    // and the biased fractional numerator is below (10_000 + 1) * 500_000.
    function _share(euint64 size, uint64 unit, uint64 volume, uint64 demand, bool roundUp)
        private returns (euint64)
    {
        if (demand == 0 || volume == 0) return FHE.asEuint64(0);
        uint256 product = uint256(unit) * volume;
        euint64 base = FHE.mul(size, uint64(product / demand));
        uint64 rem = uint64(product % demand);
        if (rem == 0) return base;
        euint64 numerator = FHE.mul(size, rem);
        if (roundUp) numerator = FHE.add(numerator, demand - 1);
        return FHE.add(base, FHE.div(numerator, demand));
    }

    function _pay(Session storage s, address recipient, euint64 assetOut, euint64 cashOut) private {
        s.assetEscrow = FHE.sub(s.assetEscrow, assetOut);
        s.cashEscrow = FHE.sub(s.cashEscrow, cashOut);
        FHE.allowThis(s.assetEscrow);
        FHE.allowThis(s.cashEscrow);
        FHE.allowTransient(assetOut, s.asset);
        FHE.allowTransient(cashOut, s.paymentToken);
        IERC7984Token(s.asset).confidentialTransfer(recipient, assetOut);
        IERC7984Token(s.paymentToken).confidentialTransfer(recipient, cashOut);
    }

    // ---------------------------------------------------------- sweepResidual

    /// @notice Creator-only, after every order has been claimed or cancelled (phase Settled).
    ///         Transfers only this book's rounding residual, once, even when zero.
    function sweepResidual(uint256 sessionId) external nonReentrant {
        Session storage s = _sessions[sessionId];
        if (s.creator == address(0)) revert SessionNotFound(sessionId);
        if (s.creator != msg.sender) revert NotSessionCreator();
        if (s.phase != Phase.Settled) revert InvalidPhase(uint8(s.phase));
        if (s.swept) revert AlreadySwept();
        s.swept = true;
        // An orderless book never took a deposit, so its escrow handles were
        // never initialized; there is no residual to transfer.
        if (s.orders.length != 0) _pay(s, msg.sender, s.assetEscrow, s.cashEscrow);

        emit ResidualSwept(sessionId);
    }

    // ------------------------------------------------- clearing computation

    /// @notice Pure two-sided uniform-price clearing. Exposed publicly so the
    ///         frontend (or anyone) can recompute the clearing from decrypted
    ///         buckets and verify the contract's published result — no trust.
    /// @dev Ties in argmax V(t) resolve to the HIGHEST tick (VeilBid top-down
    ///      sweep precedent). Variant (a): the constrained side fills 100%,
    ///      the oversubscribed side fills pro-rata. Only display BPS are truncated here.
    ///      Clearing price = minPrice + tStar * priceStep (computed by caller).
    function computeClearing(
        uint8 numTicks,
        uint64 minPrice,
        uint64 priceStep,
        uint64[] memory buys,
        uint64[] memory sells
    )
        public
        pure
        returns (uint8 tStar, uint64 bpsBuy, uint64 bpsSell, uint64 volume, uint64 B, uint64 S)
    {
        uint256[] memory buyAbove = _suffixSum(buys); // Σ buys at tick >= t
        uint256[] memory sellBelow = _prefixSum(sells); // Σ sells at tick <= t
        (uint256 bestT, uint256 bestV) = _argmaxVolume(buyAbove, sellBelow);

        tStar = uint8(bestT);
        B = uint64(buyAbove[bestT]);
        S = uint64(sellBelow[bestT]);
        volume = uint64(bestV);
        bpsBuy = bestV == 0 ? 0 : (B > bestV ? uint64((bestV * BPS_DENOMINATOR) / B) : BPS_DENOMINATOR);
        bpsSell = bestV == 0 ? 0 : (S > bestV ? uint64((bestV * BPS_DENOMINATOR) / S) : BPS_DENOMINATOR);
    }

    function _word(bytes memory b, uint256 i) private pure returns (uint256 w) {
        assembly ("memory-safe") {
            w := mload(add(add(b, 32), mul(i, 32)))
        }
    }

    function _suffixSum(uint64[] memory a) private pure returns (uint256[] memory out) {
        out = new uint256[](a.length);
        uint256 acc = 0;
        for (uint256 t = a.length; t > 0; t--) {
            acc += a[t - 1];
            out[t - 1] = acc;
        }
    }

    function _prefixSum(uint64[] memory a) private pure returns (uint256[] memory out) {
        out = new uint256[](a.length);
        uint256 acc = 0;
        for (uint256 t = 0; t < a.length; t++) {
            acc += a[t];
            out[t] = acc;
        }
    }

    function _argmaxVolume(uint256[] memory buyAbove, uint256[] memory sellBelow)
        private
        pure
        returns (uint256 bestT, uint256 bestV)
    {
        uint256 n = sellBelow.length;
        for (uint256 t = 0; t < n; t++) {
            uint256 v = buyAbove[t] < sellBelow[t] ? buyAbove[t] : sellBelow[t];
            if (v > bestV) {
                bestV = v;
                bestT = t;
            } else if (v == bestV && v != 0) {
                bestT = t; // tie -> highest tick wins (VeilBid precedent)
            }
            // v == 0 never updates: a zero-volume auction clears at tick 0
        }
    }

    // -------------------------------------------------------------- views

    /// @notice Bucket handles in finalize order: per tick, buy (if non-zero)
    ///         then sell (if non-zero). Deterministic — clients rebuild the
    ///         same list from storage to request the right KMS decryption.
    function bucketHandles(uint256 sessionId) external view returns (bytes32[] memory) {
        Session storage s = _sessions[sessionId];
        if (s.creator == address(0)) revert SessionNotFound(sessionId);
        return _bucketHandles(s);
    }

    function _bucketHandles(Session storage s) private view returns (bytes32[] memory) {
        bytes32[] memory tmp = new bytes32[](2 * uint256(s.numTicks));
        uint256 n = 0;
        for (uint8 t = 0; t < s.numTicks; t++) {
            if (euint64.unwrap(s.buyBuckets[t]) != 0) tmp[n++] = euint64.unwrap(s.buyBuckets[t]);
            if (euint64.unwrap(s.sellBuckets[t]) != 0) tmp[n++] = euint64.unwrap(s.sellBuckets[t]);
        }
        bytes32[] memory out = new bytes32[](n);
        for (uint256 i = 0; i < n; i++) out[i] = tmp[i];
        return out;
    }

    function getDemand(uint256 sessionId) external view returns (uint64 buyDemand, uint64 sellDemand) {
        Session storage s = _sessions[sessionId];
        if (s.creator == address(0)) revert SessionNotFound(sessionId);
        return (s.buyDemand, s.sellDemand);
    }

    function getSessionInfo(uint256 sessionId)
        external
        view
        returns (
            uint8 phase,
            address creator,
            address asset,
            address paymentToken,
            uint8 numTicks,
            uint64 minPrice,
            uint64 priceStep,
            uint40 windowEnds,
            uint8 clearingTick,
            uint64 clearingPrice,
            uint64 fillBpsBuy,
            uint64 fillBpsSell,
            uint64 clearedVolume,
            uint256 orderCount
        )
    {
        Session storage s = _sessions[sessionId];
        if (s.creator == address(0)) revert SessionNotFound(sessionId);
        return (
            uint8(s.phase),
            s.creator,
            s.asset,
            s.paymentToken,
            s.numTicks,
            s.minPrice,
            s.priceStep,
            s.windowEnds,
            s.clearingTick,
            s.clearingPrice,
            s.fillBpsBuy,
            s.fillBpsSell,
            s.clearedVolume,
            s.orders.length
        );
    }

    function getOrder(uint256 sessionId, uint256 orderId)
        external
        view
        returns (address maker, euint8 tick, euint64 size, euint64 deposit, bool claimed, bool cancelled)
    {
        Session storage s = _sessions[sessionId];
        if (s.creator == address(0)) revert SessionNotFound(sessionId);
        if (orderId >= s.orders.length) revert OrderNotFound(orderId);
        Order storage o = s.orders[orderId];
        return (o.maker, o.tick, o.size, o.deposit, o.claimed, o.cancelled);
    }

    function getBuckets(uint256 sessionId) external view returns (euint64[] memory buy, euint64[] memory sell) {
        Session storage s = _sessions[sessionId];
        if (s.creator == address(0)) revert SessionNotFound(sessionId);
        buy = new euint64[](s.numTicks);
        sell = new euint64[](s.numTicks);
        for (uint8 t = 0; t < s.numTicks; t++) {
            buy[t] = s.buyBuckets[t];
            sell[t] = s.sellBuckets[t];
        }
    }
}
