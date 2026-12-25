// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {DemoUSDC} from "../src/DemoUSDC.sol";
import {GroupPoolEscrow} from "../src/GroupPoolEscrow.sol";
import {ReversibleTransfer} from "../src/ReversibleTransfer.sol";
import {RecurringAllowance} from "../src/RecurringAllowance.sol";

/*//////////////////////////////////////////////////////////////
                      MALICIOUS & MOCK TOKENS
//////////////////////////////////////////////////////////////*/

/// @dev ERC-20 token that attempts reentrancy during `transfer` and `transferFrom`.
contract ReentrantMockUSDC is ERC20 {
    address public target;
    bytes public attackCalldata;
    bool public armed;
    bool public lastAttackSucceeded;
    bytes public lastAttackRevert;

    constructor() ERC20("Reentrant Mock USDC", "rUSDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function armAttack(address _target, bytes calldata _calldata) external {
        target = _target;
        attackCalldata = _calldata;
        armed = true;
        lastAttackSucceeded = false;
        lastAttackRevert = "";
    }

    function transfer(address to, uint256 value) public override returns (bool) {
        bool ok = super.transfer(to, value);
        _maybeAttack();
        return ok;
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        bool ok = super.transferFrom(from, to, value);
        _maybeAttack();
        return ok;
    }

    function _maybeAttack() internal {
        if (!armed) return;
        armed = false;
        (bool ok, bytes memory ret) = target.call(attackCalldata);
        lastAttackSucceeded = ok;
        lastAttackRevert = ret;
    }
}

/// @dev ERC-20 that returns `false` instead of reverting on failure (non-standard token).
contract FalseReturnToken is ERC20 {
    bool public forceFalse;

    constructor() ERC20("False Return Token", "FRT") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setForceFalse(bool v) external {
        forceFalse = v;
    }

    function transfer(address to, uint256 value) public override returns (bool) {
        if (forceFalse) return false;
        return super.transfer(to, value);
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        if (forceFalse) return false;
        return super.transferFrom(from, to, value);
    }
}

/*//////////////////////////////////////////////////////////////
                  SUPPLEMENTARY UNIT & SECURITY TESTS
//////////////////////////////////////////////////////////////*/

contract SplitVaultAuditSecurityTest is Test {
    uint256 internal constant T0 = 1_700_000_000;

    DemoUSDC internal usdc;
    GroupPoolEscrow internal pool;
    ReversibleTransfer internal rev;
    RecurringAllowance internal rec;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal vendor = makeAddr("vendor");

    function setUp() public {
        vm.warp(T0);
        usdc = new DemoUSDC();
        pool = new GroupPoolEscrow(IERC20(address(usdc)));
        rev = new ReversibleTransfer(IERC20(address(usdc)));
        rec = new RecurringAllowance(IERC20(address(usdc)));
    }

    // ---------------- DemoUSDC: supply, ERC20 transfer/allowance, zero-address ----------------

    function test_demoUSDC_initialSupplyIsZero_andAccountingMatches() public {
        assertEq(usdc.totalSupply(), 0);

        vm.prank(alice);
        usdc.faucet();
        assertEq(usdc.totalSupply(), 100e6);

        usdc.mintTo(bob, 2_500e6);
        assertEq(usdc.totalSupply(), 2_600e6);

        vm.prank(alice);
        assertTrue(usdc.transfer(carol, 25e6));
        assertEq(usdc.balanceOf(alice), 75e6);
        assertEq(usdc.balanceOf(carol), 25e6);
        assertEq(usdc.totalSupply(), 2_600e6);
    }

    function test_demoUSDC_erc20ZeroAddressAndInsufficientBalanceAndAllowance() public {
        usdc.mintTo(alice, 50e6);

        vm.startPrank(alice);
        // Transfer to address(0) reverts in OZ ERC20
        vm.expectRevert();
        usdc.transfer(address(0), 1e6);

        // Approve address(0) reverts in OZ ERC20
        vm.expectRevert();
        usdc.approve(address(0), 10e6);

        // Insufficient balance
        vm.expectRevert();
        usdc.transfer(bob, 51e6);

        // Allowance + transferFrom
        usdc.approve(bob, 30e6);
        vm.stopPrank();

        vm.startPrank(bob);
        vm.expectRevert();
        usdc.transferFrom(alice, bob, 31e6);

        assertTrue(usdc.transferFrom(alice, carol, 20e6));
        assertEq(usdc.allowance(alice, bob), 10e6);
        assertEq(usdc.balanceOf(alice), 30e6);
        assertEq(usdc.balanceOf(carol), 20e6);
        vm.stopPrank();
    }

    // ---------------- GroupPoolEscrow: expectedParticipants & malicious token ----------------

    function test_groupPool_expectedParticipantsIsInformationalOnly() public {
        // Pool expects 5 participants, yet 1 contributor paying 100% settles it immediately.
        vm.prank(alice);
        uint256 id1 = pool.createPool("Solo settle", vendor, 100e6, 5, 1 days);
        usdc.mintTo(bob, 100e6);
        vm.prank(bob);
        usdc.approve(address(pool), 100e6);
        vm.prank(bob);
        pool.contribute(id1, 100e6);

        GroupPoolEscrow.Pool memory p1 = pool.getPool(id1);
        assertTrue(p1.settled);
        assertEq(p1.participantCount, 1);
        assertEq(p1.expectedParticipants, 5);
        assertEq(usdc.balanceOf(vendor), 100e6);

        // Pool expects 1 participant, yet 3 distinct participants can contribute.
        vm.prank(alice);
        uint256 id2 = pool.createPool("Many contributors", vendor, 90e6, 1, 1 days);
        address[3] memory users = [alice, bob, carol];
        for (uint256 i = 0; i < 3; i++) {
            usdc.mintTo(users[i], 30e6);
            vm.startPrank(users[i]);
            usdc.approve(address(pool), 30e6);
            pool.contribute(id2, 30e6);
            vm.stopPrank();
        }
        assertEq(pool.getPool(id2).participantCount, 3);
        assertEq(usdc.balanceOf(vendor), 190e6);
    }

    function test_groupPool_reentrancyBlockedOnContributeAndClaimRefund() public {
        ReentrantMockUSDC rToken = new ReentrantMockUSDC();
        GroupPoolEscrow rPool = new GroupPoolEscrow(IERC20(address(rToken)));

        rToken.mint(alice, 500e6);
        vm.prank(alice);
        rToken.approve(address(rPool), type(uint256).max);

        vm.prank(alice);
        uint256 id = rPool.createPool("Reentrant pool", vendor, 200e6, 2, 1 days);

        // Arm reentrant contribute during safeTransferFrom
        rToken.armAttack(address(rPool), abi.encodeCall(GroupPoolEscrow.contribute, (id, 50e6)));
        vm.prank(alice);
        rPool.contribute(id, 50e6);

        assertFalse(rToken.lastAttackSucceeded(), "reentrant contribute must fail");
        assertEq(rPool.getPool(id).totalDeposited, 50e6);

        // Cancel and arm reentrant claimRefund during safeTransfer
        vm.prank(alice);
        rPool.cancelPool(id);
        rToken.armAttack(address(rPool), abi.encodeCall(GroupPoolEscrow.claimRefund, (id)));
        vm.prank(alice);
        rPool.claimRefund(id);

        assertFalse(rToken.lastAttackSucceeded(), "reentrant claimRefund must fail");
        assertEq(rToken.balanceOf(alice), 500e6);
        assertEq(rToken.balanceOf(address(rPool)), 0);
    }

    function test_groupPool_falseReturnTokenRevertsSafely() public {
        FalseReturnToken fToken = new FalseReturnToken();
        GroupPoolEscrow fPool = new GroupPoolEscrow(IERC20(address(fToken)));

        fToken.mint(alice, 100e6);
        vm.prank(alice);
        fToken.approve(address(fPool), 100e6);
        vm.prank(alice);
        uint256 id = fPool.createPool("FRT", vendor, 100e6, 1, 1 days);

        fToken.setForceFalse(true);
        vm.expectRevert();
        vm.prank(alice);
        fPool.contribute(id, 50e6);
        assertEq(fPool.getPool(id).totalDeposited, 0);
    }

    // ---------------- ReversibleTransfer: reentrancy & edge cases ----------------

    function test_reversibleTransfer_reentrancyBlockedOnCancelAndFinalize() public {
        ReentrantMockUSDC rToken = new ReentrantMockUSDC();
        ReversibleTransfer rRev = new ReversibleTransfer(IERC20(address(rToken)));

        rToken.mint(alice, 200e6);
        vm.prank(alice);
        rToken.approve(address(rRev), type(uint256).max);

        vm.prank(alice);
        uint256 id1 = rRev.initiateTransfer(bob, 50e6, 600, "test1");
        rToken.armAttack(address(rRev), abi.encodeCall(ReversibleTransfer.cancelTransfer, (id1)));
        vm.prank(alice);
        rRev.cancelTransfer(id1);
        assertFalse(rToken.lastAttackSucceeded(), "reentrant cancel must fail");
        assertEq(rToken.balanceOf(alice), 200e6);

        vm.prank(alice);
        uint256 id2 = rRev.initiateTransfer(bob, 50e6, 600, "test2");
        vm.warp(T0 + 600);
        rToken.armAttack(address(rRev), abi.encodeCall(ReversibleTransfer.finalizeTransfer, (id2)));
        rRev.finalizeTransfer(id2);
        assertFalse(rToken.lastAttackSucceeded(), "reentrant finalize must fail");
        assertEq(rToken.balanceOf(bob), 50e6);
        assertEq(rToken.balanceOf(address(rRev)), 0);
    }

    // ---------------- RecurringAllowance: reentrancy & multi-mandate ----------------

    function test_recurringAllowance_reentrancyBlockedOnExecuteCharge() public {
        ReentrantMockUSDC rToken = new ReentrantMockUSDC();
        RecurringAllowance rRec = new RecurringAllowance(IERC20(address(rToken)));

        rToken.mint(alice, 200e6);
        vm.prank(alice);
        rToken.approve(address(rRec), type(uint256).max);

        vm.prank(alice);
        uint256 id = rRec.createMandate(bob, "Sub", 25e6, 60);

        rToken.armAttack(address(rRec), abi.encodeCall(RecurringAllowance.executeCharge, (id, 25e6)));
        vm.prank(bob);
        rRec.executeCharge(id, 25e6);

        assertFalse(rToken.lastAttackSucceeded(), "reentrant executeCharge must fail");
        assertEq(rToken.balanceOf(bob), 25e6);
        assertEq(rRec.getMandate(id).totalCharged, 25e6);
    }

    // ---------------- Extended Fuzzing ----------------

    function testFuzz_groupPool_randomTargetsAndContributions(
        uint256 target,
        uint256 c1,
        uint256 c2,
        uint256 duration,
        bool cancel
    ) public {
        target = bound(target, 1e6, 5_000e6);
        c1 = bound(c1, 1, 6_000e6);
        c2 = bound(c2, 1, 6_000e6);
        duration = bound(duration, 60, 365 days);

        usdc.mintTo(alice, c1);
        usdc.mintTo(bob, c2);
        vm.prank(alice);
        usdc.approve(address(pool), c1);
        vm.prank(bob);
        usdc.approve(address(pool), c2);

        vm.prank(alice);
        uint256 id = pool.createPool("Fuzz Pool", vendor, target, 2, duration);

        vm.prank(alice);
        pool.contribute(id, c1);

        if (c1 >= target) {
            assertTrue(pool.getPool(id).settled);
            assertEq(usdc.balanceOf(vendor), c1);
            assertEq(usdc.balanceOf(address(pool)), 0);
            return;
        }

        if (cancel) {
            vm.prank(alice);
            pool.cancelPool(id);
            vm.prank(alice);
            pool.claimRefund(id);
            assertEq(usdc.balanceOf(alice), c1);
            assertEq(usdc.balanceOf(address(pool)), 0);
            return;
        }

        vm.prank(bob);
        pool.contribute(id, c2);

        if (c1 + c2 >= target) {
            assertTrue(pool.getPool(id).settled);
            assertEq(usdc.balanceOf(vendor), c1 + c2);
            assertEq(usdc.balanceOf(address(pool)), 0);
        } else {
            vm.warp(T0 + duration + 1);
            vm.prank(alice);
            pool.claimRefund(id);
            vm.prank(bob);
            pool.claimRefund(id);
            assertEq(usdc.balanceOf(alice), c1);
            assertEq(usdc.balanceOf(bob), c2);
            assertEq(usdc.balanceOf(address(pool)), 0);
            assertEq(usdc.balanceOf(vendor), 0);
        }
    }

    function testFuzz_reversibleTransfer_randomFlows(
        uint256 amount,
        uint256 window,
        uint256 recipientSeed,
        uint8 actionChoice
    ) public {
        amount = bound(amount, 1, 10_000e6);
        address recipient = address(uint160(bound(recipientSeed, 100, type(uint160).max)));
        vm.assume(recipient != alice && recipient != address(rev));

        usdc.mintTo(alice, amount);
        vm.prank(alice);
        usdc.approve(address(rev), amount);

        vm.prank(alice);
        uint256 id = rev.initiateTransfer(recipient, amount, window, "fuzz");

        uint256 clamped = window < 60 ? 60 : (window > 1 days ? 1 days : window);
        assertEq(rev.getTransfer(id).unlockTime, T0 + clamped);

        uint8 choice = actionChoice % 3;
        if (choice == 0) {
            vm.prank(alice);
            rev.cancelTransfer(id);
            assertEq(usdc.balanceOf(alice), amount);
            assertEq(usdc.balanceOf(recipient), 0);
        } else if (choice == 1) {
            vm.prank(alice);
            rev.confirmImmediate(id);
            assertEq(usdc.balanceOf(alice), 0);
            assertEq(usdc.balanceOf(recipient), amount);
        } else {
            vm.warp(T0 + clamped);
            rev.finalizeTransfer(id);
            assertEq(usdc.balanceOf(alice), 0);
            assertEq(usdc.balanceOf(recipient), amount);
        }
        assertEq(usdc.balanceOf(address(rev)), 0);
    }

    function testFuzz_recurringAllowance_randomAmountsAndPeriods(
        uint256 cap,
        uint256 period,
        uint256 chargeAmt,
        uint256 dt
    ) public {
        cap = bound(cap, 1, 5_000e6);
        period = bound(period, 1, 365 days);
        chargeAmt = bound(chargeAmt, 1, cap);
        dt = bound(dt, 0, period * 2);

        usdc.mintTo(alice, cap * 2);
        vm.prank(alice);
        usdc.approve(address(rec), cap * 2);

        vm.prank(alice);
        uint256 id = rec.createMandate(bob, "FuzzSub", cap, period);

        vm.prank(bob);
        rec.executeCharge(id, chargeAmt);
        assertEq(usdc.balanceOf(bob), chargeAmt);

        vm.warp(T0 + dt);
        if (dt < period) {
            vm.expectRevert(abi.encodeWithSelector(RecurringAllowance.PeriodNotElapsed.selector, id, T0 + period));
            vm.prank(bob);
            rec.executeCharge(id, chargeAmt);
            assertEq(usdc.balanceOf(bob), chargeAmt);
        } else {
            vm.prank(bob);
            rec.executeCharge(id, chargeAmt);
            assertEq(usdc.balanceOf(bob), chargeAmt * 2);
        }
        assertEq(usdc.balanceOf(address(rec)), 0);
    }
}

/*//////////////////////////////////////////////////////////////
                  STATEFUL INVARIANT TESTING
//////////////////////////////////////////////////////////////*/

contract SplitVaultHandler is Test {
    DemoUSDC public immutable usdc;
    GroupPoolEscrow public immutable pool;
    ReversibleTransfer public immutable rev;
    RecurringAllowance public immutable rec;

    address[3] public actors;
    address public vendor = makeAddr("invVendor");

    uint256 public ghostPoolDeposited;
    uint256 public ghostPoolPaidOutToVendor;
    uint256 public ghostPoolRefunded;

    uint256 public ghostRevLocked;
    uint256 public ghostRevRefunded;
    uint256 public ghostRevFinalized;

    uint256 public ghostRecTotalCharged;
    mapping(uint256 => bool) public ghostMandateRevoked;
    mapping(uint256 => uint256) public ghostMandateTotalCharged;
    mapping(uint256 => uint256) public ghostMandateLastChargedAt;

    constructor(DemoUSDC _usdc, GroupPoolEscrow _pool, ReversibleTransfer _rev, RecurringAllowance _rec) {
        usdc = _usdc;
        pool = _pool;
        rev = _rev;
        rec = _rec;

        actors[0] = makeAddr("actor0");
        actors[1] = makeAddr("actor1");
        actors[2] = makeAddr("actor2");

        for (uint256 i = 0; i < 3; i++) {
            usdc.mintTo(actors[i], 10_000e6);
            vm.startPrank(actors[i]);
            usdc.approve(address(pool), type(uint256).max);
            usdc.approve(address(rev), type(uint256).max);
            usdc.approve(address(rec), type(uint256).max);
            vm.stopPrank();
        }
    }

    function createPool(uint256 actorIdx, uint256 target, uint256 dur) external {
        address actor = actors[actorIdx % 3];
        target = bound(target, 1e6, 500e6);
        dur = bound(dur, 60, 7 days);
        vm.prank(actor);
        pool.createPool("InvPool", vendor, target, 2, dur);
    }

    function contributePool(uint256 actorIdx, uint256 idSeed, uint256 amount) external {
        uint256 count = pool.poolCount();
        if (count == 0) return;
        uint256 id = (idSeed % count) + 1;
        GroupPoolEscrow.Pool memory beforePool = pool.getPool(id);
        if (beforePool.settled || beforePool.cancelled || block.timestamp > beforePool.deadline) return;

        address actor = actors[actorIdx % 3];
        amount = bound(amount, 1e6, 300e6);
        if (usdc.balanceOf(actor) < amount) usdc.mintTo(actor, amount);

        vm.prank(actor);
        pool.contribute(id, amount);
        ghostPoolDeposited += amount;

        if (pool.getPool(id).settled) {
            ghostPoolPaidOutToVendor += beforePool.totalDeposited + amount;
        }
    }

    function cancelPool(uint256 idSeed) external {
        uint256 count = pool.poolCount();
        if (count == 0) return;
        uint256 id = (idSeed % count) + 1;
        GroupPoolEscrow.Pool memory p = pool.getPool(id);
        if (p.settled || p.cancelled) return;
        vm.prank(p.creator);
        pool.cancelPool(id);
        assertTrue(pool.getPool(id).cancelled, "cancellation must persist");
    }

    function claimPoolRefund(uint256 actorIdx, uint256 idSeed) external {
        uint256 count = pool.poolCount();
        if (count == 0) return;
        uint256 id = (idSeed % count) + 1;
        address actor = actors[actorIdx % 3];
        uint256 contrib = pool.getUserContribution(id, actor);
        if (!pool.isRefundable(id) || contrib == 0) return;
        uint256 beforeBalance = usdc.balanceOf(actor);
        vm.prank(actor);
        pool.claimRefund(id);
        ghostPoolRefunded += contrib;
        assertEq(usdc.balanceOf(actor), beforeBalance + contrib, "refund must reach contributor");
        assertEq(pool.getUserContribution(id, actor), 0, "refund must consume claim");
    }

    function initiateTransfer(uint256 fromIdx, uint256 toIdx, uint256 amount, uint256 window) external {
        address from = actors[fromIdx % 3];
        address to = actors[toIdx % 3];
        if (from == to) to = actors[((fromIdx % 3) + 1) % 3];
        amount = bound(amount, 1e6, 200e6);
        window = bound(window, 60, 1 days);
        if (usdc.balanceOf(from) < amount) usdc.mintTo(from, amount);

        vm.prank(from);
        rev.initiateTransfer(to, amount, window, "inv");
        ghostRevLocked += amount;
    }

    function cancelTransfer(uint256 idSeed) external {
        uint256 count = rev.transferCount();
        if (count == 0) return;
        uint256 id = (idSeed % count) + 1;
        ReversibleTransfer.Transfer memory t = rev.getTransfer(id);
        if (t.status != rev.STATUS_PENDING() || block.timestamp >= t.unlockTime) return;
        uint256 beforeBalance = usdc.balanceOf(t.sender);
        vm.prank(t.sender);
        rev.cancelTransfer(id);
        ghostRevRefunded += t.amount;
        assertEq(usdc.balanceOf(t.sender), beforeBalance + t.amount, "cancel must refund sender");
        assertEq(rev.getTransfer(id).status, rev.STATUS_CANCELLED(), "cancelled status mismatch");
    }

    function finalizeTransfer(uint256 actorIdx, uint256 idSeed) external {
        uint256 count = rev.transferCount();
        if (count == 0) return;
        uint256 id = (idSeed % count) + 1;
        ReversibleTransfer.Transfer memory t = rev.getTransfer(id);
        if (t.status != rev.STATUS_PENDING() || block.timestamp < t.unlockTime) return;
        uint256 beforeBalance = usdc.balanceOf(t.recipient);
        vm.prank(actors[actorIdx % 3]);
        rev.finalizeTransfer(id);
        ghostRevFinalized += t.amount;
        assertEq(usdc.balanceOf(t.recipient), beforeBalance + t.amount, "finalize must pay recipient");
        assertEq(rev.getTransfer(id).status, rev.STATUS_FINALIZED(), "finalized status mismatch");
    }

    function confirmTransfer(uint256 idSeed) external {
        uint256 count = rev.transferCount();
        if (count == 0) return;
        uint256 id = (idSeed % count) + 1;
        ReversibleTransfer.Transfer memory t = rev.getTransfer(id);
        if (t.status != rev.STATUS_PENDING()) return;
        uint256 beforeBalance = usdc.balanceOf(t.recipient);
        vm.prank(t.sender);
        rev.confirmImmediate(id);
        ghostRevFinalized += t.amount;
        assertEq(usdc.balanceOf(t.recipient), beforeBalance + t.amount, "confirm must pay recipient");
        assertEq(rev.getTransfer(id).status, rev.STATUS_FINALIZED(), "confirmed status mismatch");
    }

    function createMandate(uint256 payerIdx, uint256 cap, uint256 period) external {
        address payer = actors[payerIdx % 3];
        address payee = actors[((payerIdx % 3) + 1) % 3];
        cap = bound(cap, 1e6, 100e6);
        period = bound(period, 1, 7 days);
        vm.prank(payer);
        rec.createMandate(payee, "InvSub", cap, period);
    }

    function chargeMandate(uint256 idSeed, uint256 amount) external {
        uint256 count = rec.mandateCount();
        if (count == 0) return;
        uint256 id = (idSeed % count) + 1;
        RecurringAllowance.Mandate memory m = rec.getMandate(id);
        amount = bound(amount, 1, m.maxAmountPerPeriod);

        // A model tracks revocation and the last successful charge independently of contract storage.
        if (ghostMandateRevoked[id]) {
            vm.expectRevert(abi.encodeWithSelector(RecurringAllowance.MandateNotActive.selector, id));
            vm.prank(m.payee);
            rec.executeCharge(id, amount);
            return;
        }
        uint256 last = ghostMandateLastChargedAt[id];
        if (last != 0 && block.timestamp < last + m.periodSeconds) {
            vm.expectRevert(
                abi.encodeWithSelector(RecurringAllowance.PeriodNotElapsed.selector, id, last + m.periodSeconds)
            );
            vm.prank(m.payee);
            rec.executeCharge(id, amount);
            return;
        }

        if (usdc.balanceOf(m.payer) < amount) usdc.mintTo(m.payer, amount);
        uint256 beforePayer = usdc.balanceOf(m.payer);
        uint256 beforePayee = usdc.balanceOf(m.payee);
        vm.prank(m.payee);
        rec.executeCharge(id, amount);
        ghostRecTotalCharged += amount;
        ghostMandateTotalCharged[id] += amount;
        ghostMandateLastChargedAt[id] = block.timestamp;
        assertEq(usdc.balanceOf(m.payer), beforePayer - amount, "charge must debit payer");
        assertEq(usdc.balanceOf(m.payee), beforePayee + amount, "charge must pay payee");
    }

    function revokeMandate(uint256 idSeed) external {
        uint256 count = rec.mandateCount();
        if (count == 0) return;
        uint256 id = (idSeed % count) + 1;
        if (ghostMandateRevoked[id]) return;
        RecurringAllowance.Mandate memory m = rec.getMandate(id);
        vm.prank(m.payer);
        rec.revokeMandate(id);
        ghostMandateRevoked[id] = true;
        assertFalse(rec.getMandate(id).active, "revocation must persist");
    }

    function warpTime(uint256 dt) external {
        dt = bound(dt, 1, 2 days);
        vm.warp(block.timestamp + dt);
    }
}

contract SplitVaultInvariantTest is StdInvariant, Test {
    DemoUSDC internal usdc;
    GroupPoolEscrow internal pool;
    ReversibleTransfer internal rev;
    RecurringAllowance internal rec;
    SplitVaultHandler internal handler;

    function setUp() public {
        vm.warp(1_700_000_000);
        usdc = new DemoUSDC();
        pool = new GroupPoolEscrow(IERC20(address(usdc)));
        rev = new ReversibleTransfer(IERC20(address(usdc)));
        rec = new RecurringAllowance(IERC20(address(usdc)));
        handler = new SplitVaultHandler(usdc, pool, rev, rec);

        // Only exercise state-changing handler actions, not ghost-state getters.
        bytes4[] memory selectors = new bytes4[](12);
        selectors[0] = handler.createPool.selector;
        selectors[1] = handler.contributePool.selector;
        selectors[2] = handler.cancelPool.selector;
        selectors[3] = handler.claimPoolRefund.selector;
        selectors[4] = handler.initiateTransfer.selector;
        selectors[5] = handler.cancelTransfer.selector;
        selectors[6] = handler.finalizeTransfer.selector;
        selectors[7] = handler.confirmTransfer.selector;
        selectors[8] = handler.createMandate.selector;
        selectors[9] = handler.chargeMandate.selector;
        selectors[10] = handler.revokeMandate.selector;
        selectors[11] = handler.warpTime.selector;
        targetContract(address(handler));
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
    }

    function invariant_groupPoolConservation() public view {
        uint256 paidOut = handler.ghostPoolPaidOutToVendor() + handler.ghostPoolRefunded();
        assertLe(paidOut, handler.ghostPoolDeposited(), "payout exceeds deposits");
        assertEq(usdc.balanceOf(address(pool)), handler.ghostPoolDeposited() - paidOut, "pool escrow balance mismatch");
        assertEq(usdc.balanceOf(handler.vendor()), handler.ghostPoolPaidOutToVendor(), "vendor payout mismatch");

        uint256 held;
        uint256 paid;
        uint256 refunded;
        uint256 deposited;
        for (uint256 id = 1; id <= pool.poolCount(); id++) {
            GroupPoolEscrow.Pool memory p = pool.getPool(id);
            uint256 refund = pool.totalRefunded(id);
            uint256 outstanding;
            for (uint256 i = 0; i < 3; i++) {
                outstanding += pool.getUserContribution(id, handler.actors(i));
            }
            assertLe(refund, p.totalDeposited, "individual pool refunds exceed deposits");
            assertEq(outstanding, p.totalDeposited - refund, "individual contribution accounting mismatch");
            assertFalse(p.settled && p.cancelled, "pool cannot be settled and cancelled");
            assertLe(p.participantCount, 3, "unexpected participants");
            if (p.settled) {
                assertGe(p.totalDeposited, p.targetAmount, "settled below target");
                assertEq(refund, 0, "settled pool refunded");
                paid += p.totalDeposited;
            } else {
                assertLt(p.totalDeposited, p.targetAmount, "funded pool did not settle");
                held += p.totalDeposited - refund;
            }
            deposited += p.totalDeposited;
            refunded += refund;
        }
        assertEq(held, usdc.balanceOf(address(pool)), "per-pool escrow mismatch");
        assertEq(paid, handler.ghostPoolPaidOutToVendor(), "per-pool settlement mismatch");
        assertEq(refunded, handler.ghostPoolRefunded(), "per-pool refund mismatch");
        assertEq(deposited, handler.ghostPoolDeposited(), "per-pool deposit mismatch");
    }

    function invariant_reversibleTransferConservation() public view {
        uint256 settled = handler.ghostRevRefunded() + handler.ghostRevFinalized();
        assertLe(settled, handler.ghostRevLocked(), "settled exceeds locked");
        assertEq(usdc.balanceOf(address(rev)), handler.ghostRevLocked() - settled, "reversible escrow balance mismatch");

        uint256 pending;
        uint256 finalized;
        uint256 cancelled;
        for (uint256 id = 1; id <= rev.transferCount(); id++) {
            ReversibleTransfer.Transfer memory t = rev.getTransfer(id);
            assertLe(t.status, rev.STATUS_CANCELLED(), "invalid transfer status");
            if (t.status == rev.STATUS_PENDING()) pending += t.amount;
            else if (t.status == rev.STATUS_FINALIZED()) finalized += t.amount;
            else cancelled += t.amount;
        }
        assertEq(pending, usdc.balanceOf(address(rev)), "pending transfer accounting mismatch");
        assertEq(finalized, handler.ghostRevFinalized(), "finalized transfer accounting mismatch");
        assertEq(cancelled, handler.ghostRevRefunded(), "cancelled transfer accounting mismatch");
    }

    function invariant_recurringAllowanceHoldsNoFundsAndNeverChargesAfterRevoke() public view {
        assertEq(usdc.balanceOf(address(rec)), 0, "recurring contract must never hold USDC");
        uint256 count = rec.mandateCount();
        uint256 sumCharged = 0;
        for (uint256 id = 1; id <= count; id++) {
            RecurringAllowance.Mandate memory m = rec.getMandate(id);
            sumCharged += m.totalCharged;
            assertEq(m.totalCharged, handler.ghostMandateTotalCharged(id), "per-mandate charge mismatch");
            assertEq(m.lastChargedAt, handler.ghostMandateLastChargedAt(id), "per-mandate timestamp mismatch");
            assertEq(m.active, !handler.ghostMandateRevoked(id), "mandate active state mismatch");
        }
        assertEq(sumCharged, handler.ghostRecTotalCharged(), "totalCharged accounting mismatch");
    }
}
