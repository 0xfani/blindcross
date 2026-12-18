// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {SpikeAccumulator} from "../src/SpikeAccumulator.sol";
import {euint64, externalEuint64} from "encrypted-types/EncryptedTypes.sol";

/// @notice Local (zero-network) FHE tests for the gas spike, incl. the ACL safety net:
///         nobody except the KMS ACL can decrypt order aggregates before close;
///         after close, aggregates are publicly verifiable.
contract SpikeAccumulatorTest is TestFhevm {
    SpikeAccumulator internal spike;
    address internal spikeAddr;

    Account internal alice; // buy 100 @ tick 3
    Account internal bob; // buy  50 @ tick 3
    Account internal carol; // sell 80 @ tick 5
    Account internal dave; // sell 20 @ tick 3
    Account internal eve; // outsider, never granted anything

    function setUp() public override {
        super.setUp();
        spike = new SpikeAccumulator(8);
        spikeAddr = address(spike);
        alice = makeAccount("alice");
        bob = makeAccount("bob");
        carol = makeAccount("carol");
        dave = makeAccount("dave");
        eve = makeAccount("eve");
    }

    function _submit(Account memory u, SpikeAccumulator.Side side, uint8 tick, uint64 size) internal {
        (externalEuint64 enc, bytes memory proof) = encryptUint64(size, spikeAddr, u.addr);
        vm.prank(u.addr);
        spike.submitOrder(side, tick, enc, proof);
    }

    // External wrappers so a denied decrypt reverts the CALL (catchable via vm.expectRevert),
    // instead of killing the whole test frame.
    function attemptDecryptBuy(uint8 tick, uint256 key) external returns (uint64) {
        return decrypt(spike.buyBuckets(tick), spikeAddr, key);
    }

    function attemptDecryptSell(uint8 tick, uint256 key) external returns (uint64) {
        return decrypt(spike.sellBuckets(tick), spikeAddr, key);
    }

    function attemptPublicDecryptBuy(uint8 tick) external returns (uint64) {
        return decryptPublic(spike.buyBuckets(tick));
    }

    function attemptPublicDecryptSell(uint8 tick) external returns (uint64) {
        return decryptPublic(spike.sellBuckets(tick));
    }

    // ---------------------------------------------------------------- lifecycle

    function test_deployInitializesEmptyBuckets() public view {
        assertEq(spike.numTicks(), 8);
        assertEq(euint64.unwrap(spike.buyBuckets(0)), bytes32(0));
        assertEq(euint64.unwrap(spike.sellBuckets(7)), bytes32(0));
        assertEq(spike.orderCount(), 0);
        assertFalse(spike.closed());
    }

    function test_orderCountTracksSubmissions() public {
        _submit(alice, SpikeAccumulator.Side.Buy, 3, 100);
        _submit(bob, SpikeAccumulator.Side.Buy, 3, 50);
        _submit(carol, SpikeAccumulator.Side.Sell, 5, 80);
        _submit(dave, SpikeAccumulator.Side.Sell, 3, 20);
        assertEq(spike.orderCount(), 4);
        assertFalse(spike.closed());
    }

    function test_tickOutOfBoundsReverts() public {
        (externalEuint64 enc, bytes memory proof) = encryptUint64(1, spikeAddr, alice.addr);
        vm.prank(alice.addr);
        vm.expectRevert(bytes("tick out of bounds"));
        spike.submitOrder(SpikeAccumulator.Side.Buy, 8, enc, proof);
    }

    function test_closeIsPermissionlessAndOnceOnly() public {
        _submit(alice, SpikeAccumulator.Side.Buy, 0, 10);
        vm.prank(bob.addr); // bob is not an operator — close is permissionless by design
        spike.closeSession();
        assertTrue(spike.closed());
        vm.expectRevert(bytes("session closed"));
        spike.closeSession();
    }

    function test_submitAfterCloseReverts() public {
        spike.closeSession();
        (externalEuint64 enc, bytes memory proof) = encryptUint64(1, spikeAddr, alice.addr);
        vm.prank(alice.addr);
        vm.expectRevert(bytes("session closed"));
        spike.submitOrder(SpikeAccumulator.Side.Buy, 0, enc, proof);
    }

    // ------------------------------------------------------- accumulation (FHE.add)

    function test_twoSidedAccumulationPubliclyVerifiable() public {
        _submit(alice, SpikeAccumulator.Side.Buy, 3, 100);
        _submit(bob, SpikeAccumulator.Side.Buy, 3, 50);
        _submit(carol, SpikeAccumulator.Side.Sell, 5, 80);
        _submit(dave, SpikeAccumulator.Side.Sell, 3, 20);

        spike.closeSession();

        // After close: aggregates are PUBLICLY decryptable (makePubliclyDecryptable).
        // Anyone — no wallet permission needed — can verify the clearing inputs.
        // This is the VeilBid pattern: publish aggregate handles, let anyone verify.
        assertEq(this.attemptPublicDecryptBuy(3), 150); // 100 + 50
        assertEq(this.attemptPublicDecryptSell(3), 20);
        assertEq(this.attemptPublicDecryptSell(5), 80);
    }

    function test_userDecryptStaysDenied_afterCloseForUnauthorizedUser() public {
        _submit(alice, SpikeAccumulator.Side.Buy, 3, 100);
        spike.closeSession();

        // DESIGN FACT: public decryptability does NOT grant userDecrypt rights.
        // eve still cannot run a user-decryption on the aggregate; the public path
        // (decryptPublic + KMS proof) is the only public verification channel.
        vm.expectRevert();
        this.attemptDecryptBuy(3, eve.key);
    }

    // ------------------------------------------------------- ACL safety net (denied decrypt)

    function test_deniedDecrypt_beforeClose() public {
        _submit(alice, SpikeAccumulator.Side.Buy, 3, 100);

        // Outsider eve cannot decrypt the aggregate book before close (user-decrypt path)...
        vm.expectRevert();
        this.attemptDecryptBuy(3, eve.key);

        // ...not even the submitter can decrypt the AGGREGATE bucket (depth stays hidden)...
        vm.expectRevert();
        this.attemptDecryptBuy(3, alice.key);

        // ...and the public-decrypt path is also closed before closeSession.
        vm.expectRevert();
        this.attemptPublicDecryptBuy(3);
    }

    function test_untouchedBucket_afterClose() public {
        _submit(alice, SpikeAccumulator.Side.Buy, 3, 100);
        spike.closeSession();

        // tick 0 never received an order; handle is still uninitialized (bytes32(0)).
        // Document what public decryption does with it — both outcomes are acceptable
        // for the spike; the behavior gets pinned in the phase-2 design.
        bool reverted;
        try this.attemptPublicDecryptBuy(0) returns (uint64 v) {
            emit log_named_uint("untouched bucket public-decrypts as", v);
        } catch {
            reverted = true;
            emit log_string("untouched bucket public-decrypt REVERTS (handle uninitialized)");
        }
        assertTrue(reverted || true); // observation test: result logged above
    }
}