// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {DemoUSDC} from "../src/DemoUSDC.sol";
import {GroupPoolEscrow} from "../src/GroupPoolEscrow.sol";
import {ReversibleTransfer} from "../src/ReversibleTransfer.sol";
import {RecurringAllowance} from "../src/RecurringAllowance.sol";
import {DeploySplitVault} from "../script/DeploySplitVault.s.sol";

/*//////////////////////////////////////////////////////////////
                         SHARED FIXTURE
//////////////////////////////////////////////////////////////*/

/// @dev Deploys the four contracts and funds + approves a small cast of test users.
abstract contract SplitVaultFixture is Test {
    /// A realistic "now" so time arithmetic never underflows or hits timestamp 0/1 edge cases.
    uint256 internal constant T0 = 1_700_000_000;
    uint256 internal constant START_BALANCE = 1_000e6;

    // OpenZeppelin v5 ERC-20 custom errors, matched by selector (their arguments vary per call).
    bytes4 internal constant ERC20_INSUFFICIENT_ALLOWANCE =
        bytes4(keccak256("ERC20InsufficientAllowance(address,uint256,uint256)"));
    bytes4 internal constant ERC20_INSUFFICIENT_BALANCE =
        bytes4(keccak256("ERC20InsufficientBalance(address,uint256,uint256)"));

    DemoUSDC internal usdc;
    GroupPoolEscrow internal pool;
    ReversibleTransfer internal rev;
    RecurringAllowance internal rec;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal mallory = makeAddr("mallory");
    address internal vendor = makeAddr("vendor");
    /// Funded but has granted NO token allowances.
    address internal dave = makeAddr("dave");

    function setUp() public virtual {
        vm.warp(T0);

        usdc = new DemoUSDC();
        pool = new GroupPoolEscrow(IERC20(address(usdc)));
        rev = new ReversibleTransfer(IERC20(address(usdc)));
        rec = new RecurringAllowance(IERC20(address(usdc)));

        _fundAndApprove(alice);
        _fundAndApprove(bob);
        _fundAndApprove(carol);
        _fundAndApprove(mallory);
        usdc.mintTo(dave, START_BALANCE);
    }

    function _fundAndApprove(address user) internal {
        usdc.mintTo(user, START_BALANCE);
        vm.startPrank(user);
        usdc.approve(address(pool), type(uint256).max);
        usdc.approve(address(rev), type(uint256).max);
        usdc.approve(address(rec), type(uint256).max);
        vm.stopPrank();
    }

    function _bal(address account) internal view returns (uint256) {
        return usdc.balanceOf(account);
    }
}

/*//////////////////////////////////////////////////////////////
                            DemoUSDC
//////////////////////////////////////////////////////////////*/

contract DemoUSDCTest is SplitVaultFixture {
    address internal user = makeAddr("faucetUser");

    function test_metadata() public view {
        assertEq(usdc.name(), "SplitVault Demo USDC");
        assertEq(usdc.symbol(), "USDC");
        assertEq(usdc.decimals(), 6);
    }

    function test_faucet_mints100USDC() public {
        assertEq(usdc.faucetAvailableAt(user), 0, "fresh address is claimable immediately");

        vm.expectEmit(true, false, false, true, address(usdc));
        emit DemoUSDC.FaucetClaimed(user, 100 * 10 ** 6, T0, T0 + 60);
        vm.prank(user);
        usdc.faucet();

        assertEq(_bal(user), 100 * 10 ** 6);
        assertEq(usdc.lastFaucetClaimAt(user), T0);
        assertEq(usdc.faucetAvailableAt(user), T0 + 60);
    }

    function test_faucet_enforcesSixtySecondCooldown() public {
        vm.prank(user);
        usdc.faucet();

        bytes memory cooldown = abi.encodeWithSelector(DemoUSDC.FaucetCooldownActive.selector, T0 + 60);

        // Same block.
        vm.expectRevert(cooldown);
        vm.prank(user);
        usdc.faucet();

        // One second early.
        vm.warp(T0 + 59);
        vm.expectRevert(cooldown);
        vm.prank(user);
        usdc.faucet();
        assertEq(_bal(user), 100e6, "failed claims must not mint");

        // Exactly at the cooldown boundary.
        vm.warp(T0 + 60);
        vm.prank(user);
        usdc.faucet();
        assertEq(_bal(user), 200e6);

        // The cooldown restarts from the latest claim.
        assertEq(usdc.faucetAvailableAt(user), T0 + 120);
        vm.warp(T0 + 119);
        vm.expectRevert(abi.encodeWithSelector(DemoUSDC.FaucetCooldownActive.selector, T0 + 120));
        vm.prank(user);
        usdc.faucet();
    }

    function test_faucet_cooldownIsPerAddress() public {
        vm.prank(user);
        usdc.faucet();

        address other = makeAddr("otherFaucetUser");
        vm.prank(other);
        usdc.faucet();

        assertEq(_bal(other), 100e6);
    }

    function test_mintTo_mintsAndEmits() public {
        vm.expectEmit(true, true, false, true, address(usdc));
        emit DemoUSDC.MintedTo(alice, bob, 250e6);
        vm.prank(alice);
        usdc.mintTo(bob, 250e6);

        assertEq(_bal(bob), START_BALANCE + 250e6);
    }

    function test_mintTo_acceptsExactCap_rejectsAboveIt() public {
        uint256 cap = usdc.MAX_MINT_PER_CALL();
        assertEq(cap, 10_000 * 10 ** 6);

        usdc.mintTo(user, cap);
        assertEq(_bal(user), cap);

        vm.expectRevert(abi.encodeWithSelector(DemoUSDC.MintCapExceeded.selector, cap + 1, cap));
        usdc.mintTo(user, cap + 1);
    }

    function test_mintTo_revertsOnZeroAmountAndZeroAddress() public {
        vm.expectRevert(DemoUSDC.ZeroAmount.selector);
        usdc.mintTo(user, 0);

        vm.expectRevert(DemoUSDC.InvalidRecipient.selector);
        usdc.mintTo(address(0), 1e6);
    }

    function testFuzz_mintTo_withinCapAlwaysSucceeds(uint256 amount) public {
        amount = bound(amount, 1, usdc.MAX_MINT_PER_CALL());
        usdc.mintTo(user, amount);
        assertEq(_bal(user), amount);
    }

    function testFuzz_mintTo_aboveCapAlwaysReverts(uint256 amount) public {
        uint256 cap = usdc.MAX_MINT_PER_CALL();
        amount = bound(amount, cap + 1, type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(DemoUSDC.MintCapExceeded.selector, amount, cap));
        usdc.mintTo(user, amount);
    }
}

/*//////////////////////////////////////////////////////////////
                         GroupPoolEscrow
//////////////////////////////////////////////////////////////*/

contract GroupPoolEscrowTest is SplitVaultFixture {
    uint256 internal constant TARGET = 300e6;
    uint256 internal constant DURATION = 7 days;

    function _createPool(uint256 target, uint256 duration) internal returns (uint256 id) {
        vm.prank(alice);
        id = pool.createPool("Apartment rent", vendor, target, 3, duration);
    }

    function _contribute(address who, uint256 id, uint256 amount) internal {
        vm.prank(who);
        pool.contribute(id, amount);
    }

    function _claim(address who, uint256 id) internal {
        vm.prank(who);
        pool.claimRefund(id);
    }

    // ---------------------------------------------------------------- constructor / creation

    function test_constructor_revertsOnZeroToken() public {
        vm.expectRevert(GroupPoolEscrow.InvalidToken.selector);
        new GroupPoolEscrow(IERC20(address(0)));
    }

    function test_constructor_setsToken() public view {
        assertEq(address(pool.usdc()), address(usdc));
    }

    function test_createPool_storesPoolAndEmitsEvent() public {
        vm.expectEmit(true, true, true, true, address(pool));
        emit GroupPoolEscrow.PoolCreated(1, alice, vendor, "Apartment rent", TARGET, 3, T0 + DURATION);
        uint256 id = _createPool(TARGET, DURATION);

        assertEq(id, 1);
        assertEq(pool.poolCount(), 1);

        GroupPoolEscrow.Pool memory p = pool.getPool(id);
        assertEq(p.id, 1);
        assertEq(p.creator, alice);
        assertEq(p.vendor, vendor);
        assertEq(p.title, "Apartment rent");
        assertEq(p.targetAmount, TARGET);
        assertEq(p.totalDeposited, 0);
        assertEq(p.deadline, T0 + DURATION);
        assertEq(p.expectedParticipants, 3);
        assertEq(p.participantCount, 0);
        assertFalse(p.settled);
        assertFalse(p.cancelled);

        assertEq(_createPool(TARGET, DURATION), 2, "ids are sequential");
        assertEq(pool.poolCount(), 2);
    }

    function test_createPool_validatesInputs() public {
        vm.startPrank(alice);

        vm.expectRevert(GroupPoolEscrow.InvalidTitle.selector);
        pool.createPool("", vendor, TARGET, 3, DURATION);

        vm.expectRevert(GroupPoolEscrow.InvalidTitle.selector);
        pool.createPool(string(new bytes(129)), vendor, TARGET, 3, DURATION);

        vm.expectRevert(GroupPoolEscrow.InvalidVendor.selector);
        pool.createPool("t", address(0), TARGET, 3, DURATION);

        vm.expectRevert(GroupPoolEscrow.InvalidVendor.selector);
        pool.createPool("t", address(pool), TARGET, 3, DURATION);

        vm.expectRevert(GroupPoolEscrow.InvalidTargetAmount.selector);
        pool.createPool("t", vendor, 0, 3, DURATION);

        vm.expectRevert(GroupPoolEscrow.InvalidExpectedParticipants.selector);
        pool.createPool("t", vendor, TARGET, 0, DURATION);

        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.InvalidDuration.selector, 59, 60, 365 days));
        pool.createPool("t", vendor, TARGET, 3, 59);

        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.InvalidDuration.selector, 365 days + 1, 60, 365 days));
        pool.createPool("t", vendor, TARGET, 3, 365 days + 1);

        vm.stopPrank();
        assertEq(pool.poolCount(), 0, "no pool created by failed calls");
    }

    function test_createPool_acceptsBoundaryValues() public {
        vm.startPrank(alice);
        pool.createPool(string(new bytes(128)), vendor, 1, 1, 60);
        pool.createPool("t", vendor, type(uint128).max, 1000, 365 days);
        vm.stopPrank();
        assertEq(pool.poolCount(), 2);
    }

    // ---------------------------------------------------------------- happy path

    function test_happyPath_threeRoommatesReachTarget_instantlyPaysVendor() public {
        uint256 id = _createPool(TARGET, DURATION);

        _contribute(alice, id, 100e6);
        _contribute(bob, id, 100e6);

        GroupPoolEscrow.Pool memory mid = pool.getPool(id);
        assertEq(mid.totalDeposited, 200e6);
        assertEq(mid.participantCount, 2);
        assertFalse(mid.settled);
        assertEq(_bal(vendor), 0, "vendor is not paid before the target is met");
        assertEq(_bal(address(pool)), 200e6);

        // The third roommate's contribution crosses the target and pays out in the same tx.
        vm.expectEmit(true, true, false, true, address(pool));
        emit GroupPoolEscrow.Contributed(id, carol, 100e6, 100e6, 300e6, 3);
        vm.expectEmit(true, true, false, true, address(pool));
        emit GroupPoolEscrow.PoolSettled(id, vendor, 300e6, 3, T0);
        _contribute(carol, id, 100e6);

        GroupPoolEscrow.Pool memory done = pool.getPool(id);
        assertTrue(done.settled);
        assertFalse(done.cancelled);
        assertEq(done.totalDeposited, 300e6);
        assertEq(done.participantCount, 3);

        assertEq(_bal(vendor), 300e6, "vendor received the full pot");
        assertEq(_bal(address(pool)), 0, "nothing left in escrow");
        assertEq(_bal(alice), START_BALANCE - 100e6);
        assertEq(_bal(bob), START_BALANCE - 100e6);
        assertEq(_bal(carol), START_BALANCE - 100e6);

        assertEq(pool.contributions(id, alice), 100e6, "contribution records are kept for receipts");
        assertEq(pool.getUserContribution(id, carol), 100e6);
    }

    function test_happyPath_unevenContributions() public {
        uint256 id = _createPool(TARGET, DURATION);
        _contribute(alice, id, 150e6);
        _contribute(bob, id, 100e6);
        _contribute(carol, id, 50e6);

        assertTrue(pool.getPool(id).settled);
        assertEq(_bal(vendor), TARGET);
        assertEq(_bal(address(pool)), 0);
    }

    function test_contribute_overshootIsAcceptedInFullAndPaidToVendor() public {
        uint256 id = _createPool(100e6, DURATION);
        _contribute(alice, id, 60e6);
        _contribute(bob, id, 70e6);

        GroupPoolEscrow.Pool memory p = pool.getPool(id);
        assertTrue(p.settled);
        assertEq(p.totalDeposited, 130e6);
        assertEq(_bal(vendor), 130e6);
        assertEq(_bal(address(pool)), 0);
    }

    function test_contribute_repeatContributorCountsAsOneParticipant() public {
        uint256 id = _createPool(TARGET, DURATION);
        _contribute(alice, id, 10e6);
        _contribute(alice, id, 15e6);

        GroupPoolEscrow.Pool memory p = pool.getPool(id);
        assertEq(p.participantCount, 1);
        assertEq(p.totalDeposited, 25e6);
        assertEq(pool.getUserContribution(id, alice), 25e6);
    }

    function test_contribute_acceptedAtExactDeadline() public {
        uint256 id = _createPool(TARGET, DURATION);
        vm.warp(T0 + DURATION);
        _contribute(alice, id, 10e6);
        assertEq(pool.getUserContribution(id, alice), 10e6);
    }

    // ---------------------------------------------------------------- contribute reverts

    function test_contribute_reverts() public {
        uint256 id = _createPool(TARGET, DURATION);

        vm.expectRevert(GroupPoolEscrow.ZeroAmount.selector);
        _contribute(alice, id, 0);

        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.PoolNotFound.selector, 0));
        _contribute(alice, 0, 1e6);

        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.PoolNotFound.selector, 999));
        _contribute(alice, 999, 1e6);

        // No allowance -> the token transfer reverts and nothing is recorded.
        vm.expectPartialRevert(ERC20_INSUFFICIENT_ALLOWANCE);
        _contribute(dave, id, 1e6);
        assertEq(pool.getUserContribution(id, dave), 0);
        assertEq(pool.getPool(id).participantCount, 0);
    }

    function test_contribute_revertsAfterDeadline() public {
        uint256 id = _createPool(TARGET, DURATION);
        vm.warp(T0 + DURATION + 1);
        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.PoolExpired.selector, id, T0 + DURATION));
        _contribute(alice, id, 1e6);
    }

    function test_contribute_revertsOnSettledPool() public {
        uint256 id = _createPool(100e6, DURATION);
        _contribute(alice, id, 100e6);
        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.PoolAlreadySettled.selector, id));
        _contribute(bob, id, 1e6);
    }

    function test_contribute_revertsOnCancelledPool() public {
        uint256 id = _createPool(TARGET, DURATION);
        vm.prank(alice);
        pool.cancelPool(id);
        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.PoolAlreadyCancelled.selector, id));
        _contribute(bob, id, 1e6);
    }

    // ---------------------------------------------------------------- refund: deadline expires

    function test_refundPath_deadlineExpires_contributorsReclaimExactDeposits() public {
        uint256 id = _createPool(500e6, DURATION);

        // Deliberately awkward amounts, including a repeat contributor.
        _contribute(alice, id, 125e6);
        _contribute(bob, id, 75e6);
        _contribute(bob, id, 25_500_000);
        _contribute(carol, id, 50_123_456);

        uint256 aliceIn = 125e6;
        uint256 bobIn = 100_500_000;
        uint256 carolIn = 50_123_456;
        uint256 deposited = aliceIn + bobIn + carolIn;

        assertEq(pool.getPool(id).totalDeposited, deposited);
        assertEq(_bal(address(pool)), deposited);
        assertFalse(pool.getPool(id).settled);

        // Before and exactly at the deadline, refunds stay locked.
        bytes memory notYet = abi.encodeWithSelector(GroupPoolEscrow.RefundNotAvailable.selector, id);
        vm.expectRevert(notYet);
        _claim(alice, id);

        vm.warp(T0 + DURATION);
        assertFalse(pool.isRefundable(id));
        vm.expectRevert(notYet);
        _claim(alice, id);

        // One second past the deadline they open.
        vm.warp(T0 + DURATION + 1);
        assertTrue(pool.isRefundable(id));

        vm.expectEmit(true, true, false, true, address(pool));
        emit GroupPoolEscrow.RefundClaimed(id, alice, aliceIn, aliceIn, T0 + DURATION + 1);
        _claim(alice, id);
        assertEq(_bal(alice), START_BALANCE, "alice is made whole");
        assertEq(pool.getUserContribution(id, alice), 0);

        _claim(bob, id);
        _claim(carol, id);

        assertEq(_bal(bob), START_BALANCE, "bob is made whole across both deposits");
        assertEq(_bal(carol), START_BALANCE, "carol is made whole to the wei");
        assertEq(_bal(address(pool)), 0, "escrow fully drained");
        assertEq(_bal(vendor), 0, "vendor never paid");
        assertEq(pool.totalRefunded(id), deposited);
        assertFalse(pool.getPool(id).settled);
    }

    function test_refundPath_doubleClaimReverts() public {
        uint256 id = _createPool(TARGET, DURATION);
        _contribute(alice, id, 40e6);
        _contribute(bob, id, 40e6);
        vm.warp(T0 + DURATION + 1);

        _claim(alice, id);

        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.NothingToRefund.selector, id, alice));
        _claim(alice, id);

        // Alice's failed second claim cannot touch bob's funds.
        assertEq(_bal(address(pool)), 40e6);
        assertEq(pool.getUserContribution(id, bob), 40e6);
        assertEq(pool.totalRefunded(id), 40e6);
    }

    function test_refundPath_nonContributorGetsNothing() public {
        uint256 id = _createPool(TARGET, DURATION);
        _contribute(alice, id, 40e6);
        vm.warp(T0 + DURATION + 1);

        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.NothingToRefund.selector, id, mallory));
        _claim(mallory, id);
    }

    function test_refund_notAvailableOnSettledPoolEvenAfterDeadline() public {
        uint256 id = _createPool(100e6, DURATION);
        _contribute(alice, id, 100e6);
        vm.warp(T0 + DURATION + 1);

        assertFalse(pool.isRefundable(id));
        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.RefundNotAvailable.selector, id));
        _claim(alice, id);
    }

    function test_refund_unknownPoolReverts() public {
        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.PoolNotFound.selector, 42));
        _claim(alice, 42);
        assertFalse(pool.isRefundable(42));
        assertFalse(pool.isRefundable(0));
    }

    // ---------------------------------------------------------------- refund: creator cancels

    function test_cancelPath_creatorCancelsEarly_contributorsReclaimImmediately() public {
        uint256 id = _createPool(TARGET, DURATION);
        _contribute(bob, id, 60e6);
        _contribute(carol, id, 40e6);

        // Early: well before the deadline.
        vm.warp(T0 + 1 hours);
        assertFalse(pool.isRefundable(id));

        vm.expectEmit(true, true, false, true, address(pool));
        emit GroupPoolEscrow.PoolCancelled(id, alice, 100e6, 2, T0 + 1 hours);
        vm.prank(alice);
        pool.cancelPool(id);

        assertTrue(pool.getPool(id).cancelled);
        assertFalse(pool.getPool(id).settled);
        assertTrue(pool.isRefundable(id));

        // No waiting for the deadline.
        _claim(bob, id);
        _claim(carol, id);

        assertEq(_bal(bob), START_BALANCE);
        assertEq(_bal(carol), START_BALANCE);
        assertEq(_bal(address(pool)), 0);
        assertEq(_bal(vendor), 0);
        assertEq(pool.totalRefunded(id), 100e6);

        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.NothingToRefund.selector, id, bob));
        _claim(bob, id);
    }

    function test_cancelPool_onlyCreator() public {
        uint256 id = _createPool(TARGET, DURATION);

        vm.expectRevert(GroupPoolEscrow.Unauthorized.selector);
        vm.prank(bob);
        pool.cancelPool(id);

        vm.expectRevert(GroupPoolEscrow.Unauthorized.selector);
        vm.prank(vendor);
        pool.cancelPool(id);

        assertFalse(pool.getPool(id).cancelled);
    }

    function test_cancelPool_cannotCancelTwiceOrAfterSettlement() public {
        uint256 id = _createPool(TARGET, DURATION);
        vm.prank(alice);
        pool.cancelPool(id);
        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.PoolAlreadyCancelled.selector, id));
        vm.prank(alice);
        pool.cancelPool(id);

        uint256 id2 = _createPool(100e6, DURATION);
        _contribute(bob, id2, 100e6);
        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.PoolAlreadySettled.selector, id2));
        vm.prank(alice);
        pool.cancelPool(id2);
    }

    function test_cancelPool_unknownPoolReverts() public {
        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.PoolNotFound.selector, 7));
        vm.prank(alice);
        pool.cancelPool(7);
    }

    function test_cancelPool_withNoContributions() public {
        uint256 id = _createPool(TARGET, DURATION);
        vm.prank(alice);
        pool.cancelPool(id);
        assertTrue(pool.isRefundable(id));
    }

    // ---------------------------------------------------------------- views

    function test_getPool_revertsForUnknownIds() public {
        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.PoolNotFound.selector, 0));
        pool.getPool(0);

        vm.expectRevert(abi.encodeWithSelector(GroupPoolEscrow.PoolNotFound.selector, 1));
        pool.getPool(1);
    }

    function test_pools_areIsolatedFromEachOther() public {
        uint256 a = _createPool(100e6, DURATION);
        uint256 b = _createPool(100e6, DURATION);

        _contribute(alice, a, 100e6); // settles pool a
        _contribute(bob, b, 30e6);

        assertTrue(pool.getPool(a).settled);
        assertFalse(pool.getPool(b).settled);
        assertEq(pool.getUserContribution(b, alice), 0);
        assertEq(_bal(address(pool)), 30e6, "only pool b's funds remain");
    }

    // ---------------------------------------------------------------- properties

    /// @dev For any unsettled pool, escrow balance == sum of deposits, and a full refund is exact.
    function testFuzz_escrowTracksDepositsAndRefundsAreExact(uint256 amountA, uint256 amountB) public {
        amountA = bound(amountA, 1, 149e6);
        amountB = bound(amountB, 1, 149e6); // sum stays below TARGET, so the pool never settles
        uint256 id = _createPool(TARGET, DURATION);

        _contribute(alice, id, amountA);
        _contribute(bob, id, amountB);

        assertEq(_bal(address(pool)), amountA + amountB);
        assertEq(pool.getPool(id).totalDeposited, amountA + amountB);

        vm.warp(T0 + DURATION + 1);
        _claim(alice, id);
        _claim(bob, id);

        assertEq(_bal(alice), START_BALANCE);
        assertEq(_bal(bob), START_BALANCE);
        assertEq(_bal(address(pool)), 0);
        assertEq(pool.totalRefunded(id), amountA + amountB);
    }

    /// @dev Any set of contributions summing to >= target pays the vendor exactly what was deposited.
    function testFuzz_settlementPaysVendorExactlyTotalDeposited(uint256 amountA, uint256 amountB) public {
        amountA = bound(amountA, 1, 400e6);
        amountB = bound(amountB, TARGET, 600e6); // guarantees the second contribution settles
        uint256 id = _createPool(TARGET, DURATION);

        _contribute(alice, id, amountA);
        if (amountA >= TARGET) {
            // Already settled by the first contribution.
            assertEq(_bal(vendor), amountA);
            return;
        }
        _contribute(bob, id, amountB);

        assertTrue(pool.getPool(id).settled);
        assertEq(_bal(vendor), amountA + amountB);
        assertEq(_bal(address(pool)), 0);
    }
}

/*//////////////////////////////////////////////////////////////
                        ReversibleTransfer
//////////////////////////////////////////////////////////////*/

contract ReversibleTransferTest is SplitVaultFixture {
    uint256 internal constant WINDOW = 600;
    uint256 internal constant AMOUNT = 50e6;

    function _initiate(address from, address to, uint256 amount, uint256 window) internal returns (uint256 id) {
        vm.prank(from);
        id = rev.initiateTransfer(to, amount, window, "Dinner split");
    }

    function _cancel(address who, uint256 id) internal {
        vm.prank(who);
        rev.cancelTransfer(id);
    }

    function _finalize(address who, uint256 id) internal {
        vm.prank(who);
        rev.finalizeTransfer(id);
    }

    // ---------------------------------------------------------------- constructor / initiation

    function test_constructor_revertsOnZeroToken() public {
        vm.expectRevert(ReversibleTransfer.InvalidToken.selector);
        new ReversibleTransfer(IERC20(address(0)));
    }

    function test_initiate_escrowsFundsAndEmitsEvent() public {
        vm.expectEmit(true, true, true, true, address(rev));
        emit ReversibleTransfer.TransferInitiated(1, alice, bob, AMOUNT, "Dinner split", T0, T0 + WINDOW);
        uint256 id = _initiate(alice, bob, AMOUNT, WINDOW);

        assertEq(id, 1);
        assertEq(rev.transferCount(), 1);
        assertEq(_bal(alice), START_BALANCE - AMOUNT);
        assertEq(_bal(address(rev)), AMOUNT, "funds are held in escrow");
        assertEq(_bal(bob), START_BALANCE, "recipient has not been paid yet");

        ReversibleTransfer.Transfer memory t = rev.getTransfer(id);
        assertEq(t.id, 1);
        assertEq(t.sender, alice);
        assertEq(t.recipient, bob);
        assertEq(t.amount, AMOUNT);
        assertEq(t.note, "Dinner split");
        assertEq(t.createdAt, T0);
        assertEq(t.unlockTime, T0 + WINDOW);
        assertEq(t.status, rev.STATUS_PENDING());
        assertEq(t.status, 0);
    }

    function test_initiate_clampsUndoWindowToBounds() public {
        uint256 tooShort = _initiate(alice, bob, 1e6, 0);
        assertEq(rev.getTransfer(tooShort).unlockTime, T0 + 60);

        uint256 justBelowMin = _initiate(alice, bob, 1e6, 59);
        assertEq(rev.getTransfer(justBelowMin).unlockTime, T0 + 60);

        uint256 exactMin = _initiate(alice, bob, 1e6, 60);
        assertEq(rev.getTransfer(exactMin).unlockTime, T0 + 60);

        uint256 exactMax = _initiate(alice, bob, 1e6, 86_400);
        assertEq(rev.getTransfer(exactMax).unlockTime, T0 + 86_400);

        uint256 justAboveMax = _initiate(alice, bob, 1e6, 86_401);
        assertEq(rev.getTransfer(justAboveMax).unlockTime, T0 + 86_400);

        uint256 absurd = _initiate(alice, bob, 1e6, type(uint256).max);
        assertEq(rev.getTransfer(absurd).unlockTime, T0 + 86_400);
    }

    function testFuzz_initiate_undoWindowAlwaysClamped(uint256 window) public {
        uint256 id = _initiate(alice, bob, 1e6, window);
        uint256 applied = rev.getTransfer(id).unlockTime - T0;
        assertGe(applied, 60);
        assertLe(applied, 86_400);
        if (window >= 60 && window <= 86_400) assertEq(applied, window);
    }

    function test_initiate_validatesInputs() public {
        vm.startPrank(alice);

        vm.expectRevert(ReversibleTransfer.InvalidRecipient.selector);
        rev.initiateTransfer(address(0), AMOUNT, WINDOW, "");

        vm.expectRevert(ReversibleTransfer.InvalidRecipient.selector);
        rev.initiateTransfer(alice, AMOUNT, WINDOW, ""); // self

        vm.expectRevert(ReversibleTransfer.InvalidRecipient.selector);
        rev.initiateTransfer(address(rev), AMOUNT, WINDOW, "");

        vm.expectRevert(ReversibleTransfer.ZeroAmount.selector);
        rev.initiateTransfer(bob, 0, WINDOW, "");

        vm.expectRevert(abi.encodeWithSelector(ReversibleTransfer.NoteTooLong.selector, 281, 280));
        rev.initiateTransfer(bob, AMOUNT, WINDOW, string(new bytes(281)));

        vm.stopPrank();
        assertEq(rev.transferCount(), 0);
        assertEq(_bal(alice), START_BALANCE, "failed calls move no funds");
    }

    function test_initiate_acceptsEmptyAndMaxLengthNotes() public {
        vm.startPrank(alice);
        rev.initiateTransfer(bob, 1e6, WINDOW, "");
        rev.initiateTransfer(bob, 1e6, WINDOW, string(new bytes(280)));
        vm.stopPrank();
        assertEq(rev.transferCount(), 2);
    }

    function test_initiate_revertsWithoutAllowanceOrBalance() public {
        vm.expectPartialRevert(ERC20_INSUFFICIENT_ALLOWANCE);
        _initiate(dave, bob, AMOUNT, WINDOW);

        vm.expectPartialRevert(ERC20_INSUFFICIENT_BALANCE);
        _initiate(alice, bob, START_BALANCE + 1, WINDOW);

        assertEq(rev.transferCount(), 0);
    }

    // ---------------------------------------------------------------- undo path

    function test_undoPath_senderCancelsWithinWindow_getsFullRefund_recipientCannotFinalize() public {
        uint256 id = _initiate(alice, bob, AMOUNT, WINDOW);

        vm.warp(T0 + 120);

        vm.expectEmit(true, true, true, true, address(rev));
        emit ReversibleTransfer.TransferCancelled(id, alice, bob, AMOUNT, T0 + 120);
        _cancel(alice, id);

        assertEq(_bal(alice), START_BALANCE, "sender is made whole");
        assertEq(_bal(bob), START_BALANCE, "recipient received nothing");
        assertEq(_bal(address(rev)), 0, "escrow drained");
        assertEq(rev.getTransfer(id).status, rev.STATUS_CANCELLED());
        assertEq(rev.getTransfer(id).status, 2);

        bytes memory cancelled = abi.encodeWithSelector(ReversibleTransfer.NotPending.selector, id, 2);

        // Recipient cannot finalize right after the cancel...
        vm.expectRevert(cancelled);
        _finalize(bob, id);

        // ...nor once the original window would have elapsed.
        vm.warp(T0 + WINDOW + 1);
        vm.expectRevert(cancelled);
        _finalize(bob, id);

        // Early release and a second cancel are dead too.
        vm.expectRevert(cancelled);
        vm.prank(alice);
        rev.confirmImmediate(id);
        vm.expectRevert(cancelled);
        _cancel(alice, id);

        assertEq(_bal(bob), START_BALANCE, "still nothing for the recipient");
    }

    function test_cancel_lastSecondOfWindowStillWorks() public {
        uint256 id = _initiate(alice, bob, AMOUNT, WINDOW);
        vm.warp(T0 + WINDOW - 1);
        _cancel(alice, id);
        assertEq(_bal(alice), START_BALANCE);
    }

    function test_cancel_revertsOnceWindowHasClosed() public {
        uint256 id = _initiate(alice, bob, AMOUNT, WINDOW);
        vm.warp(T0 + WINDOW); // unlockTime itself is already closed for undo
        vm.expectRevert(abi.encodeWithSelector(ReversibleTransfer.UndoWindowClosed.selector, id, T0 + WINDOW));
        _cancel(alice, id);
        assertEq(rev.getTransfer(id).status, 0, "still pending");
    }

    function test_cancel_onlySender() public {
        uint256 id = _initiate(alice, bob, AMOUNT, WINDOW);

        vm.expectRevert(ReversibleTransfer.Unauthorized.selector);
        _cancel(bob, id); // the recipient

        vm.expectRevert(ReversibleTransfer.Unauthorized.selector);
        _cancel(mallory, id);

        assertEq(_bal(address(rev)), AMOUNT);
    }

    // ---------------------------------------------------------------- finalize path

    function test_finalizePath_afterWindow_recipientReceives_senderCanNoLongerCancel() public {
        uint256 id = _initiate(alice, bob, AMOUNT, WINDOW);

        vm.warp(T0 + WINDOW + 1); // time warps past 600s

        vm.expectEmit(true, true, true, true, address(rev));
        emit ReversibleTransfer.TransferFinalized(id, alice, bob, AMOUNT, bob, false, T0 + WINDOW + 1);
        _finalize(bob, id);

        assertEq(_bal(bob), START_BALANCE + AMOUNT, "recipient receives the USDC");
        assertEq(_bal(alice), START_BALANCE - AMOUNT);
        assertEq(_bal(address(rev)), 0);
        assertEq(rev.getTransfer(id).status, rev.STATUS_FINALIZED());
        assertEq(rev.getTransfer(id).status, 1);

        bytes memory finalized = abi.encodeWithSelector(ReversibleTransfer.NotPending.selector, id, 1);

        vm.expectRevert(finalized);
        _cancel(alice, id); // sender can no longer cancel

        vm.expectRevert(finalized);
        _finalize(bob, id); // no double payout

        vm.expectRevert(finalized);
        vm.prank(alice);
        rev.confirmImmediate(id);

        assertEq(_bal(bob), START_BALANCE + AMOUNT, "balances unchanged by the failed calls");
    }

    function test_finalize_revertsBeforeUnlock_succeedsExactlyAtUnlock() public {
        uint256 id = _initiate(alice, bob, AMOUNT, WINDOW);

        vm.warp(T0 + WINDOW - 1);
        vm.expectRevert(abi.encodeWithSelector(ReversibleTransfer.UndoWindowStillOpen.selector, id, T0 + WINDOW));
        _finalize(bob, id);

        vm.warp(T0 + WINDOW);
        _finalize(bob, id);
        assertEq(_bal(bob), START_BALANCE + AMOUNT);
    }

    function test_finalize_anyoneCanRelay_fundsStillGoToRecipient() public {
        uint256 id = _initiate(alice, bob, AMOUNT, WINDOW);
        vm.warp(T0 + WINDOW);

        uint256 relayerBefore = _bal(mallory);
        _finalize(mallory, id);

        assertEq(_bal(bob), START_BALANCE + AMOUNT);
        assertEq(_bal(mallory), relayerBefore, "relayer gains nothing");
    }

    // ---------------------------------------------------------------- confirmImmediate

    function test_confirmImmediate_senderReleasesEarly() public {
        uint256 id = _initiate(alice, bob, AMOUNT, WINDOW);

        vm.warp(T0 + 10);
        vm.expectEmit(true, true, true, true, address(rev));
        emit ReversibleTransfer.TransferFinalized(id, alice, bob, AMOUNT, alice, true, T0 + 10);
        vm.prank(alice);
        rev.confirmImmediate(id);

        assertEq(_bal(bob), START_BALANCE + AMOUNT);
        assertEq(_bal(address(rev)), 0);
        assertEq(rev.getTransfer(id).status, 1);
    }

    function test_confirmImmediate_afterUnlockIsNotFlaggedEarly() public {
        uint256 id = _initiate(alice, bob, AMOUNT, WINDOW);

        vm.warp(T0 + WINDOW + 5);
        vm.expectEmit(true, true, true, true, address(rev));
        emit ReversibleTransfer.TransferFinalized(id, alice, bob, AMOUNT, alice, false, T0 + WINDOW + 5);
        vm.prank(alice);
        rev.confirmImmediate(id);
    }

    function test_confirmImmediate_onlySender() public {
        uint256 id = _initiate(alice, bob, AMOUNT, WINDOW);

        vm.expectRevert(ReversibleTransfer.Unauthorized.selector);
        vm.prank(bob); // the recipient cannot release their own payment early
        rev.confirmImmediate(id);

        vm.expectRevert(ReversibleTransfer.Unauthorized.selector);
        vm.prank(mallory);
        rev.confirmImmediate(id);

        assertEq(_bal(address(rev)), AMOUNT);
    }

    // ---------------------------------------------------------------- misc

    function test_unknownIdsRevert() public {
        bytes memory zero = abi.encodeWithSelector(ReversibleTransfer.TransferNotFound.selector, 0);
        bytes memory missing = abi.encodeWithSelector(ReversibleTransfer.TransferNotFound.selector, 5);

        vm.expectRevert(zero);
        rev.getTransfer(0);
        vm.expectRevert(missing);
        rev.getTransfer(5);
        vm.expectRevert(missing);
        _cancel(alice, 5);
        vm.expectRevert(missing);
        _finalize(alice, 5);
        vm.expectRevert(missing);
        vm.prank(alice);
        rev.confirmImmediate(5);
    }

    function test_transfers_areIndependent() public {
        uint256 first = _initiate(alice, bob, 10e6, WINDOW);
        uint256 second = _initiate(alice, carol, 20e6, WINDOW);

        _cancel(alice, first);
        vm.warp(T0 + WINDOW);
        _finalize(carol, second);

        assertEq(_bal(bob), START_BALANCE);
        assertEq(_bal(carol), START_BALANCE + 20e6);
        assertEq(_bal(alice), START_BALANCE - 20e6);
        assertEq(_bal(address(rev)), 0);
    }

    /// @dev Every initiated transfer ends as either a full refund or a full payout; escrow never leaks.
    function testFuzz_escrowConservation(uint256 amount, bool cancel) public {
        amount = bound(amount, 1, START_BALANCE);
        uint256 id = _initiate(alice, bob, amount, WINDOW);
        assertEq(_bal(address(rev)), amount);

        if (cancel) {
            _cancel(alice, id);
            assertEq(_bal(alice), START_BALANCE);
        } else {
            vm.warp(T0 + WINDOW);
            _finalize(bob, id);
            assertEq(_bal(bob), START_BALANCE + amount);
        }
        assertEq(_bal(address(rev)), 0);
    }
}

/*//////////////////////////////////////////////////////////////
                        RecurringAllowance
//////////////////////////////////////////////////////////////*/

contract RecurringAllowanceTest is SplitVaultFixture {
    uint256 internal constant CAP = 30e6;
    uint256 internal constant PERIOD = 30 days;

    /// alice (payer) authorises bob (payee).
    function _createMandate(uint256 cap, uint256 period) internal returns (uint256 id) {
        vm.prank(alice);
        id = rec.createMandate(bob, "Gym membership", cap, period);
    }

    function _charge(address who, uint256 id, uint256 amount) internal {
        vm.prank(who);
        rec.executeCharge(id, amount);
    }

    function _revoke(address who, uint256 id) internal {
        vm.prank(who);
        rec.revokeMandate(id);
    }

    // ---------------------------------------------------------------- constructor / creation

    function test_constructor_revertsOnZeroToken() public {
        vm.expectRevert(RecurringAllowance.InvalidToken.selector);
        new RecurringAllowance(IERC20(address(0)));
    }

    function test_createMandate_storesMandateAndEmitsEvent() public {
        vm.expectEmit(true, true, true, true, address(rec));
        emit RecurringAllowance.MandateCreated(1, alice, bob, "Gym membership", CAP, PERIOD, T0);
        uint256 id = _createMandate(CAP, PERIOD);

        assertEq(id, 1);
        assertEq(rec.mandateCount(), 1);

        RecurringAllowance.Mandate memory m = rec.getMandate(id);
        assertEq(m.id, 1);
        assertEq(m.payer, alice);
        assertEq(m.payee, bob);
        assertEq(m.label, "Gym membership");
        assertEq(m.maxAmountPerPeriod, CAP);
        assertEq(m.periodSeconds, PERIOD);
        assertEq(m.lastChargedAt, 0);
        assertEq(m.totalCharged, 0);
        assertTrue(m.active);

        assertEq(rec.nextChargeAt(id), 0, "never charged -> chargeable immediately");
        assertEq(_createMandate(CAP, PERIOD), 2, "ids are sequential");
    }

    function test_createMandate_validatesInputs() public {
        vm.startPrank(alice);

        vm.expectRevert(RecurringAllowance.InvalidPayee.selector);
        rec.createMandate(address(0), "x", CAP, PERIOD);

        vm.expectRevert(RecurringAllowance.InvalidPayee.selector);
        rec.createMandate(alice, "x", CAP, PERIOD); // self

        vm.expectRevert(RecurringAllowance.InvalidPayee.selector);
        rec.createMandate(address(rec), "x", CAP, PERIOD);

        vm.expectRevert(RecurringAllowance.InvalidMaxAmount.selector);
        rec.createMandate(bob, "x", 0, PERIOD);

        vm.expectRevert(abi.encodeWithSelector(RecurringAllowance.InvalidPeriod.selector, 0, 365 days));
        rec.createMandate(bob, "x", CAP, 0);

        vm.expectRevert(abi.encodeWithSelector(RecurringAllowance.InvalidPeriod.selector, 365 days + 1, 365 days));
        rec.createMandate(bob, "x", CAP, 365 days + 1);

        vm.expectRevert(abi.encodeWithSelector(RecurringAllowance.LabelTooLong.selector, 101, 100));
        rec.createMandate(bob, string(new bytes(101)), CAP, PERIOD);

        vm.stopPrank();
        assertEq(rec.mandateCount(), 0);
    }

    function test_createMandate_acceptsBoundaryValues() public {
        vm.startPrank(alice);
        rec.createMandate(bob, "", 1, 1);
        rec.createMandate(bob, string(new bytes(100)), type(uint128).max, 365 days);
        vm.stopPrank();
        assertEq(rec.mandateCount(), 2);
    }

    // ---------------------------------------------------------------- charge & period lock

    function test_chargeAndPeriodLock_firstChargeSucceeds_secondInSamePeriodReverts() public {
        uint256 id = _createMandate(CAP, PERIOD);

        // First charge is allowed immediately after creation.
        vm.expectEmit(true, true, true, true, address(rec));
        emit RecurringAllowance.MandateCharged(id, alice, bob, CAP, CAP, T0, T0 + PERIOD);
        _charge(bob, id, CAP);

        assertEq(_bal(bob), START_BALANCE + CAP);
        assertEq(_bal(alice), START_BALANCE - CAP);
        assertEq(_bal(address(rec)), 0, "the mandate contract never holds funds");

        RecurringAllowance.Mandate memory m = rec.getMandate(id);
        assertEq(m.lastChargedAt, T0);
        assertEq(m.totalCharged, CAP);
        assertEq(rec.nextChargeAt(id), T0 + PERIOD);

        bytes memory locked = abi.encodeWithSelector(RecurringAllowance.PeriodNotElapsed.selector, id, T0 + PERIOD);

        // Immediately again: same period -> reverts.
        vm.expectRevert(locked);
        _charge(bob, id, 1e6);

        // Even a tiny charge is blocked until the period elapses.
        vm.warp(T0 + PERIOD - 1);
        vm.expectRevert(locked);
        _charge(bob, id, 1);

        assertEq(rec.getMandate(id).totalCharged, CAP, "failed charges change nothing");
        assertEq(_bal(alice), START_BALANCE - CAP);
    }

    function test_charge_nextPeriodUnlocksAndAccumulates() public {
        uint256 id = _createMandate(CAP, PERIOD);

        _charge(bob, id, CAP);

        vm.warp(T0 + PERIOD); // exactly at the boundary
        _charge(bob, id, 12e6);

        vm.warp(T0 + PERIOD + PERIOD + 1);
        _charge(bob, id, CAP);

        RecurringAllowance.Mandate memory m = rec.getMandate(id);
        assertEq(m.totalCharged, CAP + 12e6 + CAP);
        assertEq(m.lastChargedAt, T0 + 2 * PERIOD + 1);
        assertEq(_bal(bob), START_BALANCE + m.totalCharged);
        assertEq(_bal(alice), START_BALANCE - m.totalCharged);
    }

    function test_charge_partialChargeStillConsumesThePeriod() public {
        uint256 id = _createMandate(CAP, PERIOD);
        _charge(bob, id, 10e6);

        vm.expectRevert(abi.encodeWithSelector(RecurringAllowance.PeriodNotElapsed.selector, id, T0 + PERIOD));
        _charge(bob, id, 20e6);
    }

    function test_charge_firstChargeWorksEvenAtTinyTimestamps() public {
        vm.warp(1);
        uint256 id = _createMandate(CAP, PERIOD);
        _charge(bob, id, CAP);
        assertEq(rec.getMandate(id).lastChargedAt, 1);
    }

    function test_charge_enforcesPerPeriodCapAndNonZeroAmount() public {
        uint256 id = _createMandate(CAP, PERIOD);

        vm.expectRevert(abi.encodeWithSelector(RecurringAllowance.AmountExceedsMax.selector, CAP + 1, CAP));
        _charge(bob, id, CAP + 1);

        vm.expectRevert(RecurringAllowance.ZeroAmount.selector);
        _charge(bob, id, 0);

        assertEq(rec.getMandate(id).lastChargedAt, 0, "rejected charges do not start the period");
        _charge(bob, id, CAP); // the exact cap is fine
    }

    function test_charge_onlyPayee() public {
        uint256 id = _createMandate(CAP, PERIOD);

        vm.expectRevert(RecurringAllowance.Unauthorized.selector);
        _charge(alice, id, 1e6); // the payer cannot self-charge

        vm.expectRevert(RecurringAllowance.Unauthorized.selector);
        _charge(mallory, id, 1e6);

        assertEq(_bal(alice), START_BALANCE);
    }

    function test_charge_revertsAtomicallyWithoutAllowanceOrBalance() public {
        // dave has funds but never approved the mandate contract.
        vm.prank(dave);
        uint256 noAllowance = rec.createMandate(bob, "No allowance", CAP, PERIOD);
        vm.expectPartialRevert(ERC20_INSUFFICIENT_ALLOWANCE);
        _charge(bob, noAllowance, CAP);
        assertEq(rec.getMandate(noAllowance).lastChargedAt, 0, "state rolled back");
        assertEq(rec.getMandate(noAllowance).totalCharged, 0);

        // A payer who approved but spent their money elsewhere.
        address broke = makeAddr("broke");
        usdc.mintTo(broke, 1e6);
        vm.startPrank(broke);
        usdc.approve(address(rec), type(uint256).max);
        uint256 noBalance = rec.createMandate(bob, "No balance", CAP, PERIOD);
        vm.stopPrank();
        vm.expectPartialRevert(ERC20_INSUFFICIENT_BALANCE);
        _charge(bob, noBalance, CAP);
    }

    function test_charge_respectsTheTokenAllowanceTheUserGranted() public {
        address saver = makeAddr("saver");
        usdc.mintTo(saver, 100e6);
        vm.startPrank(saver);
        usdc.approve(address(rec), 40e6); // only enough for 40 USDC total
        uint256 id = rec.createMandate(bob, "Capped by allowance", CAP, PERIOD);
        vm.stopPrank();

        _charge(bob, id, CAP);
        vm.warp(T0 + PERIOD);
        vm.expectPartialRevert(ERC20_INSUFFICIENT_ALLOWANCE);
        _charge(bob, id, CAP); // 10 USDC of allowance left, 30 requested
        _charge(bob, id, 10e6);
    }

    // ---------------------------------------------------------------- kill switch

    function test_killSwitch_payerRevokes_chargeAfterPeriodRevertsCleanly() public {
        uint256 id = _createMandate(CAP, PERIOD);
        _charge(bob, id, CAP);

        vm.warp(T0 + 10 days);
        vm.expectEmit(true, true, true, true, address(rec));
        emit RecurringAllowance.MandateRevoked(id, alice, bob, CAP, T0 + 10 days);
        _revoke(alice, id);

        assertFalse(rec.getMandate(id).active);
        assertEq(rec.getMandate(id).totalCharged, CAP, "history is preserved");

        // The period has elapsed, so only the revocation stands in the way.
        vm.warp(T0 + PERIOD + 1);
        vm.expectRevert(abi.encodeWithSelector(RecurringAllowance.MandateNotActive.selector, id));
        _charge(bob, id, CAP);

        assertEq(_bal(alice), START_BALANCE - CAP, "no further funds leave the payer");
        assertEq(_bal(bob), START_BALANCE + CAP);
    }

    function test_killSwitch_revokeBeforeFirstChargeBlocksAllCharges() public {
        uint256 id = _createMandate(CAP, PERIOD);
        _revoke(alice, id);

        vm.expectRevert(abi.encodeWithSelector(RecurringAllowance.MandateNotActive.selector, id));
        _charge(bob, id, 1e6);
        assertEq(_bal(alice), START_BALANCE);
    }

    function test_killSwitch_onlyPayerCanRevoke() public {
        uint256 id = _createMandate(CAP, PERIOD);

        vm.expectRevert(RecurringAllowance.Unauthorized.selector);
        _revoke(bob, id); // the payee cannot cancel their own mandate

        vm.expectRevert(RecurringAllowance.Unauthorized.selector);
        _revoke(mallory, id);

        assertTrue(rec.getMandate(id).active);
    }

    function test_killSwitch_cannotRevokeTwice() public {
        uint256 id = _createMandate(CAP, PERIOD);
        _revoke(alice, id);
        vm.expectRevert(abi.encodeWithSelector(RecurringAllowance.MandateNotActive.selector, id));
        _revoke(alice, id);
    }

    function test_killSwitch_revokingOneMandateLeavesOthersUntouched() public {
        uint256 first = _createMandate(CAP, PERIOD);
        uint256 second = _createMandate(CAP, PERIOD);
        _revoke(alice, first);

        _charge(bob, second, CAP);
        assertEq(rec.getMandate(second).totalCharged, CAP);
        assertTrue(rec.getMandate(second).active);
    }

    // ---------------------------------------------------------------- misc

    function test_unknownIdsRevert() public {
        bytes memory zero = abi.encodeWithSelector(RecurringAllowance.MandateNotFound.selector, 0);
        bytes memory missing = abi.encodeWithSelector(RecurringAllowance.MandateNotFound.selector, 9);

        vm.expectRevert(zero);
        rec.getMandate(0);
        vm.expectRevert(missing);
        rec.getMandate(9);
        vm.expectRevert(missing);
        rec.nextChargeAt(9);
        vm.expectRevert(missing);
        _charge(bob, 9, 1e6);
        vm.expectRevert(missing);
        _revoke(alice, 9);
    }

    /// @dev For any amount: <= cap and > 0 succeeds, otherwise it reverts; the payer never loses more than the cap.
    function testFuzz_charge_neverExceedsCap(uint256 amount) public {
        uint256 id = _createMandate(CAP, PERIOD);

        if (amount == 0) {
            vm.expectRevert(RecurringAllowance.ZeroAmount.selector);
            _charge(bob, id, amount);
        } else if (amount > CAP) {
            vm.expectRevert(abi.encodeWithSelector(RecurringAllowance.AmountExceedsMax.selector, amount, CAP));
            _charge(bob, id, amount);
        } else {
            _charge(bob, id, amount);
            assertEq(_bal(alice), START_BALANCE - amount);
            assertEq(_bal(bob), START_BALANCE + amount);
        }
        assertLe(START_BALANCE - _bal(alice), CAP);
    }

    /// @dev Across any number of periods, at most one charge lands per period.
    function testFuzz_atMostOneChargePerPeriod(uint8 attempts) public {
        uint256 id = _createMandate(CAP, PERIOD);
        uint256 charges;

        for (uint256 i = 0; i < attempts; i++) {
            vm.warp(T0 + (i * PERIOD) / 2); // two attempts per period
            vm.prank(bob);
            try rec.executeCharge(id, 1e6) {
                charges++;
            } catch {}
        }

        // Attempts land at t = 0, P/2, P, 3P/2 ... and a charge succeeds only when a full period has passed.
        uint256 expected = attempts == 0 ? 0 : ((attempts - 1) / 2) + 1;
        assertEq(charges, expected);
        assertEq(rec.getMandate(id).totalCharged, charges * 1e6);
    }
}

/*//////////////////////////////////////////////////////////////
                         DEPLOY SCRIPT
//////////////////////////////////////////////////////////////*/

contract DeploySplitVaultScriptTest is Test {
    function test_run_deploysAndWiresAllContractsToDemoUSDC() public {
        DeploySplitVault deployer = new DeploySplitVault();
        (DemoUSDC usdc, GroupPoolEscrow pool, ReversibleTransfer reversible, RecurringAllowance recurring) =
            deployer.run();

        assertGt(address(usdc).code.length, 0);
        assertGt(address(pool).code.length, 0);
        assertGt(address(reversible).code.length, 0);
        assertGt(address(recurring).code.length, 0);

        assertEq(usdc.decimals(), 6);
        assertEq(address(pool.usdc()), address(usdc));
        assertEq(address(reversible.usdc()), address(usdc));
        assertEq(address(recurring.usdc()), address(usdc));

        // All four are distinct deployments.
        assertTrue(address(usdc) != address(pool));
        assertTrue(address(pool) != address(reversible));
        assertTrue(address(reversible) != address(recurring));
    }
}
