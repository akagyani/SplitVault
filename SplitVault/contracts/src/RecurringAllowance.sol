// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title RecurringAllowance
/// @notice Pull-payment mandates: a payer authorises a payee to charge up to a fixed amount once
///         per period (subscriptions, dues, rent). The payer can kill a mandate instantly.
/// @dev Funds never sit in this contract. The payer must separately `approve` this contract on the
///      USDC token for at least the amounts they expect to be charged; the contract only ever moves
///      `payer -> payee`, within the mandate's per-period cap. Mandate ids start at 1.
contract RecurringAllowance is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /*//////////////////////////////////////////////////////////////
                                  TYPES
    //////////////////////////////////////////////////////////////*/

    struct Mandate {
        uint256 id;
        address payer;
        address payee;
        string label;
        uint256 maxAmountPerPeriod;
        uint256 periodSeconds;
        uint256 lastChargedAt; // 0 = never charged, so the first charge is allowed immediately
        uint256 totalCharged;
        bool active;
    }

    /*//////////////////////////////////////////////////////////////
                               CONSTANTS
    //////////////////////////////////////////////////////////////*/

    uint256 public constant MAX_PERIOD = 365 days;
    uint256 public constant MAX_LABEL_LENGTH = 100;

    /*//////////////////////////////////////////////////////////////
                                 STORAGE
    //////////////////////////////////////////////////////////////*/

    /// @notice Token charged by every mandate (6-decimal USDC).
    // forge-lint: disable-next-line(screaming-snake-case-immutable)
    IERC20 public immutable usdc;

    /// @notice Number of mandates ever created; also the id of the most recent one.
    uint256 public mandateCount;

    mapping(uint256 mandateId => Mandate mandate) private _mandates;

    /*//////////////////////////////////////////////////////////////
                                  ERRORS
    //////////////////////////////////////////////////////////////*/

    error InvalidToken();
    error Unauthorized();
    error MandateNotFound(uint256 mandateId);
    error InvalidPayee();
    error InvalidMaxAmount();
    error InvalidPeriod(uint256 provided, uint256 max);
    error LabelTooLong(uint256 length, uint256 max);
    error MandateNotActive(uint256 mandateId);
    error ZeroAmount();
    error AmountExceedsMax(uint256 requested, uint256 max);
    error PeriodNotElapsed(uint256 mandateId, uint256 availableAt);

    /*//////////////////////////////////////////////////////////////
                                  EVENTS
    //////////////////////////////////////////////////////////////*/

    event MandateCreated(
        uint256 indexed mandateId,
        address indexed payer,
        address indexed payee,
        string label,
        uint256 maxAmountPerPeriod,
        uint256 periodSeconds,
        uint256 createdAt
    );

    event MandateCharged(
        uint256 indexed mandateId,
        address indexed payer,
        address indexed payee,
        uint256 amount,
        uint256 totalCharged,
        uint256 chargedAt,
        uint256 nextChargeAt
    );

    event MandateRevoked(
        uint256 indexed mandateId, address indexed payer, address indexed payee, uint256 totalCharged, uint256 revokedAt
    );

    /*//////////////////////////////////////////////////////////////
                               CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    constructor(IERC20 usdc_) {
        if (address(usdc_) == address(0)) revert InvalidToken();
        usdc = usdc_;
    }

    /*//////////////////////////////////////////////////////////////
                              MANDATE FLOW
    //////////////////////////////////////////////////////////////*/

    /// @notice Authorise `payee` to charge up to `maxAmountPerPeriod` once every `periodSeconds`.
    /// @dev The caller becomes the payer. The first charge is allowed immediately.
    /// @param label Human-readable description, e.g. "Gym membership" (max 100 bytes).
    /// @param maxAmountPerPeriod Per-charge cap in USDC base units (> 0).
    /// @param periodSeconds Minimum seconds between charges (1 second .. 365 days).
    /// @return mandateId Id of the new mandate.
    function createMandate(address payee, string calldata label, uint256 maxAmountPerPeriod, uint256 periodSeconds)
        external
        returns (uint256 mandateId)
    {
        if (payee == address(0) || payee == msg.sender || payee == address(this)) revert InvalidPayee();
        if (maxAmountPerPeriod == 0) revert InvalidMaxAmount();
        if (periodSeconds == 0 || periodSeconds > MAX_PERIOD) revert InvalidPeriod(periodSeconds, MAX_PERIOD);
        uint256 labelLength = bytes(label).length;
        if (labelLength > MAX_LABEL_LENGTH) revert LabelTooLong(labelLength, MAX_LABEL_LENGTH);

        mandateId = ++mandateCount;

        _mandates[mandateId] = Mandate({
            id: mandateId,
            payer: msg.sender,
            payee: payee,
            label: label,
            maxAmountPerPeriod: maxAmountPerPeriod,
            periodSeconds: periodSeconds,
            lastChargedAt: 0,
            totalCharged: 0,
            active: true
        });

        emit MandateCreated(mandateId, msg.sender, payee, label, maxAmountPerPeriod, periodSeconds, block.timestamp);
    }

    /// @notice Charge the payer for `amount`. Payee only; at most one charge per period.
    /// @dev Pulls `payer -> payee` directly, so the payer's USDC allowance to this contract and
    ///      balance must cover `amount`; otherwise the token transfer reverts.
    function executeCharge(uint256 mandateId, uint256 amount) external nonReentrant {
        Mandate storage m = _getMandate(mandateId);

        if (msg.sender != m.payee) revert Unauthorized();
        if (!m.active) revert MandateNotActive(mandateId);
        if (amount == 0) revert ZeroAmount();
        if (amount > m.maxAmountPerPeriod) revert AmountExceedsMax(amount, m.maxAmountPerPeriod);

        uint256 availableAt = _nextChargeAt(m);
        if (block.timestamp < availableAt) revert PeriodNotElapsed(mandateId, availableAt);

        // Effects before interaction
        m.lastChargedAt = block.timestamp;
        uint256 newTotal = m.totalCharged + amount;
        m.totalCharged = newTotal;

        usdc.safeTransferFrom(m.payer, m.payee, amount);

        emit MandateCharged(
            mandateId, m.payer, m.payee, amount, newTotal, block.timestamp, block.timestamp + m.periodSeconds
        );
    }

    /// @notice Instant kill-switch: stop all future charges. Payer only; irreversible.
    function revokeMandate(uint256 mandateId) external {
        Mandate storage m = _getMandate(mandateId);

        if (msg.sender != m.payer) revert Unauthorized();
        if (!m.active) revert MandateNotActive(mandateId);

        m.active = false;

        emit MandateRevoked(mandateId, m.payer, m.payee, m.totalCharged, block.timestamp);
    }

    /*//////////////////////////////////////////////////////////////
                                  VIEWS
    //////////////////////////////////////////////////////////////*/

    /// @notice Full mandate record.
    function getMandate(uint256 mandateId) external view returns (Mandate memory) {
        if (mandateId == 0 || mandateId > mandateCount) revert MandateNotFound(mandateId);
        return _mandates[mandateId];
    }

    /// @notice Earliest timestamp the next charge is allowed; 0 if the mandate was never charged.
    function nextChargeAt(uint256 mandateId) external view returns (uint256) {
        return _nextChargeAt(_getMandate(mandateId));
    }

    /*//////////////////////////////////////////////////////////////
                                 INTERNAL
    //////////////////////////////////////////////////////////////*/

    function _nextChargeAt(Mandate storage m) private view returns (uint256) {
        return m.lastChargedAt == 0 ? 0 : m.lastChargedAt + m.periodSeconds;
    }

    function _getMandate(uint256 mandateId) private view returns (Mandate storage m) {
        if (mandateId == 0 || mandateId > mandateCount) revert MandateNotFound(mandateId);
        m = _mandates[mandateId];
    }
}
