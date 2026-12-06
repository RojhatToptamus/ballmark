// SPDX-License-Identifier: Apache-2.0
// Ballmark: official transfer fees, verified by UMA's Optimistic Oracle V3 and published through Wormhole.
// Hackathon prototype. Not audited.
pragma solidity 0.8.24;

interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
}

/// The part of UMA's OptimisticOracleV3 that this contract uses.
interface IOptimisticOracleV3 {
    function assertTruth(
        bytes memory claim, address asserter, address callbackRecipient, address escalationManager,
        uint64 liveness, IERC20 currency, uint256 bond, bytes32 identifier, bytes32 domainId
    ) external returns (bytes32 assertionId);
    function getMinimumBond(address currency) external view returns (uint256);
    function defaultIdentifier() external view returns (bytes32);
}

interface IWormhole {
    function publishMessage(uint32 nonce, bytes memory payload, uint8 consistencyLevel) external payable returns (uint64 sequence);
}

/// Lifecycle of one transfer fee:
///   1. assertTransferFee  Anybody states the fee of a market's player and posts the bond. UMA starts the challenge period.
///   2. challenge period   Anybody can dispute on UMA with an equal bond. A dispute is decided by UMA's vote.
///   3. settlement         Anybody calls `settleAssertion` on UMA after the period (or after the vote). UMA calls
///                         `assertionResolvedCallback` here with the result and pays the bonds.
///   4. publish            For a result of "true", anybody calls `publish`: one Wormhole message with the fee.
/// Nothing leaves this contract before step 4. The contract has no owner and no setter.
contract TransferFeeOracle {
    IOptimisticOracleV3 public immutable oo;
    IWormhole public immutable wormhole;
    IERC20 public immutable currency;
    uint256 public immutable bond;
    uint64 public immutable liveness; // challenge period in seconds
    uint8 public immutable consistencyLevel; // Wormhole: 200 = at once, 201 = safe, any other value = finalized
    bytes32 public immutable identifier;

    /// The Solana side accepts prices from 0.01 to 1,000,000.00 (in units of one million US dollars).
    uint64 public constant MIN_FEE_USD = 10_000;
    uint64 public constant MAX_FEE_USD = 1_000_000_000_000;

    struct Claim {
        bytes32 market; // address of the Ballmark market account on Solana
        uint64 feeUsd; // whole US dollars. On Solana a price of 1.000000 is one million US dollars, so this is the price in E6 units
        uint64 assertedAt; // block time of the assertion. Solana applies fees in this order
        address asserter;
        bool disputed;
        bool resolved;
        bool truthful;
        bool published;
    }
    mapping(bytes32 => Claim) public claims; // by UMA assertion id

    event Asserted(bytes32 indexed assertionId, bytes32 indexed market, uint64 feeUsd, uint64 assertedAt, address asserter, string player, string evidence);
    event Disputed(bytes32 indexed assertionId);
    event Resolved(bytes32 indexed assertionId, bool truthful);
    event Published(bytes32 indexed assertionId, bytes32 indexed market, uint64 sequence);

    constructor(address _oo, address _wormhole, address _currency, uint256 _bond, uint64 _liveness, uint8 _consistencyLevel) {
        oo = IOptimisticOracleV3(_oo);
        wormhole = IWormhole(_wormhole);
        currency = IERC20(_currency);
        bond = _bond;
        liveness = _liveness;
        consistencyLevel = _consistencyLevel;
        identifier = IOptimisticOracleV3(_oo).defaultIdentifier();
        require(_liveness > 0, "liveness is zero");
        require(_bond >= IOptimisticOracleV3(_oo).getMinimumBond(_currency), "bond below UMA's minimum");
    }

    /// The statement that UMA's disputers and voters judge. Built here, so the text and the stored number cannot differ.
    function claimText(bytes32 market, uint64 feeUsd, string calldata player, string calldata evidence) public pure returns (bytes memory) {
        return abi.encodePacked(
            "Ballmark transfer fee, rules version 2. The most recent official disclosure of a completed permanent transfer of the football player ",
            player, " (Ballmark market 0x", _hex(market), " on Solana) states a guaranteed fixed transfer fee equal to ", _decimal(feeUsd),
            " USD. The amount excludes conditional add-ons, sell-on shares, agent fees and payments to the player. An amount stated in another currency is converted with the euro foreign exchange reference rates of the European Central Bank for the date of the official disclosure, or, if the ECB published no rates for that date, for the latest earlier date with published rates. An amount in euros is multiplied by the US dollar rate. An amount in another currency is first divided by that currency's rate and then multiplied by the US dollar rate. The result is rounded down to a whole US dollar. Official disclosure: ",
            evidence,
            ". This claim is false if the disclosure is not official, is not about this player, reports a loan, states another amount or no fixed amount, or is not the player's most recent such disclosure at the time of this assertion."
        );
    }

    /// Step 1. The caller posts the bond (approve this contract first). UMA returns it unless a dispute is lost.
    function assertTransferFee(bytes32 market, uint64 feeUsd, string calldata player, string calldata evidence) external returns (bytes32 assertionId) {
        require(feeUsd >= MIN_FEE_USD && feeUsd <= MAX_FEE_USD, "fee outside the price range");
        require(currency.transferFrom(msg.sender, address(this), bond), "bond transfer failed");
        require(currency.approve(address(oo), bond), "bond approval failed");
        assertionId = oo.assertTruth(claimText(market, feeUsd, player, evidence), msg.sender, address(this), address(0), liveness, currency, bond, identifier, bytes32(0));
        claims[assertionId] = Claim(market, feeUsd, uint64(block.timestamp), msg.sender, false, false, false, false);
        emit Asserted(assertionId, market, feeUsd, uint64(block.timestamp), msg.sender, player, evidence);
    }

    /// Called by UMA when somebody disputes. Must not revert.
    function assertionDisputedCallback(bytes32 assertionId) external {
        require(msg.sender == address(oo), "only UMA");
        claims[assertionId].disputed = true;
        emit Disputed(assertionId);
    }

    /// Step 3, called by UMA at settlement. Must not revert, so it only records the result.
    function assertionResolvedCallback(bytes32 assertionId, bool assertedTruthfully) external {
        require(msg.sender == address(oo), "only UMA");
        Claim storage c = claims[assertionId];
        c.resolved = true;
        c.truthful = assertedTruthfully;
        emit Resolved(assertionId, assertedTruthfully);
    }

    /// Step 4. Anybody: send the verified fee to Solana. `msg.value` must be Wormhole's message fee (0 today).
    function publish(bytes32 assertionId) external payable returns (uint64 sequence) {
        Claim storage c = claims[assertionId];
        // UMA calls back for any assertion that names this contract, also one made on UMA directly: only our own count
        require(c.asserter != address(0), "unknown assertion");
        require(c.resolved && c.truthful, "not verified");
        require(!c.published, "already published");
        c.published = true;
        // 81 bytes: version | market | fee | assertedAt | assertionId   (numbers big-endian)
        sequence = wormhole.publishMessage{value: msg.value}(0, abi.encodePacked(uint8(1), c.market, c.feeUsd, c.assertedAt, assertionId), consistencyLevel);
        emit Published(assertionId, c.market, sequence);
    }

    function _hex(bytes32 v) private pure returns (bytes memory out) {
        bytes16 digits = "0123456789abcdef";
        out = new bytes(64);
        for (uint256 i = 0; i < 32; i++) {
            out[2 * i] = digits[uint8(v[i]) >> 4];
            out[2 * i + 1] = digits[uint8(v[i]) & 0x0f];
        }
    }

    function _decimal(uint256 v) private pure returns (bytes memory out) {
        if (v == 0) return "0";
        uint256 n;
        for (uint256 t = v; t != 0; t /= 10) n++;
        out = new bytes(n);
        for (; v != 0; v /= 10) out[--n] = bytes1(uint8(48 + (v % 10)));
    }
}
