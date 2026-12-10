// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title GroupPoolEscrow
/// @notice Group-funded payment escrow. Participants pool USDC toward a target for a vendor.
///         Hitting the target auto-pays the vendor; a missed deadline or a creator
///         cancellation unlocks pull-based refunds for every contributor.
/// @dev Pool ids start at 1; id 0 is never valid.
contract GroupPoolEscrow is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /*//////////////////////////////////////////////////////////////
                                  TYPES
    //////////////////////////////////////////////////////////////*/

    struct Pool {
        uint256 id;
        address creator;
        address vendor;
        string title;
        uint256 targetAmount;
        uint256 totalDeposited;
        uint256 deadline;
        uint256 expectedParticipants;
        uint256 participantCount;
        bool settled;
        bool cancelled;
    }

    /*//////////////////////////////////////////////////////////////
                               CONSTANTS
    //////////////////////////////////////////////////////////////*/

    uint256 public constant MIN_DURATION = 60 seconds;
    uint256 public constant MAX_DURATION = 365 days;
    uint256 public constant MAX_TITLE_LENGTH = 128;

    /*//////////////////////////////////////////////////////////////
                                 STORAGE
    //////////////////////////////////////////////////////////////*/

    /// @notice Token used for every pool (6-decimal USDC).
    // forge-lint: disable-next-line(screaming-snake-case-immutable)
    IERC20 public immutable usdc;

    /// @notice Number of pools ever created; also the id of the most recent pool.
    uint256 public poolCount;

    /// @notice Current (unrefunded) contribution of `user` to pool `poolId`.
    mapping(uint256 poolId => mapping(address user => uint256 amount)) public contributions;

    /// @notice Cumulative amount refunded out of pool `poolId`.
    /// @dev For an unsettled pool, funds still held in escrow = totalDeposited - totalRefunded.
    mapping(uint256 poolId => uint256 amount) public totalRefunded;

    mapping(uint256 poolId => Pool pool) private _pools;

    /*//////////////////////////////////////////////////////////////
                                  ERRORS
    //////////////////////////////////////////////////////////////*/

    error InvalidToken();
    error Unauthorized();
    error PoolNotFound(uint256 poolId);
    error InvalidTitle();
    error InvalidVendor();
    error InvalidTargetAmount();
    error InvalidExpectedParticipants();
    error InvalidDuration(uint256 provided, uint256 min, uint256 max);
    error ZeroAmount();
    error PoolAlreadySettled(uint256 poolId);
    error PoolAlreadyCancelled(uint256 poolId);
    error PoolExpired(uint256 poolId, uint256 deadline);
    error RefundNotAvailable(uint256 poolId);
    error NothingToRefund(uint256 poolId, address user);

    /*//////////////////////////////////////////////////////////////
                                  EVENTS
    //////////////////////////////////////////////////////////////*/

    event PoolCreated(
        uint256 indexed poolId,
        address indexed creator,
        address indexed vendor,
        string title,
        uint256 targetAmount,
        uint256 expectedParticipants,
        uint256 deadline
    );

    event Contributed(
        uint256 indexed poolId,
        address indexed contributor,
        uint256 amount,
        uint256 contributorTotal,
        uint256 totalDeposited,
        uint256 participantCount
    );

    event PoolSettled(
        uint256 indexed poolId, address indexed vendor, uint256 amountPaid, uint256 participantCount, uint256 settledAt
    );

    event PoolCancelled(
        uint256 indexed poolId,
        address indexed creator,
        uint256 totalDeposited,
        uint256 participantCount,
        uint256 cancelledAt
    );

    event RefundClaimed(
        uint256 indexed poolId, address indexed contributor, uint256 amount, uint256 totalRefunded, uint256 claimedAt
    );

    /*//////////////////////////////////////////////////////////////
                               CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    constructor(IERC20 usdc_) {
        if (address(usdc_) == address(0)) revert InvalidToken();
        usdc = usdc_;
    }

    /*//////////////////////////////////////////////////////////////
                              POOL LIFECYCLE
    //////////////////////////////////////////////////////////////*/

    /// @notice Open a new funding pool.
    /// @param title Human-readable label (1..128 bytes).
    /// @param vendor Address paid once the target is reached.
    /// @param targetAmount Amount to raise, in USDC base units (> 0).
    /// @param expectedParticipants How many people the creator expects to chip in (> 0, informational).
    /// @param durationSeconds Time until the deadline ([60 seconds, 365 days]).
    /// @return poolId Id of the newly created pool.
    function createPool(
        string calldata title,
        address vendor,
        uint256 targetAmount,
        uint256 expectedParticipants,
        uint256 durationSeconds
    ) external returns (uint256 poolId) {
        uint256 titleLength = bytes(title).length;
        if (titleLength == 0 || titleLength > MAX_TITLE_LENGTH) revert InvalidTitle();
        if (vendor == address(0) || vendor == address(this)) revert InvalidVendor();
        if (targetAmount == 0) revert InvalidTargetAmount();
        if (expectedParticipants == 0) revert InvalidExpectedParticipants();
        if (durationSeconds < MIN_DURATION || durationSeconds > MAX_DURATION) {
            revert InvalidDuration(durationSeconds, MIN_DURATION, MAX_DURATION);
        }

        poolId = ++poolCount;
        uint256 deadline = block.timestamp + durationSeconds;

        _pools[poolId] = Pool({
            id: poolId,
            creator: msg.sender,
            vendor: vendor,
            title: title,
            targetAmount: targetAmount,
            totalDeposited: 0,
            deadline: deadline,
            expectedParticipants: expectedParticipants,
            participantCount: 0,
            settled: false,
            cancelled: false
        });

        emit PoolCreated(poolId, msg.sender, vendor, title, targetAmount, expectedParticipants, deadline);
    }

    /// @notice Contribute `amount` USDC to a pool. Caller must have approved this contract.
    /// @dev If the pool reaches its target, everything deposited is paid to the vendor in the
    ///      same transaction. A contribution that overshoots the target is accepted in full.
    ///      Contributions are accepted up to and including the deadline block timestamp.
    function contribute(uint256 poolId, uint256 amount) external nonReentrant {
        Pool storage pool = _getPool(poolId);

        if (amount == 0) revert ZeroAmount();
        if (pool.settled) revert PoolAlreadySettled(poolId);
        if (pool.cancelled) revert PoolAlreadyCancelled(poolId);
        if (block.timestamp > pool.deadline) revert PoolExpired(poolId, pool.deadline);

        // Effects
        uint256 previous = contributions[poolId][msg.sender];
        if (previous == 0) {
            unchecked {
                // Bounded by the number of distinct addresses; cannot overflow a uint256.
                ++pool.participantCount;
            }
        }
        uint256 contributorTotal = previous + amount;
        contributions[poolId][msg.sender] = contributorTotal;
        uint256 newTotal = pool.totalDeposited + amount;
        pool.totalDeposited = newTotal;

        // Interaction: pull funds
        usdc.safeTransferFrom(msg.sender, address(this), amount);

        emit Contributed(poolId, msg.sender, amount, contributorTotal, newTotal, pool.participantCount);

        // Auto-settle once the target is met
        if (newTotal >= pool.targetAmount) {
            pool.settled = true;
            usdc.safeTransfer(pool.vendor, newTotal);
            emit PoolSettled(poolId, pool.vendor, newTotal, pool.participantCount, block.timestamp);
        }
    }

    /// @notice Cancel an unsettled pool so every contributor can claim a refund immediately.
    /// @dev Only the pool creator may cancel.
    function cancelPool(uint256 poolId) external {
        Pool storage pool = _getPool(poolId);

        if (msg.sender != pool.creator) revert Unauthorized();
        if (pool.settled) revert PoolAlreadySettled(poolId);
        if (pool.cancelled) revert PoolAlreadyCancelled(poolId);

        pool.cancelled = true;

        emit PoolCancelled(poolId, msg.sender, pool.totalDeposited, pool.participantCount, block.timestamp);
    }

    /// @notice Withdraw your full contribution from a pool that was cancelled or missed its deadline.
    function claimRefund(uint256 poolId) external nonReentrant {
        Pool storage pool = _getPool(poolId);

        if (!_refundsOpen(pool)) revert RefundNotAvailable(poolId);

        uint256 amount = contributions[poolId][msg.sender];
        if (amount == 0) revert NothingToRefund(poolId, msg.sender);

        // Effects before interaction
        contributions[poolId][msg.sender] = 0;
        uint256 refundedTotal = totalRefunded[poolId] + amount;
        totalRefunded[poolId] = refundedTotal;

        usdc.safeTransfer(msg.sender, amount);

        emit RefundClaimed(poolId, msg.sender, amount, refundedTotal, block.timestamp);
    }

    /*//////////////////////////////////////////////////////////////
                                  VIEWS
    //////////////////////////////////////////////////////////////*/

    /// @notice Full pool record.
    function getPool(uint256 poolId) external view returns (Pool memory) {
        if (poolId == 0 || poolId > poolCount) revert PoolNotFound(poolId);
        return _pools[poolId];
    }

    /// @notice Amount `user` currently has in pool `poolId` (0 after a refund).
    function getUserContribution(uint256 poolId, address user) external view returns (uint256) {
        return contributions[poolId][user];
    }

    /// @notice True when contributors of `poolId` can currently call `claimRefund`.
    function isRefundable(uint256 poolId) external view returns (bool) {
        if (poolId == 0 || poolId > poolCount) return false;
        return _refundsOpen(_pools[poolId]);
    }

    /*//////////////////////////////////////////////////////////////
                                 INTERNAL
    //////////////////////////////////////////////////////////////*/

    function _getPool(uint256 poolId) private view returns (Pool storage pool) {
        if (poolId == 0 || poolId > poolCount) revert PoolNotFound(poolId);
        pool = _pools[poolId];
    }

    function _refundsOpen(Pool storage pool) private view returns (bool) {
        return !pool.settled && (pool.cancelled || block.timestamp > pool.deadline);
    }
}
