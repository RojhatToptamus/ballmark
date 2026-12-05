// SPDX-License-Identifier: Apache-2.0
// Test only. Stands in for UMA's vote (the "Oracle" that OptimisticOracleV3 asks when an assertion is disputed), so a
// local fork can decide a dispute at once. The test decides the answer.
pragma solidity 0.8.24;

contract MockVote {
    mapping(bytes32 => int256) private answers;
    mapping(bytes32 => bool) private answered;
    bytes32 public lastRequest;

    function _key(bytes32 identifier, uint256 time, bytes memory ancillaryData) private pure returns (bytes32) {
        return keccak256(abi.encode(identifier, time, ancillaryData));
    }
    function requestPrice(bytes32 identifier, uint256 time, bytes memory ancillaryData) external {
        lastRequest = _key(identifier, time, ancillaryData);
    }
    function hasPrice(bytes32 identifier, uint256 time, bytes memory ancillaryData) external view returns (bool) {
        return answered[_key(identifier, time, ancillaryData)];
    }
    function getPrice(bytes32 identifier, uint256 time, bytes memory ancillaryData) external view returns (int256) {
        bytes32 k = _key(identifier, time, ancillaryData);
        require(answered[k], "no answer yet");
        return answers[k];
    }
    /// Decide the dispute requested last: `truthful` = the assertion was true.
    function decideLast(bool truthful) external {
        answered[lastRequest] = true;
        answers[lastRequest] = truthful ? int256(1e18) : int256(0);
    }
}
