// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Vm} from "forge-std/Vm.sol";
import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {EncryptedInput} from "@fhevm/forge/LibEncryptedInput.sol";
import {LibPlaintexts, Plaintexts} from "@fhevm/forge/LibPlaintexts.sol";
import {BlindCrossSession} from "../src/BlindCrossSession.sol";
import {ConfidentialAssetToken} from "../src/ConfidentialAssetToken.sol";
import {euint8, euint64, externalEbool, externalEuint8, externalEuint64} from "encrypted-types/EncryptedTypes.sol";

contract ReentrantPaymentToken {
    uint256 public sessionId;

    function arm(uint256 sid) external {
        sessionId = sid;
    }

    function isOperator(address, address) external pure returns (bool) {
        return true;
    }

    function confidentialTransferFrom(address, address, euint64) external returns (euint64) {
        // The guard must reject this callback before operator or input validation.
        BlindCrossSession(msg.sender).submitOrder(
            sessionId, externalEbool.wrap(0), externalEuint8.wrap(0), externalEuint64.wrap(0), ""
        );
        revert("unexpected successful reentry");
    }
}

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
        (, , euint64 size, , , ) = session.getOrder(sid, orderId);
        return size;
    }

    // ---------------------------------------------------- openSession params

    function _rejectUnauthorizedTransfers(euint64 amount) internal {
        // Operator approval must not confer access to the owner's ciphertexts.
        vm.prank(alice.addr);
        acme.setOperator(mallory.addr, type(uint48).max);
        bytes4 unauthorized = ConfidentialAssetToken.UnauthorizedCiphertext.selector;
        vm.startPrank(mallory.addr);
        vm.expectRevert(unauthorized);
        acme.confidentialTransfer(bob.addr, amount);
        vm.expectRevert(unauthorized);
        acme.confidentialTransferFrom(alice.addr, bob.addr, amount);
        vm.stopPrank();
    }

    function test_transfer_rejectsAnotherHoldersBalance() public {
        acme.mint(alice.addr, UNITS);
        _rejectUnauthorizedTransfers(acme.confidentialBalanceOf(alice.addr));
    }

    function test_transfer_acceptsOwnBalanceButRejectsEventReplay() public {
        acme.mint(alice.addr, UNITS);
        euint64 balance = acme.confidentialBalanceOf(alice.addr);
        vm.recordLogs();
        vm.prank(alice.addr);
        euint64 actual = acme.confidentialTransfer(bob.addr, balance);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        Vm.Log memory emitted = logs[logs.length - 1];
        assertEq(emitted.emitter, acmeAddr);
        assertEq(emitted.topics[0], keccak256("ConfidentialTransfer(address,address,bytes32)"));
        euint64 amount = abi.decode(emitted.data, (euint64));
        assertEq(euint64.unwrap(amount), euint64.unwrap(actual));
        assertEq(_bal(acmeAddr, bob.addr, bob.key), UNITS);
        _rejectUnauthorizedTransfers(amount);
    }

    function test_submitOrder_rejectsPaymentTokenReentry() public {
        ReentrantPaymentToken payment = new ReentrantPaymentToken();
        uint256 sid = session.openSession(acmeAddr, address(payment), TICKS, MIN_PRICE, STEP, 60);
        payment.arm(sid);
        _fundSeller(alice.addr, 1);
        vm.expectRevert(BlindCrossSession.ReentrantCall.selector);
        this._attemptOrder(sid, alice.addr, false, 2, 1);
    }

    function test_submitOrder_makerDecryptsStoredTick() public {
        uint256 sid = _open();
        _fundSeller(alice.addr, 1);
        _order(sid, alice.addr, false, 3, 1);
        (, euint8 tick, , , , ) = session.getOrder(sid, 0);
        assertEq(decrypt(tick, sessionAddr, alice.key), 3);
    }

    function test_getOrder_missingSession() public {
        vm.expectRevert(abi.encodeWithSelector(BlindCrossSession.SessionNotFound.selector, uint256(999)));
        session.getOrder(999, 0);
    }

    function test_bucketHandles_missingSession() public {
        vm.expectRevert(abi.encodeWithSelector(BlindCrossSession.SessionNotFound.selector, uint256(999)));
        session.bucketHandles(999);
    }

    function test_sweepResidual_missingSession() public {
        vm.expectRevert(abi.encodeWithSelector(BlindCrossSession.SessionNotFound.selector, uint256(999)));
        session.sweepResidual(999);
    }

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

    // ---------------------------------------------------------- cancelOrder

    function test_cancelOrder_refundsBothSidesAndSettlesEmptyBook() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _fundSeller(dave.addr, 10);
        _order(sid, alice.addr, true, 6, 10);
        _order(sid, dave.addr, false, 2, 7);
        assertEq(_bal(usdcAddr, alice.addr, alice.key), 4_000_000);
        assertEq(_bal(acmeAddr, dave.addr, dave.key), 3_000_000);

        vm.expectEmit(true, true, true, true, sessionAddr);
        emit BlindCrossSession.OrderCancelled(sid, 0, alice.addr);
        vm.prank(alice.addr);
        session.cancelOrder(sid, 0);
        vm.prank(dave.addr);
        session.cancelOrder(sid, 1);
        assertEq(_bal(usdcAddr, alice.addr, alice.key), 20_000_000);
        assertEq(_bal(acmeAddr, alice.addr, alice.key), 0);
        assertEq(_bal(acmeAddr, dave.addr, dave.key), 10_000_000);
        assertEq(_bal(usdcAddr, dave.addr, dave.key), 0);
        (, , euint64 size, euint64 deposit, bool claimed, bool cancelled) = session.getOrder(sid, 0);
        assertTrue(cancelled);
        assertFalse(claimed);
        assertEq(decrypt(size, sessionAddr, alice.key), 0);
        assertEq(decrypt(deposit, sessionAddr, alice.key), 0);
        _close(sid);
        _finalize(sid);
        assertEq(_phase(sid), uint8(BlindCrossSession.Phase.Settled));
    }

    function test_cancelOrder_resubmitPreservesSharedBucketsAndSettlement() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 16_000_000);
        _fundBuyer(bob.addr, 16_000_000);
        _fundSeller(dave.addr, 15);
        _order(sid, bob.addr, true, 6, 10);
        _order(sid, alice.addr, true, 6, 10);
        _order(sid, dave.addr, false, 2, 15);
        vm.prank(alice.addr);
        session.cancelOrder(sid, 1);
        _order(sid, alice.addr, true, 4, 5);
        (, , , , , bool cancelled) = session.getOrder(sid, 3);
        assertFalse(cancelled);
        _close(sid);
        (euint64[] memory buys, euint64[] memory sells) = session.getBuckets(sid);
        for (uint8 t; t < TICKS; t++) {
            assertEq(decryptPublic(buys[t]), t == 6 ? 10 : (t == 4 ? 5 : 0));
            assertEq(decryptPublic(sells[t]), t == 2 ? 15 : 0);
        }
        _finalize(sid);
        (uint8 tick, , , , uint64 volume) = _clearing(sid);
        assertEq(tick, 4);
        assertEq(volume, 15);
        vm.expectRevert(BlindCrossSession.AlreadyCancelled.selector);
        vm.prank(alice.addr);
        session.claimOrder(sid, 1);
        vm.prank(bob.addr);
        session.claimOrder(sid, 0);
        vm.prank(dave.addr);
        session.claimOrder(sid, 2);
        vm.prank(alice.addr);
        session.claimOrder(sid, 3);
        assertEq(_phase(sid), uint8(BlindCrossSession.Phase.Settled));
    }

    function test_cancelOrder_twoPerMakerPerSession() public {
        uint256 sid = _open();
        assertEq(session.MAX_CANCELS_PER_MAKER(), 2);
        _fundBuyer(alice.addr, 2 * MIN_PRICE);
        for (uint256 i; i < 2; i++) {
            _order(sid, alice.addr, true, 0, 1);
            vm.prank(alice.addr);
            session.cancelOrder(sid, i);
        }
        _order(sid, alice.addr, true, 0, 1);
        vm.expectRevert(BlindCrossSession.CancelLimitReached.selector);
        vm.prank(alice.addr);
        session.cancelOrder(sid, 2);
        assertEq(_bal(usdcAddr, alice.addr, alice.key), MIN_PRICE);
        _fundSeller(dave.addr, 1);
        _order(sid, dave.addr, false, 0, 1);
        vm.prank(dave.addr);
        session.cancelOrder(sid, 3);
        uint256 other = _open();
        _order(other, alice.addr, true, 0, 1);
        vm.prank(alice.addr);
        session.cancelOrder(other, 0);
        assertEq(session.cancelCount(sid, alice.addr), 2);
        assertEq(session.cancelCount(sid, dave.addr), 1);
        assertEq(session.cancelCount(other, alice.addr), 1);
    }

    function test_cancelOrder_rejectsMissingSessionAndOrder() public {
        vm.expectRevert(abi.encodeWithSelector(BlindCrossSession.SessionNotFound.selector, 999));
        session.cancelOrder(999, 0);
        uint256 sid = _open();
        vm.expectRevert(abi.encodeWithSelector(BlindCrossSession.OrderNotFound.selector, 0));
        session.cancelOrder(sid, 0);
    }

    function test_cancelOrder_rejectsNonMakerAndDoubleCancel() public {
        uint256 sid = _open();
        _fundSeller(dave.addr, 10);
        _order(sid, dave.addr, false, 2, 10);
        vm.expectRevert(BlindCrossSession.NotOrderMaker.selector);
        vm.prank(mallory.addr);
        session.cancelOrder(sid, 0);
        vm.prank(dave.addr);
        session.cancelOrder(sid, 0);
        vm.expectRevert(BlindCrossSession.AlreadyCancelled.selector);
        vm.prank(dave.addr);
        session.cancelOrder(sid, 0);
    }

    function test_cancelOrder_rejectsAtDeadlineAndAfterClose() public {
        uint256 sid = _open();
        _fundBuyer(alice.addr, 20_000_000);
        _order(sid, alice.addr, true, 6, 10);
        vm.warp(block.timestamp + 3600);
        vm.expectRevert(BlindCrossSession.WindowEnded.selector);
        vm.prank(alice.addr);
        session.cancelOrder(sid, 0);
        session.closeSession(sid);
        vm.expectRevert(abi.encodeWithSelector(BlindCrossSession.InvalidPhase.selector, uint8(1)));
        vm.prank(alice.addr);
        session.cancelOrder(sid, 0);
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

    function test_finalize_emptySession_settlesTerminal() public {
        uint256 sid = _open();
        _close(sid);
        // An orderless book has nothing to clear: finalize straight to the
        // terminal phase, then the creator's one-time sweep becomes possible.
        session.finalizeClearing(sid, new bytes(0), new bytes(0));
        assertEq(_phase(sid), 3);
        vm.prank(creator.addr);
        session.sweepResidual(sid);
        vm.prank(creator.addr);
        vm.expectRevert(BlindCrossSession.AlreadySwept.selector);
        session.sweepResidual(sid);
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

    // ----------------------------------------------------- escrow isolation

    function _secondBook() internal returns (uint256 sid) {
        vm.prank(mallory.addr);
        sid = session.openSession(acmeAddr, usdcAddr, TICKS, MIN_PRICE, STEP, 60);
        _fundBuyer(bob.addr, 2 * MIN_PRICE);
        _fundSeller(carol.addr, 1);
        _fundSeller(eve.addr, 2);
        _order(sid, bob.addr, true, 0, 2);
        _order(sid, eve.addr, false, 0, 2);
        _order(sid, carol.addr, false, 0, 1);
    }

    function _settleSecondBook(uint256 sid, bool reverse) internal {
        _close(sid);
        _finalize(sid);
        (uint64 buys, uint64 sells) = session.getDemand(sid);
        assertEq(buys, 2);
        assertEq(sells, 3);
        vm.prank(bob.addr);
        session.claimOrder(sid, 0);
        vm.prank(reverse ? carol.addr : eve.addr);
        session.claimOrder(sid, reverse ? 2 : 1);
        vm.prank(reverse ? eve.addr : carol.addr);
        session.claimOrder(sid, reverse ? 1 : 2);
        assertEq(_bal(acmeAddr, bob.addr, bob.key), 2 * UNITS);
        assertEq(_bal(usdcAddr, bob.addr, bob.key), 0);
        assertEq(_bal(acmeAddr, eve.addr, eve.key), 666_666);
        assertEq(_bal(usdcAddr, eve.addr, eve.key), 1_333_333);
        assertEq(_bal(acmeAddr, carol.addr, carol.key), 333_333);
        assertEq(_bal(usdcAddr, carol.addr, carol.key), 666_666);
    }

    function _sweepSecondBook(uint256 sid) internal {
        vm.prank(mallory.addr);
        session.sweepResidual(sid);
        assertEq(_bal(acmeAddr, mallory.addr, mallory.key), 1);
        assertEq(_bal(usdcAddr, mallory.addr, mallory.key), 1);
        vm.expectRevert(BlindCrossSession.AlreadySwept.selector);
        vm.prank(mallory.addr);
        session.sweepResidual(sid);
    }

    function test_sweepResidual_otherCreatorActive() public {
        uint256 a = _open();
        Account memory buyer = makeAccount("secondBuyer");
        _fundBuyer(alice.addr, 2 * MIN_PRICE);
        _fundBuyer(buyer.addr, MIN_PRICE);
        _fundSeller(dave.addr, 2);
        _order(a, alice.addr, true, 0, 2);
        _order(a, buyer.addr, true, 0, 1);
        _order(a, dave.addr, false, 0, 2);
        _close(a);
        _finalize(a);
        uint256 b = _secondBook();
        vm.prank(dave.addr);
        session.claimOrder(a, 2);
        vm.prank(alice.addr);
        session.claimOrder(a, 0);
        vm.prank(buyer.addr);
        session.claimOrder(a, 1);
        assertEq(_bal(usdcAddr, dave.addr, dave.key), 2 * MIN_PRICE);
        assertEq(_bal(acmeAddr, alice.addr, alice.key), 1_333_333);
        assertEq(_bal(usdcAddr, alice.addr, alice.key), 666_666);
        assertEq(_bal(acmeAddr, buyer.addr, buyer.key), 666_666);
        assertEq(_bal(usdcAddr, buyer.addr, buyer.key), 333_333);
        vm.prank(creator.addr);
        session.sweepResidual(a);
        assertEq(_bal(acmeAddr, creator.addr, creator.key), 1);
        assertEq(_bal(usdcAddr, creator.addr, creator.key), 1);
        _settleSecondBook(b, false);
        _sweepSecondBook(b);
    }

    function test_sweepResidual_cancelledCannotTakeSettledResidual() public {
        uint256 a = _open();
        _fundBuyer(alice.addr, MIN_PRICE);
        _fundSeller(dave.addr, 1);
        _order(a, alice.addr, true, 0, 1);
        _order(a, dave.addr, false, 0, 1);
        vm.prank(alice.addr);
        session.cancelOrder(a, 0);
        vm.prank(dave.addr);
        session.cancelOrder(a, 1);
        uint256 b = _secondBook();
        _close(a);
        _finalize(a);
        _settleSecondBook(b, true);
        vm.prank(creator.addr);
        session.sweepResidual(a);
        assertEq(_bal(acmeAddr, creator.addr, creator.key), 0);
        assertEq(_bal(usdcAddr, creator.addr, creator.key), 0);
        vm.expectRevert(BlindCrossSession.AlreadySwept.selector);
        vm.prank(creator.addr);
        session.sweepResidual(a);
        _sweepSecondBook(b);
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

    // ------------------------------------------------ fractional settlement

    function test_claim_maxPriceAndSize_noIntermediateOverflow() public {
        vm.prank(creator.addr);
        uint256 sid = session.openSession(acmeAddr, usdcAddr, 16, 1e12, 1e11, 60);
        uint64 price = 2_500_000_000_000;
        _fundBuyer(alice.addr, 10_000 * price);
        _fundSeller(dave.addr, 9_999);
        _order(sid, alice.addr, true, 15, 10_000);
        _order(sid, dave.addr, false, 15, 9_999);
        _close(sid);
        _finalize(sid);
        vm.prank(dave.addr);
        session.claimOrder(sid, 1);
        vm.prank(alice.addr);
        session.claimOrder(sid, 0);
        assertEq(_bal(usdcAddr, dave.addr, dave.key), 9_999 * price);
        assertEq(_bal(usdcAddr, alice.addr, alice.key), price);
        assertEq(_bal(acmeAddr, alice.addr, alice.key), 9_999 * UNITS);
    }

    function test_sweepResidual_unattributedReserveExcluded() public {
        uint256 sid = _open();
        acme.mint(sessionAddr, 5_000_000); // not attributed to any session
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
        // Exact 10/12 settlement leaves one asset micro-unit, no cash.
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

        assertEq(_bal(acmeAddr, dave.addr, dave.key), 1_166_666);
        assertEq(_bal(usdcAddr, dave.addr, dave.key), 8_750_000);
        assertEq(_bal(acmeAddr, eve.addr, eve.key), 833_333);
        assertEq(_bal(usdcAddr, eve.addr, eve.key), 6_250_000);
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

        // The extra five minted lots do not belong to this session.
        uint64 acmeBefore = _bal(acmeAddr, creator.addr, creator.key);
        uint64 cashBefore = _bal(usdcAddr, creator.addr, creator.key);
        vm.prank(creator.addr);
        session.sweepResidual(sid);
        assertEq(_bal(acmeAddr, creator.addr, creator.key), acmeBefore + 1);
        assertEq(_bal(usdcAddr, creator.addr, creator.key), cashBefore);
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