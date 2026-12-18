// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Script, console} from "forge-std/Script.sol";
import {BlindCrossSession} from "../src/BlindCrossSession.sol";
import {ConfidentialAssetToken} from "../src/ConfidentialAssetToken.sol";

/// @notice Deploys the BlindCross demo stack on BSC testnet (chain 97):
///         ACME mock equity (self-hosted) + BlindCrossSession. The cash leg
///         is the official Zama cUSDCMock (constant below), funded at demo
///         time by wrapping public-mint USDCMock. Sessions are opened by
///         scripts/e2e-demo.mjs (short windows for live demos).
contract DeployBlindCross is Script {
    // Official Zama cUSDCMock on BSC testnet (chainId 97) — ERC-7984.
    address public constant CUSDC_MOCK = 0xbD875FBC6048461f703691793049Da082CeF9e78;

    function run() external {
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        vm.startBroadcast(deployerKey);

        ConfidentialAssetToken acme = new ConfidentialAssetToken();
        BlindCrossSession session = new BlindCrossSession();

        // Creator dust buffer: 128 ACME lots (1 lot = 1e6 units). Absorbs the
        // integer-division dust of pro-rata fills (worst-case bound: one lot
        // per order < MAX_ORDERS); reclaimed via sweepResidual() post-settlement.
        acme.mint(address(session), 128_000_000);

        vm.stopBroadcast();
        console.log("ACME token:       ", address(acme));
        console.log("BlindCrossSession:", address(session));
        console.log("cUSDCMock (cash): ", CUSDC_MOCK);
    }
}