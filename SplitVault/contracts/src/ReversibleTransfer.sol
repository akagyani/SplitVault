// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title ReversibleTransfer
/// @notice Mistake-proof payments: funds sit in escrow for an undo window during which only
///         the sender can cancel. After the window anyone can finalize the payout; the sender
///         can also release early once they have verified receipt.
/// @dev Transfer ids start at 1; id 0 is never valid.
contract ReversibleTransfer is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /*//////////////////////////////////////////////////////////////
                                  TYPES
    //////////////////////////////////////////////////////////////*/

    struct Transfer {
        uint256 id;
        address sender;
        address recipient;
        uint256 amount;
        string note;
        uint256 createdAt;
        uint256 unlockTime;
        uint8 status; // 0 = Pending, 1 = Finalized, 2 = Cancelled
    }

    /*//////////////////////////////////////////////////////////////
                               CONSTANTS
    //////////////////////////////////////////////////////////////*/

    uint8 public constant STATUS_PENDING = 0;
    uint8 public constant STATUS_FINALIZED = 1;
    uint8 public constant STATUS_CANCELLED = 2;

    uint256 public constant MIN_UNDO_WINDOW = 60 seconds;
    uint256 public constant MAX_UNDO_WINDOW = 1 days; // 86400 seconds
    uint256 public constant MAX_NOTE_LENGTH = 280;

    /*//////////////////////////////////////////////////////////////
                                 STORAGE
    //////////////////////////////////////////////////////////////*/

    /// @notice Token held in escrow (6-decimal USDC).
    // forge-lint: disable-next-line(screaming-snake-case-immutable)
    IERC20 public immutable usdc;

    /// @notice Number of transfers ever initiated; also the id of the most recent one.
    uint256 public transferCount;

    mapping(uint256 transferId => Transfer transfer) private _transfers;

    /*//////////////////////////////////////////////////////////////
                                  ERRORS
    //////////////////////////////////////////////////////////////*/

    error InvalidToken();
    error Unauthorized();
    error TransferNotFound(uint256 transferId);
    error InvalidRecipient();
    error ZeroAmount();
    error NoteTooLong(uint256 length, uint256 max);
    error NotPending(uint256 transferId, uint8 status);
    error UndoWindowClosed(uint256 transferId, uint256 unlockTime);
    error UndoWindowStillOpen(uint256 transferId, uint256 unlockTime);

    /*//////////////////////////////////////////////////////////////
                                  EVENTS
    //////////////////////////////////////////////////////////////*/

    event TransferInitiated(
        uint256 indexed transferId,
        address indexed sender,
        address indexed recipient,
        uint256 amount,
        string note,
        uint256 createdAt,
        uint256 unlockTime
    );

    event TransferCancelled(
        uint256 indexed transferId,
        address indexed sender,
        address indexed recipient,
        uint256 amount,
        uint256 cancelledAt
    );

    /// @param finalizedEarly True when the sender released the funds before `unlockTime`.
    event TransferFinalized(
        uint256 indexed transferId,
        address indexed sender,
        address indexed recipient,
        uint256 amount,
        address finalizedBy,
        bool finalizedEarly,
        uint256 finalizedAt
    );

    /*//////////////////////////////////////////////////////////////
                               CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    constructor(IERC20 usdc_) {
        if (address(usdc_) == address(0)) revert InvalidToken();
        usdc = usdc_;
    }

    /*//////////////////////////////////////////////////////////////
                              TRANSFER FLOW
    //////////////////////////////////////////////////////////////*/

    /// @notice Lock `amount` USDC in escrow for `recipient` behind an undo window.
    /// @dev Caller must have approved this contract. `undoWindowSeconds` is clamped into
    ///      [60 seconds, 1 day] rather than rejected (the UI default is 600 seconds).
    /// @param note Optional memo (max 280 bytes) shown on the receipt.
    /// @return transferId Id of the pending transfer.
    function initiateTransfer(address recipient, uint256 amount, uint256 undoWindowSeconds, string calldata note)
        external
        nonReentrant
        returns (uint256 transferId)
    {
        if (recipient == address(0) || recipient == msg.sender || recipient == address(this)) {
            revert InvalidRecipient();
        }
        if (amount == 0) revert ZeroAmount();
        uint256 noteLength = bytes(note).length;
        if (noteLength > MAX_NOTE_LENGTH) revert NoteTooLong(noteLength, MAX_NOTE_LENGTH);

        uint256 window = undoWindowSeconds;
        if (window < MIN_UNDO_WINDOW) window = MIN_UNDO_WINDOW;
        else if (window > MAX_UNDO_WINDOW) window = MAX_UNDO_WINDOW;

        transferId = ++transferCount;
        uint256 unlockTime = block.timestamp + window;

        _transfers[transferId] = Transfer({
            id: transferId,
            sender: msg.sender,
            recipient: recipient,
            amount: amount,
            note: note,
            createdAt: block.timestamp,
            unlockTime: unlockTime,
            status: STATUS_PENDING
        });

        usdc.safeTransferFrom(msg.sender, address(this), amount);

        emit TransferInitiated(transferId, msg.sender, recipient, amount, note, block.timestamp, unlockTime);
    }

    /// @notice Undo a pending transfer and get the funds back. Sender only, inside the undo window.
    function cancelTransfer(uint256 transferId) external nonReentrant {
        Transfer storage t = _getTransfer(transferId);

        if (msg.sender != t.sender) revert Unauthorized();
        if (t.status != STATUS_PENDING) revert NotPending(transferId, t.status);
        if (block.timestamp >= t.unlockTime) revert UndoWindowClosed(transferId, t.unlockTime);

        t.status = STATUS_CANCELLED;

        usdc.safeTransfer(t.sender, t.amount);

        emit TransferCancelled(transferId, t.sender, t.recipient, t.amount, block.timestamp);
    }

    /// @notice Pay out a pending transfer once the undo window has elapsed.
    /// @dev Callable by anyone (recipient, sender or a relayer); funds always go to the recipient.
    function finalizeTransfer(uint256 transferId) external nonReentrant {
        Transfer storage t = _getTransfer(transferId);

        if (t.status != STATUS_PENDING) revert NotPending(transferId, t.status);
        if (block.timestamp < t.unlockTime) revert UndoWindowStillOpen(transferId, t.unlockTime);

        _finalize(t, false);
    }

    /// @notice Sender releases the funds to the recipient before the undo window ends.
    function confirmImmediate(uint256 transferId) external nonReentrant {
        Transfer storage t = _getTransfer(transferId);

        if (msg.sender != t.sender) revert Unauthorized();
        if (t.status != STATUS_PENDING) revert NotPending(transferId, t.status);

        _finalize(t, block.timestamp < t.unlockTime);
    }

    /*//////////////////////////////////////////////////////////////
                                  VIEWS
    //////////////////////////////////////////////////////////////*/

    /// @notice Full transfer record.
    function getTransfer(uint256 transferId) external view returns (Transfer memory) {
        if (transferId == 0 || transferId > transferCount) revert TransferNotFound(transferId);
        return _transfers[transferId];
    }

    /*//////////////////////////////////////////////////////////////
                                 INTERNAL
    //////////////////////////////////////////////////////////////*/

    function _finalize(Transfer storage t, bool early) private {
        t.status = STATUS_FINALIZED;

        usdc.safeTransfer(t.recipient, t.amount);

        emit TransferFinalized(t.id, t.sender, t.recipient, t.amount, msg.sender, early, block.timestamp);
    }

    function _getTransfer(uint256 transferId) private view returns (Transfer storage t) {
        if (transferId == 0 || transferId > transferCount) revert TransferNotFound(transferId);
        t = _transfers[transferId];
    }
}
