// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title LidEscrow — Non-Custodial Base Mainnet USDC Escrow for LID Protocol
 * @notice Enforces LID's mandatory safety invariants directly on-chain:
 *   1. LLMs never hold custody or move money — only the Principal's wallet (or an
 *      explicitly authorized deterministic gate verifier for non-approval tasks) can release.
 *   2. Exact integer atomic USDC (6 decimals) conservation with per-task idempotency.
 *   3. Warranty holdbacks with Principal-controlled dispute freeze & resolution.
 *   4. Permissionless TTL auto-refund back to the Principal after org expiration.
 *
 * Official Base Mainnet USDC (Chain ID 8453): 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913
 */
interface IERC20 {
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

contract LidEscrow {
    error Unauthorized();
    error InvalidAmount();
    error InvalidAddress();
    error InvalidExpiry();
    error InvalidHoldbackBps();
    error OrgAlreadyExists();
    error OrgNotActive();
    error OrgNotExpired();
    error TaskAlreadySettled();
    error InsufficientEscrow();
    error HoldbackNotFound();
    error HoldbackAlreadySettled();
    error HoldbackNotMatured();
    error HoldbackDisputed();
    error HoldbackNotDisputed();
    error ReentrancyBlocked();
    error TokenTransferFailed();

    struct OrgEscrow {
        address principal;
        address gateVerifier; // optional deterministic backend verifier (address(0) = Principal-only)
        uint256 locked;
        uint256 available;
        uint64 expiresAt;
        bool closed;
    }

    struct Holdback {
        address recipient;
        uint256 amount;
        uint64 releaseAt;
        bool disputed;
        bool settled;
    }

    IERC20 public immutable usdc;
    uint256 private _lockState = 1;

    mapping(bytes32 => OrgEscrow) public orgs;
    mapping(bytes32 => mapping(bytes32 => bool)) public taskSettled;
    mapping(bytes32 => mapping(bytes32 => Holdback)) public holdbacks;

    event EscrowLocked(
        bytes32 indexed orgId,
        address indexed principal,
        address indexed gateVerifier,
        uint256 amount,
        uint64 expiresAt
    );
    event PayoutReleased(
        bytes32 indexed orgId,
        bytes32 indexed taskId,
        address indexed recipient,
        uint256 immediateAmount,
        uint256 holdbackAmount,
        uint64 holdbackReleaseAt
    );
    event HoldbackClaimed(
        bytes32 indexed orgId,
        bytes32 indexed taskId,
        address indexed recipient,
        uint256 amount
    );
    event HoldbackDisputedEvent(
        bytes32 indexed orgId,
        bytes32 indexed taskId,
        address indexed principal,
        uint256 amount
    );
    event DisputeResolved(
        bytes32 indexed orgId,
        bytes32 indexed taskId,
        address indexed beneficiary,
        uint256 amount,
        bool refundedPrincipal
    );
    event EscrowRefunded(
        bytes32 indexed orgId,
        address indexed principal,
        uint256 amount,
        bool expired
    );

    modifier nonReentrant() {
        if (_lockState != 1) revert ReentrancyBlocked();
        _lockState = 2;
        _;
        _lockState = 1;
    }

    constructor(address usdcAddress) {
        if (usdcAddress == address(0)) revert InvalidAddress();
        usdc = IERC20(usdcAddress);
    }

    /**
     * @notice Principal locks exact USDC budget cap for a temporary Organization.
     *         Caller must approve `budgetCap` USDC to this contract beforehand.
     */
    function lockEscrow(
        bytes32 orgId,
        uint256 budgetCap,
        uint64 expiresAt,
        address gateVerifier
    ) external nonReentrant {
        if (budgetCap == 0) revert InvalidAmount();
        if (expiresAt <= block.timestamp) revert InvalidExpiry();
        if (orgs[orgId].principal != address(0)) revert OrgAlreadyExists();

        orgs[orgId] = OrgEscrow({
            principal: msg.sender,
            gateVerifier: gateVerifier,
            locked: budgetCap,
            available: budgetCap,
            expiresAt: expiresAt,
            closed: false
        });

        _safeTransferFrom(msg.sender, address(this), budgetCap);
        emit EscrowLocked(orgId, msg.sender, gateVerifier, budgetCap, expiresAt);
    }

    /**
     * @notice Releases task payout with optional warranty holdback.
     *         Only `org.principal` (or designated `org.gateVerifier`) can call.
     */
    function releaseWithHoldback(
        bytes32 orgId,
        bytes32 taskId,
        address recipient,
        uint256 totalAmount,
        uint16 holdbackBps,
        uint64 holdbackDurationSeconds
    ) external nonReentrant {
        OrgEscrow storage org = orgs[orgId];
        if (org.principal == address(0) || org.closed || block.timestamp > org.expiresAt) {
            revert OrgNotActive();
        }
        if (msg.sender != org.principal && (org.gateVerifier == address(0) || msg.sender != org.gateVerifier)) {
            revert Unauthorized();
        }
        if (recipient == address(0)) revert InvalidAddress();
        if (totalAmount == 0) revert InvalidAmount();
        if (holdbackBps > 9999) revert InvalidHoldbackBps();
        if (taskSettled[orgId][taskId]) revert TaskAlreadySettled();
        if (totalAmount > org.available) revert InsufficientEscrow();

        taskSettled[orgId][taskId] = true;
        org.available -= totalAmount;

        uint256 holdbackAmount = (totalAmount * uint256(holdbackBps)) / 10_000;
        uint256 immediateAmount = totalAmount - holdbackAmount;
        uint64 releaseAt = 0;

        if (holdbackAmount > 0) {
            releaseAt = uint64(block.timestamp) + holdbackDurationSeconds;
            holdbacks[orgId][taskId] = Holdback({
                recipient: recipient,
                amount: holdbackAmount,
                releaseAt: releaseAt,
                disputed: false,
                settled: false
            });
        }

        if (immediateAmount > 0) {
            _safeTransfer(recipient, immediateAmount);
        }

        emit PayoutReleased(orgId, taskId, recipient, immediateAmount, holdbackAmount, releaseAt);
    }

    /**
     * @notice Permissionlessly claims a matured, undisputed warranty holdback.
     */
    function claimMaturedHoldback(bytes32 orgId, bytes32 taskId) external nonReentrant {
        Holdback storage hb = holdbacks[orgId][taskId];
        if (hb.amount == 0) revert HoldbackNotFound();
        if (hb.settled) revert HoldbackAlreadySettled();
        if (hb.disputed) revert HoldbackDisputed();
        if (block.timestamp < hb.releaseAt) revert HoldbackNotMatured();

        hb.settled = true;
        _safeTransfer(hb.recipient, hb.amount);
        emit HoldbackClaimed(orgId, taskId, hb.recipient, hb.amount);
    }

    /**
     * @notice Principal freezes an active holdback before it matures.
     */
    function disputeHoldback(bytes32 orgId, bytes32 taskId) external {
        OrgEscrow storage org = orgs[orgId];
        if (msg.sender != org.principal) revert Unauthorized();

        Holdback storage hb = holdbacks[orgId][taskId];
        if (hb.amount == 0) revert HoldbackNotFound();
        if (hb.settled) revert HoldbackAlreadySettled();
        if (hb.disputed) revert HoldbackDisputed();

        hb.disputed = true;
        emit HoldbackDisputedEvent(orgId, taskId, msg.sender, hb.amount);
    }

    /**
     * @notice Principal resolves a frozen dispute either by refunding Principal or paying worker.
     */
    function resolveDispute(bytes32 orgId, bytes32 taskId, bool refundPrincipal) external nonReentrant {
        OrgEscrow storage org = orgs[orgId];
        if (msg.sender != org.principal) revert Unauthorized();

        Holdback storage hb = holdbacks[orgId][taskId];
        if (hb.amount == 0) revert HoldbackNotFound();
        if (hb.settled) revert HoldbackAlreadySettled();
        if (!hb.disputed) revert HoldbackNotDisputed();

        hb.settled = true;
        address beneficiary = refundPrincipal ? org.principal : hb.recipient;
        _safeTransfer(beneficiary, hb.amount);
        emit DisputeResolved(orgId, taskId, beneficiary, hb.amount, refundPrincipal);
    }

    /**
     * @notice Principal closes the org early and reclaims all unspent available USDC.
     *         Active holdbacks remain protected until maturity or dispute resolution.
     */
    function closeAndRefund(bytes32 orgId) external nonReentrant {
        OrgEscrow storage org = orgs[orgId];
        if (msg.sender != org.principal) revert Unauthorized();
        if (org.closed) revert OrgNotActive();

        org.closed = true;
        uint256 refundAmount = org.available;
        org.available = 0;

        if (refundAmount > 0) {
            _safeTransfer(org.principal, refundAmount);
        }
        emit EscrowRefunded(orgId, org.principal, refundAmount, false);
    }

    /**
     * @notice Permissionless TTL auto-refund: once `expiresAt` passes, anyone can trigger
     *         refund of all remaining available USDC directly back to `org.principal`.
     */
    function refundExpired(bytes32 orgId) external nonReentrant {
        OrgEscrow storage org = orgs[orgId];
        if (org.principal == address(0) || org.closed) revert OrgNotActive();
        if (block.timestamp < org.expiresAt) revert OrgNotExpired();

        org.closed = true;
        uint256 refundAmount = org.available;
        org.available = 0;

        if (refundAmount > 0) {
            _safeTransfer(org.principal, refundAmount);
        }
        emit EscrowRefunded(orgId, org.principal, refundAmount, true);
    }

    function _safeTransfer(address to, uint256 value) private {
        (bool ok, bytes memory data) = address(usdc).call(
            abi.encodeWithSelector(IERC20.transfer.selector, to, value)
        );
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) {
            revert TokenTransferFailed();
        }
    }

    function _safeTransferFrom(address from, address to, uint256 value) private {
        (bool ok, bytes memory data) = address(usdc).call(
            abi.encodeWithSelector(IERC20.transferFrom.selector, from, to, value)
        );
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) {
            revert TokenTransferFailed();
        }
    }
}
