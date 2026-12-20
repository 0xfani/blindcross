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
        require(block.chainid == 97, "BSC Testnet only");
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        vm.startBroadcast(deployerKey);

        ConfidentialAssetToken acme = new ConfidentialAssetToken();
        BlindCrossSession session = new BlindCrossSession();

        vm.stopBroadcast();
        console.log("ACME token:       ", address(acme));
        console.log("BlindCrossSession:", address(session));
        console.log("cUSDCMock (cash): ", CUSDC_MOCK);
    }
}