// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {EncryptedInput} from "@fhevm/forge/LibEncryptedInput.sol";
import {LibPlaintexts, Plaintexts} from "@fhevm/forge/LibPlaintexts.sol";
import {BlindCrossSession} from "../src/BlindCrossSession.sol";
import {ConfidentialAssetToken} from "../src/ConfidentialAssetToken.sol";
import {euint64} from "encrypted-types/EncryptedTypes.sol";

/// @notice Phase-2 tests for BlindCrossSession: lifecycle, encrypted order
///         binding, uniform-price clearing, deterministic pro-rata fills,
///         ERC-7984 settlement, and the mandatory denied-decrypt safety net.
///         Two ConfidentialAssetToken instances play the roles of ACME
///         (asset) and cUSDC (payment); minting is plaintext (owner-only).
contract BlindCrossSessionTest is TestFhevm {
    BlindCrossSession internal session;
    ConfidentialAssetToken internal acme; // asset: sell collateral + settlement asset
    ConfidentialAssetToken internal usdc; // payment: buy collateral + settlement cash
    address internal sessionAddr;
    address internal acmeAddr;
    address internal usdcAddr;

    uint64 internal constant MIN_PRICE = 1_000_000; // 1.00 per lot (6 decimals)
    uint64 internal constant STEP = 100_000; // 0.10 per tick
    uint8 internal constant TICKS = 8;
    uint64 internal constant UNITS = 1_000_000; // 1 lot = 1e6 token units

    Account internal alice;
    Account internal bob;
    Account internal carol;
    Account internal dave;
    Account internal eve;
    Account internal mallory;
    Account internal creator;

    function setUp() public override {
        super.setUp();
        acme = new ConfidentialAssetToken();
        usdc = new ConfidentialAssetToken();
        session = new BlindCrossSession();
        sessionAddr = address(session);
        acmeAddr = address(acme);
        usdcAddr = address(usdc);

        alice = makeAccount("alice");
        bob = makeAccount("bob");
        carol = makeAccount("carol");
        dave = makeAccount("dave");
        eve = makeAccount("eve");
        mallory = makeAccount("mallory");
        creator = makeAccount("creator");
    }

    // ------------------------------------------------------------- helpers

    function _open() internal returns (uint256 sid) {
        vm.prank(creator.addr);
        sid = session.openSession(acmeAddr, usdcAddr, TICKS, MIN_PRICE, STEP, 60);
    }

    function _approve(address u) internal {
        vm.startPrank(u);
        acme.setOperator(sessionAddr, type(uint48).max);
        usdc.setOperator(sessionAddr, type(uint48).max);
        vm.stopPrank();
    }

    function _fundBuyer(address u, uint64 cash) internal {
        usdc.mint(u, cash); // test contract owns the tokens
        _approve(u);
    }

    function _fundSeller(address u, uint64 lots) internal {
        acme.mint(u, uint64(uint256(lots) * UNITS));
        _approve(u);
    }

    function _order(uint256 sid, address u, bool isBuy, uint8 tick, uint64 lots) internal {
        EncryptedInput memory input = encryptValues(tvBool(isBuy), tvUint8(tick), tvUint64(lots), sessionAddr, u);
        vm.prank(u);
        session.submitOrder(
            sid, input.externalEboolAt(0), input.externalEuint8At(1), input.externalEuint64At(2), input.inputProof()
        );
    }

    // External boundaries so vm.expectRevert watches the helper call itself:
    // with an INTERNAL helper the encrypt precompile call becomes the watched
    // "next call" and swallows the expectation.
    function _attemptOrder(uint256 sid, address u, bool isBuy, uint8 tick, uint64 lots) external {
        EncryptedInput memory input = encryptValues(tvBool(isBuy), tvUint8(tick), tvUint64(lots), sessionAddr, u);
        vm.prank(u);
        session.submitOrder(
            sid, input.externalEboolAt(0), input.externalEuint8At(1), input.externalEuint64At(2), input.inputProof()
        );
    }

    function _attemptDecryptOrderSize(uint256 sid, uint256 orderId, uint256 key) external returns (uint64) {
        return decrypt(_orderSize(sid, orderId), sessionAddr, key);
    }

    function _attemptDecryptBucket(uint256 sid, uint8 tick, uint256 key) external returns (uint64) {
        (euint64[] memory buy, ) = session.getBuckets(sid);
        return decrypt(buy[tick], sessionAddr, key);
    }

    function _attemptDecryptBalance(address token, address u, uint256 key) external returns (uint64) {
        return decrypt(ConfidentialAssetToken(token).confidentialBalanceOf(u), token, key);
    }

    function _close(uint256 sid) internal {
        vm.warp(block.timestamp + 3601);
        session.closeSession(sid);
    }

    function _finalize(uint256 sid) internal {
        bytes32[] memory handles = session.bucketHandles(sid);
        (Plaintexts memory pt, bytes memory proof) = decryptPublicWithSignatures(handles);
        session.finalizeClearing(sid, LibPlaintexts.abiEncoded(pt), proof);
    }

    /// @dev clearing fields of getSessionInfo: positions 9-13.
    function _clearing(uint256 sid)
        internal
        view
        returns (uint8 t, uint64 price, uint64 bpsB, uint64 bpsS, uint64 vol)
    {
        (, , , , , , , , t, price, bpsB, bpsS, vol, ) = session.getSessionInfo(sid);
    }

    function _phase(uint256 sid) internal view returns (uint8) {
        (uint8 phase, , , , , , , , , , , , , ) = session.getSessionInfo(sid);
        return phase;
    }

    function _bal(address token, address u, uint256 key) internal returns (uint64) {
        return decrypt(ConfidentialAssetToken(token).confidentialBalanceOf(u), token, key);
    }

    function _orderSize(uint256 sid, uint256 orderId) internal view returns (euint64) {
        (, , euint64 size, , ) = session.getOrder(sid, orderId);
        return size;
    }

    // External wrappers so denied decryptions surface as catchable reverts
    // (same pattern as the phase-1 spike ACL tests).
    function _tryDecryptPublicBucket(uint256 sid, uint8 tick) public returns (uint64) {
        (euint64[] memory buy, ) = session.getBuckets(sid);
        return decryptPublic(buy[tick]);
    }

    function _tryDecryptOrderSizePublic(uint256 sid, uint256 orderId) public returns (uint64) {
        return decryptPublic(_orderSize(sid, orderId));
    }

    function _tryDecryptBalancePublic(address token, address u) public returns (uint64) {
        return decryptPublic(ConfidentialAssetToken(token).confidentialBalanceOf(u));
    }

    // ---------------------------------------------------- openSession params

    function test_openSession_storesPublicParams() public {
        uint256 sid = _open();
        (uint8 phase, address c, address a, address p, uint8 nt, uint64 mp, uint64 ps, uint40 we, , , , , , uint256 oc)
        = session.getSessionInfo(sid);
        assertEq(uint8(phase), 0); // Open
        assertEq(c, creator.addr);
        assertEq(a, acmeAddr);
        assertEq(p, usdcAddr);
        assertEq(nt, TICKS);
        assertEq(mp, MIN_PRICE);
        assertEq(ps, STEP);
        assertEq(we, uint40(block.timestamp + 3600));
        assertEq(oc, 0);
        assertEq(sid, 1);
    }

    function test_openSession_rejectsInvalidParams() public {
        vm.expectRevert(BlindCrossSession.InvalidParams.selector);
        vm.prank(creator.addr);
        session.openSession(address(0), usdcAddr, TICKS, MIN_PRICE, STEP, 60);

        vm.expectRevert(BlindCrossSession.InvalidParams.selector);
        vm.prank(creator.addr);
        session.openSession(acmeAddr, acmeAddr, TICKS, MIN_PRICE, STEP, 60);

        vm.expectRevert(BlindCrossSession.InvalidParams.selector);
        vm.prank(creator.addr);
        session.openSession(acmeAddr, usdcAddr, 0, MIN_PRICE, STEP, 60);

        vm.expectRevert(BlindCrossSession.InvalidParams.selector);
        vm.prank(creator.addr);
        session.openSession(acmeAddr, usdcAddr, 17, MIN_PRICE, STEP, 60); // > MAX_TICKS (16)

        vm.expectRevert(BlindCrossSession.InvalidParams.selector);
        vm.prank(creator.addr);
        session.openSession(acmeAddr, usdcAddr, TICKS, 0, STEP, 60);

        vm.expectRevert(BlindCrossSession.InvalidParams.selector);
        vm.prank(creator.addr);
        session.openSession(acmeAddr, usdcAddr, TICKS, MIN_PRICE, 0, 60);
    }

    // ---------------------------------------------------------- submitOrder

    function test_submitOrder_beforeOpen_reverts() public {
        EncryptedInput memory input = encryptValues(tvBool(true), tvUint8(3), tvUint64(10), sessionAddr, alice.addr);
        vm.expectRevert(abi.encodeWithSelector(BlindCrossSession.SessionNotFound.selector, uint256(999)));
        vm.prank(alice.addr);
        session.submitOrder(
            999, input.externalEboolAt(0), input.externalEuint8At(1), input.externalEuint64At(2), input.inputProof()
        );
    }

    function test_submitOrder_buyLandsInBuyBucket() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _order(sid, alice.addr, true, 6, 10);
        _close(sid);
        (euint64[] memory buy, euint64[] memory sell) = session.getBuckets(sid);
        assertEq(decryptPublic(buy[6]), 10);
        assertEq(_phase(sid), 1); // Closed
    }

    function test_submitOrder_sellLandsInSellBucket() public {
        uint256 sid = _open();
        _fundSeller(dave.addr, 10);
        _order(sid, dave.addr, false, 2, 10);
        _close(sid);
        (, euint64[] memory sell) = session.getBuckets(sid);
        assertEq(decryptPublic(sell[2]), 10);
    }

    function test_submitOrder_invalidInputs_silentZero() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _fundBuyer(bob.addr, 20_000_000);
        _order(sid, alice.addr, true, 8, 10); // tick out of range
        _order(sid, bob.addr, true, 3, 0); // zero size
        assertEq(decrypt(_orderSize(sid, 0), sessionAddr, alice.key), 0);
        assertEq(decrypt(_orderSize(sid, 1), sessionAddr, bob.key), 0);
    }

    function test_submitOrder_oversize_silentZero() public {
        uint256 sid = _open();
        _fundBuyer(carol.addr, 20_000_000);
        _order(sid, carol.addr, true, 2, 10_001); // > MAX_SIZE_PER_ORDER
        assertEq(decrypt(_orderSize(sid, 0), sessionAddr, carol.key), 0);
    }

    function test_submitOrder_unfunded_silentZeroNoRevert() public {
        uint256 sid = _open();
        _approve(alice.addr); // operator approved, but no balance
        _order(sid, alice.addr, true, 6, 10); // must NOT revert
        assertEq(decrypt(_orderSize(sid, 0), sessionAddr, alice.key), 0);
    }

    function test_submitOrder_requiresOperatorApproval() public {
        uint256 sid = _open();
        acme.mint(dave.addr, 10_000_000); // funded asset but NO operator approval
        vm.expectRevert(BlindCrossSession.OperatorNotApproved.selector);
        this._attemptOrder(sid, dave.addr, false, 2, 10);
    }

    function test_submitOrder_duplicate_reverts() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 40_000_000);
        _order(sid, alice.addr, true, 6, 10);
        vm.expectRevert(BlindCrossSession.AlreadyOrdered.selector);
        this._attemptOrder(sid, alice.addr, true, 5, 10);
    }

    function test_submitOrder_afterWindowEnd_reverts() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);
        vm.warp(block.timestamp + 3601);
        vm.expectRevert(BlindCrossSession.WindowEnded.selector);
        this._attemptOrder(sid, alice.addr, true, 6, 10);
    }

    function test_submitOrder_maxOrdersEnforced() public {
        uint256 sid = _open();
        for (uint256 i = 0; i < 50; i++) {
            address u = makeAccount(string(abi.encodePacked("u", vm.toString(i)))).addr;
            _approve(u); // unfunded is fine: orders still count
            _order(sid, u, true, uint8(i % 8), 1);
        }
        address u51 = makeAccount("u51").addr;
        _approve(u51);
        vm.expectRevert(BlindCrossSession.OrderLimitReached.selector);
        this._attemptOrder(sid, u51, true, 0, 1);
    }

    // ------------------------------------------------- close & finalize

    function test_closeSession_beforeWindowEnd_reverts() public {
        uint256 sid = _open();
        vm.expectRevert(BlindCrossSession.WindowNotEnded.selector);
        session.closeSession(sid);
    }

    function test_deniedDecrypt_bucketBeforeClose_reverts() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _order(sid, alice.addr, true, 6, 10);
        // Outsider cannot decrypt the aggregate book before close
        // (the user-decrypt path is ACL-enforced by the host)
        vm.expectRevert();
        this._attemptDecryptBucket(sid, 6, eve.key);
    }

    function test_finalize_fullFillScenario() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _fundBuyer(bob.addr, 20_000_000);
        _fundSeller(dave.addr, 10);
        _fundSeller(eve.addr, 10);
        _order(sid, alice.addr, true, 6, 10); // deposit 1.6e7
        _order(sid, bob.addr, true, 5, 10); // deposit 1.5e7
        _order(sid, dave.addr, false, 2, 10); // deposit 1e7 ACME
        _order(sid, eve.addr, false, 3, 10);
        _close(sid);
        _finalize(sid);

        (uint8 t, uint64 price, uint64 bpsB, uint64 bpsS, uint64 vol) = _clearing(sid);
        assertEq(t, 5);
        assertEq(price, 1_500_000);
        assertEq(bpsB, 10_000);
        assertEq(bpsS, 10_000);
        assertEq(vol, 20);

        vm.prank(alice.addr);
        session.claimOrder(sid, 0);
        vm.prank(bob.addr);
        session.claimOrder(sid, 1);
        vm.prank(dave.addr);
        session.claimOrder(sid, 2);
        vm.prank(eve.addr);
        session.claimOrder(sid, 3);

        assertEq(_bal(acmeAddr, alice.addr, alice.key), 10_000_000);
        assertEq(_bal(usdcAddr, alice.addr, alice.key), 5_000_000); // 2e7 - 1.5e7 cost
        assertEq(_bal(acmeAddr, bob.addr, bob.key), 10_000_000);
        assertEq(_bal(usdcAddr, bob.addr, bob.key), 5_000_000);
        assertEq(_bal(usdcAddr, dave.addr, dave.key), 15_000_000);
        assertEq(_bal(acmeAddr, dave.addr, dave.key), 0);
        assertEq(_bal(usdcAddr, eve.addr, eve.key), 15_000_000);
        assertEq(_phase(sid), 3); // Settled
    }

    function test_finalize_oversubscribedBuys_proRata() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 30_000_000);
        _fundBuyer(bob.addr, 30_000_000);
        _fundSeller(dave.addr, 10);
        _fundSeller(eve.addr, 10);
        _order(sid, alice.addr, true, 4, 20);
        _order(sid, bob.addr, true, 4, 20);
        _order(sid, dave.addr, false, 2, 10);
        _order(sid, eve.addr, false, 3, 10);
        _close(sid);
        _finalize(sid);

        (uint8 t, uint64 price, uint64 bpsB, uint64 bpsS, uint64 vol) = _clearing(sid);
        assertEq(t, 4);
        assertEq(price, 1_400_000);
        assertEq(bpsB, 5_000); // buy side rations 50%
        assertEq(bpsS, 10_000);
        assertEq(vol, 20);

        vm.prank(alice.addr);
        session.claimOrder(sid, 0);
        vm.prank(bob.addr);
        session.claimOrder(sid, 1);
        vm.prank(dave.addr);
        session.claimOrder(sid, 2);
        vm.prank(eve.addr);
        session.claimOrder(sid, 3);

        assertEq(_bal(acmeAddr, alice.addr, alice.key), 10_000_000); // fill 10 of 20
        assertEq(_bal(usdcAddr, alice.addr, alice.key), 16_000_000); // 3e7 - 1.4e7
        assertEq(_bal(acmeAddr, bob.addr, bob.key), 10_000_000);
        assertEq(_bal(usdcAddr, bob.addr, bob.key), 16_000_000);
        assertEq(_bal(usdcAddr, dave.addr, dave.key), 14_000_000);
        assertEq(_bal(usdcAddr, eve.addr, eve.key), 14_000_000);
    }

    function test_finalize_oversubscribedSells_proRata() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _fundBuyer(bob.addr, 20_000_000);
        _fundSeller(dave.addr, 20);
        _fundSeller(eve.addr, 20);
        _order(sid, alice.addr, true, 5, 10);
        _order(sid, bob.addr, true, 5, 10);
        _order(sid, dave.addr, false, 2, 20);
        _order(sid, eve.addr, false, 3, 20);
        _close(sid);
        _finalize(sid);

        (uint8 t, uint64 price, uint64 bpsB, uint64 bpsS, uint64 vol) = _clearing(sid);
        assertEq(t, 5);
        assertEq(price, 1_500_000);
        assertEq(bpsB, 10_000);
        assertEq(bpsS, 5_000); // sell side rations 50%
        assertEq(vol, 20);

        vm.prank(alice.addr);
        session.claimOrder(sid, 0);
        vm.prank(bob.addr);
        session.claimOrder(sid, 1);
        vm.prank(dave.addr);
        session.claimOrder(sid, 2);
        vm.prank(eve.addr);
        session.claimOrder(sid, 3);

        assertEq(_bal(acmeAddr, alice.addr, alice.key), 10_000_000);
        assertEq(_bal(usdcAddr, alice.addr, alice.key), 5_000_000);
        assertEq(_bal(acmeAddr, dave.addr, dave.key), 10_000_000); // 10 unsold lots back
        assertEq(_bal(usdcAddr, dave.addr, dave.key), 15_000_000);
        assertEq(_bal(acmeAddr, eve.addr, eve.key), 10_000_000);
        assertEq(_bal(usdcAddr, eve.addr, eve.key), 15_000_000);
    }

    function test_finalize_noOverlap_fullRefunds() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _fundBuyer(bob.addr, 20_000_000);
        _fundSeller(dave.addr, 10);
        _fundSeller(eve.addr, 10);
        // No overlap: buys at low ticks, sells at high ticks → V(t)=0 everywhere
        _order(sid, alice.addr, true, 0, 10);
        _order(sid, bob.addr, true, 1, 10);
        _order(sid, dave.addr, false, 6, 10);
        _order(sid, eve.addr, false, 7, 10);
        _close(sid);
        _finalize(sid);

        (uint8 t, uint64 price, uint64 bpsB, uint64 bpsS, uint64 vol) = _clearing(sid);
        assertEq(t, 0); // zero-volume auction clears at tick 0
        assertEq(price, MIN_PRICE);
        assertEq(bpsB, 0);
        assertEq(bpsS, 0);
        assertEq(vol, 0);

        vm.prank(alice.addr);
        session.claimOrder(sid, 0);
        vm.prank(bob.addr);
        session.claimOrder(sid, 1);
        vm.prank(dave.addr);
        session.claimOrder(sid, 2);
        vm.prank(eve.addr);
        session.claimOrder(sid, 3);

        assertEq(_bal(usdcAddr, alice.addr, alice.key), 20_000_000); // full refund
        assertEq(_bal(acmeAddr, alice.addr, alice.key), 0);
        assertEq(_bal(acmeAddr, dave.addr, dave.key), 10_000_000); // collateral back
        assertEq(_bal(usdcAddr, dave.addr, dave.key), 0);
        assertEq(_phase(sid), 3);
    }

    function test_finalize_emptySession_reverts() public {
        uint256 sid = _open();
        _close(sid);
        vm.expectRevert(BlindCrossSession.SessionEmpty.selector);
        session.finalizeClearing(sid, new bytes(0), new bytes(0));
    }

    function test_finalize_garbageInputs_revert() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _fundSeller(dave.addr, 10);
        _order(sid, alice.addr, true, 6, 10);
        _order(sid, dave.addr, false, 2, 10);
        _close(sid);

        bytes32[] memory handles = session.bucketHandles(sid);
        (Plaintexts memory pt, bytes memory proof) = decryptPublicWithSignatures(handles);

        // valid cleartexts, forged proof -> signature check fails
        vm.expectRevert();
        session.finalizeClearing(sid, LibPlaintexts.abiEncoded(pt), hex"deadbeef");

        // valid proof, tampered cleartexts -> signature no longer matches
        vm.expectRevert();
        session.finalizeClearing(sid, hex"0102", proof);
    }

    // ------------------------------------------------------------ claimOrder

    function test_claim_beforeFinalize_reverts() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _order(sid, alice.addr, true, 6, 10);
        vm.expectRevert(abi.encodeWithSelector(BlindCrossSession.InvalidPhase.selector, uint8(0)));
        vm.prank(alice.addr);
        session.claimOrder(sid, 0);
        _close(sid);
        vm.expectRevert(abi.encodeWithSelector(BlindCrossSession.InvalidPhase.selector, uint8(1)));
        vm.prank(alice.addr);
        session.claimOrder(sid, 0);
    }

    function test_claim_wrongMaker_reverts() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _order(sid, alice.addr, true, 6, 10);
        _close(sid);
        _finalize(sid);
        vm.expectRevert(BlindCrossSession.NotOrderMaker.selector);
        vm.prank(mallory.addr);
        session.claimOrder(sid, 0);
    }

    function test_claim_twice_reverts() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _fundBuyer(bob.addr, 20_000_000);
        _order(sid, alice.addr, true, 6, 10);
        _order(sid, bob.addr, true, 7, 10); // 2nd order: session stays Cleared after one claim
        _close(sid);
        _finalize(sid);
        vm.prank(alice.addr);
        session.claimOrder(sid, 0);
        vm.expectRevert(BlindCrossSession.AlreadyClaimed.selector);
        vm.prank(alice.addr);
        session.claimOrder(sid, 0);
    }

    // ------------------------------------------------------- privacy (ACL)

    function test_deniedDecrypt_orderStaysPrivate() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _order(sid, alice.addr, true, 6, 10);
        _close(sid);
        _finalize(sid);

        // Order handles are never made publicly decryptable; the host enforces
        // denial through the user-decrypt path (third-party key).
        vm.expectRevert();
        this._attemptDecryptOrderSize(sid, 0, mallory.key);

        // maker can read their own order
        assertEq(decrypt(_orderSize(sid, 0), sessionAddr, alice.key), 10);
    }

    // --------------------------------------------- DIRECTIVE #1: sweep guard

    function test_sweepResidual_blockedWhileOtherSessionLive() public {
        uint256 sidA = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _fundSeller(dave.addr, 7);
        _order(sidA, alice.addr, true, 5, 7);
        _order(sidA, dave.addr, false, 2, 7);
        _close(sidA);
        _finalize(sidA);
        vm.prank(alice.addr);
        session.claimOrder(sidA, 0);
        vm.prank(dave.addr);
        session.claimOrder(sidA, 1);

        uint256 sidB = _open(); // B still Open — A's sweep must not touch pooled balances

        vm.prank(creator.addr);
        vm.expectRevert(abi.encodeWithSelector(BlindCrossSession.SessionNotSettled.selector, sidB));
        session.sweepResidual(sidA);
    }

    function test_sweepResidual_allSessionsSettled_ok() public {
        // Session A: fully settled
        uint256 sidA = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _fundSeller(dave.addr, 7);
        _order(sidA, alice.addr, true, 5, 7);
        _order(sidA, dave.addr, false, 2, 7);
        _close(sidA);
        _finalize(sidA);
        vm.prank(alice.addr);
        session.claimOrder(sidA, 0);
        vm.prank(dave.addr);
        session.claimOrder(sidA, 1);

        // Session B: fully settled too
        _fundBuyer(bob.addr, 20_000_000);
        _fundSeller(eve.addr, 5);
        uint256 sidB = _open();
        _order(sidB, bob.addr, true, 4, 5);
        _order(sidB, eve.addr, false, 3, 5);
        _close(sidB);
        _finalize(sidB);
        vm.prank(bob.addr);
        session.claimOrder(sidB, 0);
        vm.prank(eve.addr);
        session.claimOrder(sidB, 1);

        // All settled → sweep succeeds
        vm.prank(creator.addr);
        session.sweepResidual(sidA);
    }

    function test_deniedDecrypt_balance_thirdParty() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);

        // Third-party key denied; holder allowed (ACL fix on mint/_transfer).
        // NOTE: the local host does not enforce makePubliclyDecryptable on the
        // public-decrypt path, so denial is asserted via the user-decrypt path.
        vm.expectRevert();
        this._attemptDecryptBalance(usdcAddr, alice.addr, mallory.key);
        assertEq(_bal(usdcAddr, alice.addr, alice.key), 20_000_000);
        assertEq(sid > 0, true);
    }

    // ------------------------------------------------- dust buffer + sweep

    function test_dustBuffer_absorbsAndSweepReclaims() public {
        uint256 sid = _open();
        acme.mint(sessionAddr, 5_000_000); // creator dust buffer: 5 lots
        _fundBuyer(alice.addr, 10_500_000);
        _fundBuyer(bob.addr, 4_500_000);
        _fundSeller(dave.addr, 7);
        _fundSeller(eve.addr, 5);
        _order(sid, alice.addr, true, 5, 7);
        _order(sid, bob.addr, true, 5, 3);
        _order(sid, dave.addr, false, 2, 7);
        _order(sid, eve.addr, false, 3, 5);
        _close(sid);
        _finalize(sid);

        // B=10, S=12, V=10 at t*=5: bpsBuy=10000, bpsSell=8333
        // dave fill=floor(7*8333/1e4)=5, eve fill=4 -> F_s=9, dust=1 lot
        (uint8 t, uint64 price, uint64 bpsB, uint64 bpsS, uint64 vol) = _clearing(sid);
        assertEq(t, 5);
        assertEq(price, 1_500_000);
        assertEq(bpsB, 10_000);
        assertEq(bpsS, 8_333);
        assertEq(vol, 10);

        vm.prank(alice.addr);
        session.claimOrder(sid, 0);
        vm.prank(bob.addr);
        session.claimOrder(sid, 1);
        vm.prank(dave.addr);
        session.claimOrder(sid, 2);
        vm.prank(eve.addr);
        session.claimOrder(sid, 3);

        assertEq(_bal(acmeAddr, dave.addr, dave.key), 2_000_000); // 2 unsold lots
        assertEq(_bal(usdcAddr, dave.addr, dave.key), 7_500_000); // 5 * 1.5e6
        assertEq(_bal(acmeAddr, eve.addr, eve.key), 1_000_000); // 1 unsold lot
        assertEq(_bal(usdcAddr, eve.addr, eve.key), 6_000_000); // 4 * 1.5e6
        assertEq(_bal(acmeAddr, alice.addr, alice.key), 7_000_000);
        assertEq(_bal(usdcAddr, alice.addr, alice.key), 0); // deposit exactly consumed

        // sweep guards
        vm.expectRevert(BlindCrossSession.NotSessionCreator.selector);
        vm.prank(mallory.addr);
        session.sweepResidual(sid);

        // Creator never transacted → balance handles are uninitialized (0x0);
        // zero-mints initialize them so the before/after delta is decryptable.
        acme.mint(creator.addr, 0);
        usdc.mint(creator.addr, 0);

        // residual ACME = buffer - dust = 4 lots; residual cash = dust * price
        uint64 acmeBefore = _bal(acmeAddr, creator.addr, creator.key);
        uint64 cashBefore = _bal(usdcAddr, creator.addr, creator.key);
        vm.prank(creator.addr);
        session.sweepResidual(sid);
        assertEq(_bal(acmeAddr, creator.addr, creator.key), acmeBefore + 4_000_000);
        assertEq(_bal(usdcAddr, creator.addr, creator.key), cashBefore + 1_500_000);
    }

    // ------------------------------------------- computeClearing unit tests

    function test_computeClearing_tieGoesToHighestTick() public {
        uint64[] memory buys = new uint64[](8);
        buys[2] = 10;
        uint64[] memory sells = new uint64[](8);
        sells[0] = 5;
        sells[1] = 5;
        (uint8 t, uint64 bpsB, uint64 bpsS, uint64 vol, uint64 B, uint64 S) =
            session.computeClearing(8, MIN_PRICE, STEP, buys, sells);
        assertEq(t, 2); // V=10 at t=1 and t=2 -> highest wins
        assertEq(bpsB, 10_000);
        assertEq(bpsS, 10_000);
        assertEq(vol, 10);
        assertEq(B, 10);
        assertEq(S, 10);
    }

    function test_computeClearing_noOverlap_clearsAtZero() public {
        uint64[] memory buys = new uint64[](8);
        buys[0] = 5;
        uint64[] memory sells = new uint64[](8);
        sells[7] = 5;
        (uint8 t, uint64 bpsB, uint64 bpsS, uint64 vol, uint64 B, uint64 S) =
            session.computeClearing(8, MIN_PRICE, STEP, buys, sells);
        assertEq(t, 0);
        assertEq(bpsB, 0);
        assertEq(bpsS, 0);
        assertEq(vol, 0);
        assertEq(B, 5);
        assertEq(S, 0); // sellBelow[0] excludes sells at tick 7
    }

    function test_computeClearing_asymmetricProRata() public {
        uint64[] memory buys = new uint64[](8);
        buys[2] = 7; // only buy: tick 2 (overlaps the sell at tick 2)
        uint64[] memory sells = new uint64[](8);
        sells[2] = 3;
        (uint8 t, uint64 bpsB, uint64 bpsS, uint64 vol, uint64 B, uint64 S) =
            session.computeClearing(8, MIN_PRICE, STEP, buys, sells);
        assertEq(t, 2);
        assertEq(vol, 3);
        assertEq(bpsB, 4_285); // floor(3 * 10000 / 7)
        assertEq(bpsS, 10_000);
        assertEq(B, 7);
        assertEq(S, 3);
    }
}