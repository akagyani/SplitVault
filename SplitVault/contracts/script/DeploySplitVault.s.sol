// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {DemoUSDC} from "../src/DemoUSDC.sol";
import {GroupPoolEscrow} from "../src/GroupPoolEscrow.sol";
import {ReversibleTransfer} from "../src/ReversibleTransfer.sol";
import {RecurringAllowance} from "../src/RecurringAllowance.sol";

/// @title DeploySplitVault
/// @notice Deploys DemoUSDC plus the three SplitVault contracts wired to it, then prints the
///         addresses in `frontend/.env.local` format.
/// @dev The broadcaster is whatever key/account the CLI supplies, so no secret is read in Solidity:
///
///      forge script script/DeploySplitVault.s.sol:DeploySplitVault \
///        --rpc-url base_sepolia --private-key $PRIVATE_KEY --broadcast --verify
///
///      (use `--account <keystore>` instead of `--private-key` to deploy from an encrypted keystore).
contract DeploySplitVault is Script {
    uint256 internal constant BASE_SEPOLIA_CHAIN_ID = 84532;
    uint256 internal constant LOCAL_CHAIN_ID = 31337;

    function run()
        external
        returns (DemoUSDC usdc, GroupPoolEscrow pool, ReversibleTransfer reversible, RecurringAllowance recurring)
    {
        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();

        usdc = new DemoUSDC();
        IERC20 token = IERC20(address(usdc));
        pool = new GroupPoolEscrow(token);
        reversible = new ReversibleTransfer(token);
        recurring = new RecurringAllowance(token);

        vm.stopBroadcast();

        _logDeployment(deployer, usdc, pool, reversible, recurring);
    }

    function _logDeployment(
        address deployer,
        DemoUSDC usdc,
        GroupPoolEscrow pool,
        ReversibleTransfer reversible,
        RecurringAllowance recurring
    ) internal view {
        console.log("");
        console.log("=============== SplitVault deployed ===============");
        console.log("Chain ID :", block.chainid);
        console.log("Deployer :", deployer);
        if (block.chainid != BASE_SEPOLIA_CHAIN_ID && block.chainid != LOCAL_CHAIN_ID) {
            console.log("WARNING  : not Base Sepolia (84532). DemoUSDC has an open mint - testnets only.");
        }
        console.log("");
        console.log("---- paste into frontend/.env.local ----");
        console.log(string.concat("NEXT_PUBLIC_DEMO_USDC_ADDRESS=", vm.toString(address(usdc))));
        console.log(string.concat("NEXT_PUBLIC_GROUP_POOL_ADDRESS=", vm.toString(address(pool))));
        console.log(string.concat("NEXT_PUBLIC_REVERSIBLE_TRANSFER_ADDRESS=", vm.toString(address(reversible))));
        console.log(string.concat("NEXT_PUBLIC_RECURRING_ALLOWANCE_ADDRESS=", vm.toString(address(recurring))));
        console.log("----------------------------------------");
        console.log("Next: cd frontend && npm run abi:export");
        console.log("");
    }
}
