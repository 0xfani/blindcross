// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Script, console} from "forge-std/Script.sol";
import {SpikeAccumulator} from "../src/SpikeAccumulator.sol";

/// @notice Deploys the gas spike to BSC testnet (chain 97).
/// Usage:
///   PRIVATE_KEY=*** forge script script/DeploySpike.s.sol \
///     --rpc-url https://data-seed-prebsc-1-s1.bnbchain.org:8545 --broadcast
/// The key must NEVER be committed or printed; keep it in app/.env (gitignored).
contract DeploySpike is Script {
    function run() external {
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        vm.startBroadcast(deployerKey);
        SpikeAccumulator spike = new SpikeAccumulator(8);
        vm.stopBroadcast();
        console.log("SpikeAccumulator deployed at:");
        console.log(address(spike));
    }
}