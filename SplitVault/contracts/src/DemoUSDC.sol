// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title DemoUSDC
/// @notice Open-mint, 6-decimal test token that stands in for USDC on Base Sepolia.
/// @dev TESTNET ONLY. `mintTo` is intentionally permissionless (capped per call) so demos
///      can fund any wallet instantly. Never deploy this token to a production network.
contract DemoUSDC is ERC20 {
    /*//////////////////////////////////////////////////////////////
                                CONSTANTS
    //////////////////////////////////////////////////////////////*/

    /// @notice Amount minted by each `faucet()` call (100 USDC).
    uint256 public constant FAUCET_AMOUNT = 100 * 10 ** 6;

    /// @notice Minimum seconds between two `faucet()` calls from the same address.
    uint256 public constant FAUCET_COOLDOWN = 60;

    /// @notice Maximum amount a single `mintTo` call may mint (10,000 USDC).
    uint256 public constant MAX_MINT_PER_CALL = 10_000 * 10 ** 6;

    /*//////////////////////////////////////////////////////////////
                                 STORAGE
    //////////////////////////////////////////////////////////////*/

    /// @notice Timestamp of the last successful `faucet()` call per address (0 = never).
    mapping(address account => uint256 timestamp) public lastFaucetClaimAt;

    /*//////////////////////////////////////////////////////////////
                                  ERRORS
    //////////////////////////////////////////////////////////////*/

    /// @dev `faucet()` called again before the cooldown elapsed.
    error FaucetCooldownActive(uint256 availableAt);
    /// @dev `mintTo` called with the zero address.
    error InvalidRecipient();
    /// @dev `mintTo` called with a zero amount.
    error ZeroAmount();
    /// @dev `mintTo` called with an amount above `MAX_MINT_PER_CALL`.
    error MintCapExceeded(uint256 requested, uint256 cap);

    /*//////////////////////////////////////////////////////////////
                                  EVENTS
    //////////////////////////////////////////////////////////////*/

    /// @notice Emitted when an address claims from the faucet.
    event FaucetClaimed(address indexed account, uint256 amount, uint256 claimedAt, uint256 nextClaimAt);

    /// @notice Emitted when tokens are minted via `mintTo`.
    event MintedTo(address indexed caller, address indexed to, uint256 amount);

    /*//////////////////////////////////////////////////////////////
                               CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    constructor() ERC20("SplitVault Demo USDC", "USDC") {}

    /// @inheritdoc ERC20
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /*//////////////////////////////////////////////////////////////
                                  FAUCET
    //////////////////////////////////////////////////////////////*/

    /// @notice Mint 100 USDC to the caller. One claim per address every 60 seconds.
    function faucet() external {
        uint256 availableAt = faucetAvailableAt(msg.sender);
        if (block.timestamp < availableAt) revert FaucetCooldownActive(availableAt);

        lastFaucetClaimAt[msg.sender] = block.timestamp;
        _mint(msg.sender, FAUCET_AMOUNT);

        emit FaucetClaimed(msg.sender, FAUCET_AMOUNT, block.timestamp, block.timestamp + FAUCET_COOLDOWN);
    }

    /// @notice Mint `amount` to `to`. Open to everyone for hackathon demos, capped per call.
    /// @param to Recipient of the freshly minted tokens.
    /// @param amount Amount in base units (6 decimals); must be in (0, MAX_MINT_PER_CALL].
    function mintTo(address to, uint256 amount) external {
        if (to == address(0)) revert InvalidRecipient();
        if (amount == 0) revert ZeroAmount();
        if (amount > MAX_MINT_PER_CALL) revert MintCapExceeded(amount, MAX_MINT_PER_CALL);

        _mint(to, amount);

        emit MintedTo(msg.sender, to, amount);
    }

    /// @notice Earliest timestamp at which `account` can call `faucet()` again.
    /// @dev Returns 0 for an address that has never claimed (i.e. claimable now).
    function faucetAvailableAt(address account) public view returns (uint256) {
        uint256 last = lastFaucetClaimAt[account];
        return last == 0 ? 0 : last + FAUCET_COOLDOWN;
    }
}
