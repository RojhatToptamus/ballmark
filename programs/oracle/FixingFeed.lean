/-
  Percolator.FixingFeed (Ballmark). Not audited.

  Owns ONE price feed account per market, in the "Custom" format that upstream `Percolator.EwmaOracle` reads
  (`FeedOff`: magic "FEED", price, conf, publishSlot in bytes 0..31).

  EwmaOracle (`MODE_AFTER_HOURS`, `feedKind = Custom`, this account as `liveFeed`) does the rest:
    * feed fresh (`curSlot - publishSlot <= maxFeedAge`)  ->  each crank steps the mark toward `price`: a FIXING.
    * feed stale                                           ->  each crank follows the trade premium: INTERNAL pricing.

  The price changes in two ways only:
    1 Publish  Anybody presents a Wormhole `PostedVAA` account. The Wormhole core program creates such an account
               only after it verified the guardian signatures. The emitter must be the EVM contract fixed at `Init`
               and the payload must be a verified transfer fee for this market, newer than the last one applied.
    3 Open     The admin fixed at `Init` sets the opening price, only while the market is closed (`maxOi = 1`) and
               holds no position above one raw unit per side. This is the price of the opening auction.
  `Touch` (anybody) keeps the feed fresh while the mark has not reached the price, and ends the fixing when it has.
  The feed then goes stale by itself after `maxFeedAge` slots and internal pricing resumes.

  Instructions
    0 Init     accounts: feed (W, signer, 224 zero bytes, owned by this program), wormholeProgram (R), market (R), admin (R)
               data (48 B): [0] op, [8..16] emitterChain (u64 LE, Wormhole chain id), [16..48] emitterAddress
    1 Publish  accounts: feed (W), postedVaa (R)
    2 Touch    accounts: feed (W), market (R)
    3 Open     accounts: feed (W), market (R), admin (signer)        data (16 B): [0] op, [8..16] price (u64 LE)

  Wormhole payload (81 bytes; numbers big-endian, as Solidity `abi.encodePacked` writes them):
    [0] version = 1 | [1..33] market address | [33..41] fee (u64, whole US dollar = price in E6 units)
    | [41..49] assertedAt (u64, unix seconds of the UMA assertion) | [49..81] UMA assertion id
-/
import LeanSVM
import Percolator.Layout
import Percolator.OracleAdapter

namespace Percolator.FixingFeed

open LeanSVM
open LeanSVM.Input
open LeanSVM.Math
open LeanSVM.CPI
open Percolator
open Percolator.OracleAdapter

namespace FErr
  def notWormhole  : UInt64 := 800 -- the message account is not owned by the pinned Wormhole core program
  def badVaa       : UInt64 := 801 -- not a PostedVAA, or the payload has the wrong shape
  def wrongEmitter : UInt64 := 802 -- another chain or another contract sent this message
  def notNewer     : UInt64 := 803 -- this message, or a newer one, was already applied
  def wrongMarket  : UInt64 := 804
  def badPrice     : UInt64 := 805
  def notActive    : UInt64 := 806 -- no fixing in progress
  def notClosed    : UInt64 := 807 -- Open needs a closed market without positions
end FErr

/- The feed account: the 32 bytes EwmaOracle reads, then this program's immutable configuration and its state. -/
namespace FfOff
  def size           : UInt64 := 224
  -- 0..31: `FeedOff` (magic u32 @0, price @8, conf @16, publishSlot @24)
  def wormholeProg   : UInt64 := 32  -- Pubkey, immutable
  def emitterAddress : UInt64 := 64  -- [u8; 32], immutable
  def market         : UInt64 := 96  -- Pubkey, immutable
  def admin          : UInt64 := 128 -- Pubkey, immutable
  def assertionId    : UInt64 := 160 -- [u8; 32]: UMA assertion of the last fee applied (zero after Open)
  def emitterChain   : UInt64 := 192 -- u64, immutable
  def assertedAt     : UInt64 := 200 -- u64: assertion time of the last fee applied
  def active         : UInt64 := 208 -- u64: 1 while the mark has not reached `price`
  def fixings        : UInt64 := 216 -- u64: number of verified fees applied
end FfOff

/- Offsets inside the Wormhole core bridge's `PostedVAA` account. -/
namespace VaaOff
  def emitterChain : UInt64 := 57
  def emitter      : UInt64 := 59
  def payloadLen   : UInt64 := 91
  def payload      : UInt64 := 95
end VaaOff

def PAYLOAD_LEN : UInt64 := 81

def loadU64BE (p : Ptr) (off : UInt64) : SolanaM UInt64 := do
  let b0 := (← loadU8 p off).toUInt64
  let b1 := (← loadU8 p (off + 1)).toUInt64
  let b2 := (← loadU8 p (off + 2)).toUInt64
  let b3 := (← loadU8 p (off + 3)).toUInt64
  let b4 := (← loadU8 p (off + 4)).toUInt64
  let b5 := (← loadU8 p (off + 5)).toUInt64
  let b6 := (← loadU8 p (off + 6)).toUInt64
  let b7 := (← loadU8 p (off + 7)).toUInt64
  return (b0 <<< 56) ||| (b1 <<< 48) ||| (b2 <<< 40) ||| (b3 <<< 32) ||| (b4 <<< 24) ||| (b5 <<< 16) ||| (b6 <<< 8) ||| b7

/-- The initialized feed account of this program, writable. Returns its data pointer. -/
def checkFeed (feed : AccountView) (progId : Ptr) : SolanaM Ptr := do
  SolanaM.require ((← rawLoadU8 feed) == ABI.nonDupMarker) PErr.aliasedAccounts
  SolanaM.require (← AccountView.isWritable feed) Err.invalidAccountData
  SolanaM.require (← pubkeyEq (AccountView.ownerPtr feed) progId) Err.illegalOwner
  SolanaM.require ((← AccountView.dataLen feed) == FfOff.size) Err.invalidAccountData
  let d := AccountView.dataPtr feed
  SolanaM.require ((← loadU32 d FeedOff.magic) == MAGIC_FEED) PErr.invalidMagic
  return d

/-- The market account fixed at `Init`. Returns its data pointer. -/
def checkMarket (mkt : AccountView) (d : Ptr) : SolanaM Ptr := do
  SolanaM.require ((← rawLoadU8 mkt) == ABI.nonDupMarker) PErr.aliasedAccounts
  SolanaM.require (← pubkeyEq (AccountView.keyPtr mkt) (d + FfOff.market)) FErr.wrongMarket
  SolanaM.require ((← AccountView.dataLen mkt) == MktOff.size) Err.invalidAccountData
  return AccountView.dataPtr mkt

def handleInit (input : Ptr) : SolanaM Unit := do
  let (n, feed, ix, progId) ← parseIxOnly input
  SolanaM.require (n >= 4) Err.notEnoughAccountKeys
  SolanaM.require (ix.len >= 48) Err.invalidInstructionData
  let whProg ← AccountView.nextCursor feed
  let mkt    ← AccountView.nextCursor whProg
  let admin  ← AccountView.nextCursor mkt
  SolanaM.require ((← rawLoadU8 feed) == ABI.nonDupMarker && (← rawLoadU8 whProg) == ABI.nonDupMarker &&
                   (← rawLoadU8 mkt) == ABI.nonDupMarker && (← rawLoadU8 admin) == ABI.nonDupMarker) PErr.aliasedAccounts
  SolanaM.require (← AccountView.isSigner feed) Err.missingRequiredSignature
  SolanaM.require (← AccountView.isWritable feed) Err.invalidAccountData
  SolanaM.require (← pubkeyEq (AccountView.ownerPtr feed) progId) Err.illegalOwner
  SolanaM.require ((← AccountView.dataLen feed) == FfOff.size) Err.invalidAccountData
  let d := AccountView.dataPtr feed
  SolanaM.require ((← loadU32 d FeedOff.magic) == 0) Err.accountAlreadyInitialized
  SolanaM.require (← AccountView.isExecutable whProg) PErr.invalidParams
  SolanaM.require ((← AccountView.dataLen mkt) == MktOff.size) Err.invalidAccountData
  zeroWords d 0 (FfOff.size >>> 3)
  storeU32 d FeedOff.magic MAGIC_FEED
  pubkeyCopy (d + FfOff.wormholeProg)   (AccountView.keyPtr whProg)
  pubkeyCopy (d + FfOff.emitterAddress) (ix.ptr + 16)
  pubkeyCopy (d + FfOff.market)         (AccountView.keyPtr mkt)
  pubkeyCopy (d + FfOff.admin)          (AccountView.keyPtr admin)
  storeU64 d FfOff.emitterChain (← loadU64 ix.ptr 8)

/-- Op 1, anybody: apply a verified transfer fee from a Wormhole message. -/
def handlePublish (input : Ptr) : SolanaM Unit := do
  let (n, feed, _, progId) ← parseIxOnly input
  SolanaM.require (n >= 2) Err.notEnoughAccountKeys
  let vaa ← AccountView.nextCursor feed
  let d ← checkFeed feed progId
  SolanaM.require ((← rawLoadU8 vaa) == ABI.nonDupMarker) PErr.aliasedAccounts
  -- Only the Wormhole core program can create an account that it owns, and it writes a "vaa" account only after it
  -- verified the guardian signatures. The owner is therefore the proof that the guardians signed this message.
  SolanaM.require (← pubkeyEq (AccountView.ownerPtr vaa) (d + FfOff.wormholeProg)) FErr.notWormhole
  let v := AccountView.dataPtr vaa
  SolanaM.require ((← AccountView.dataLen vaa) == VaaOff.payload + PAYLOAD_LEN) FErr.badVaa
  SolanaM.require ((← loadU8 v 0) == 0x76 && (← loadU8 v 1) == 0x61 && (← loadU8 v 2) == 0x61) FErr.badVaa -- "vaa"
  SolanaM.require ((← loadU32 v VaaOff.payloadLen).toUInt64 == PAYLOAD_LEN) FErr.badVaa
  SolanaM.require ((← loadU16 v VaaOff.emitterChain).toUInt64 == (← loadU64 d FfOff.emitterChain)) FErr.wrongEmitter
  SolanaM.require (← pubkeyEq (v + VaaOff.emitter) (d + FfOff.emitterAddress)) FErr.wrongEmitter
  let p := v + VaaOff.payload
  SolanaM.require ((← loadU8 p 0) == 1) FErr.badVaa
  SolanaM.require (← pubkeyEq (p + 1) (d + FfOff.market)) FErr.wrongMarket
  let price ← loadU64BE p 33
  let time  ← loadU64BE p 41
  SolanaM.require (price >= BPS_DEN && price <= MAX_PRICE) FErr.badPrice
  -- Assertion times only go forward: no message is applied twice and an older fee never replaces a newer one.
  SolanaM.require (time > (← loadU64 d FfOff.assertedAt)) FErr.notNewer
  let (curSlot, _) ← getClockSlotAndTs
  storeU64 d FeedOff.price price
  storeU64 d FeedOff.conf 0
  storeU64 d FeedOff.publishSlot curSlot
  pubkeyCopy (d + FfOff.assertionId) (p + 49)
  storeU64 d FfOff.assertedAt time
  storeU64 d FfOff.active 1
  storeU64 d FfOff.fixings ((← loadU64 d FfOff.fixings) + 1)

/-- Op 2, anybody: while the mark has not reached the price, keep the feed fresh; once it has, end the fixing. -/
def handleTouch (input : Ptr) : SolanaM Unit := do
  let (n, feed, _, progId) ← parseIxOnly input
  SolanaM.require (n >= 2) Err.notEnoughAccountKeys
  let mkt ← AccountView.nextCursor feed
  let d ← checkFeed feed progId
  let m ← checkMarket mkt d
  SolanaM.require ((← loadU64 d FfOff.active) == 1) FErr.notActive
  if (← loadU64 m MktOff.markPrice) == (← loadU64 d FeedOff.price) then
    storeU64 d FfOff.active 0
  else
    let (curSlot, _) ← getClockSlotAndTs
    storeU64 d FeedOff.publishSlot curSlot

/-- Op 3, admin: the opening price of a closed market without positions. -/
def handleOpen (input : Ptr) : SolanaM Unit := do
  let (n, feed, ix, progId) ← parseIxOnly input
  SolanaM.require (n >= 3) Err.notEnoughAccountKeys
  SolanaM.require (ix.len >= 16) Err.invalidInstructionData
  let mkt   ← AccountView.nextCursor feed
  let admin ← AccountView.nextCursor mkt
  let d ← checkFeed feed progId
  let m ← checkMarket mkt d
  SolanaM.require ((← rawLoadU8 admin) == ABI.nonDupMarker) PErr.aliasedAccounts
  SolanaM.require (← AccountView.isSigner admin) Err.missingRequiredSignature
  SolanaM.require (← pubkeyEq (AccountView.keyPtr admin) (d + FfOff.admin)) PErr.unauthorized
  -- `maxOi = 1` is the product's closed state. It still admits one raw unit (0.000001) per side.
  SolanaM.require ((← loadU64 m MktOff.maxOi) == 1 && (← loadU64 m MktOff.oiLong) <= 1 &&
                   (← loadU64 m MktOff.oiShort) <= 1) FErr.notClosed
  let price ← loadU64 ix.ptr 8
  SolanaM.require (price >= BPS_DEN && price <= MAX_PRICE) FErr.badPrice
  let (curSlot, _) ← getClockSlotAndTs
  storeU64 d FeedOff.price price
  storeU64 d FeedOff.conf 0
  storeU64 d FeedOff.publishSlot curSlot
  zeroWords d FfOff.assertionId 4
  storeU64 d FfOff.active 1

def dispatch (input : Ptr) : SolanaM Unit := do
  let (_, _, ix, _) ← parseIxOnly input
  SolanaM.require (ix.len >= 1) Err.invalidInstructionData
  let op ← loadU8 ix.ptr 0
  if op == 0 then handleInit input
  else if op == 1 then handlePublish input
  else if op == 2 then handleTouch input
  else if op == 3 then handleOpen input
  else SolanaM.fail PErr.invalidInstruction

def entrypoint (input : Ptr) (s : SvmState) : UInt64 × SvmState :=
  SolanaM.runEntry (dispatch input) s

end Percolator.FixingFeed
