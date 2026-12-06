import Kit

/-!
# Decide, the on-chain program

Parimutuel markets that settle from on-chain data. The rules are the ones proven in `Decide/` (the model):
this file is the same market in 64-bit numbers, reading real mainnet accounts (layouts in `docs/accounts.md`).

## Accounts the program owns

Market (160 bytes; created by the client with this program as owner, then initialized by `create`):

    [0..8]    magic "DECIDEMK"
    [8]       kind (1 burn, 2 SOL price, 3 wallet holds, 4 pump.fun graduation, 5 Meteora DBC graduation)
    [9]       status (0 open, 1 YES, 2 NO, 3 refund)        [10] fee sent (0 / 1)
    [16..24]  bets close (unix s)                            [24..32] deadline T (unix s)
    [32..64]  subject account (mint, token account, pump.fun curve or DBC pool; unused for price)
    [64..96]  aux key (the mint's token program, for burn and wallet-hold markets)
    [96..104] threshold (supply N, balance A, or price P in Pyth units of 1e-8 USD)
    [104..112] YES pot   [112..120] NO pot   [120..128] paid out   [128..136] base lamports (rent)

Position (96 bytes; one per bettor and market; created by the client with this program as owner):

    [0..8] magic "DECIDEPS"  [8..40] market  [40..72] owner (who is paid)  [72..80] YES stake  [80..88] NO stake
    [88] claimed

The market's own lamports are the vault: everything above `base` belongs to bettors (and the fee).

## Instructions (first byte of the instruction data)

* 0 `create`: `[0, kind, bump, _×5, closes u64, deadline u64, threshold u64, key32]`.
  Accounts: market (W), creator (S), then: burn `mint`; holds `token account, mint` (key32 = wallet);
  pump.fun `curve` (key32 = mint); DBC `pool`; price nothing.
* 1 `bet`: `[1, side (1 YES / 2 NO), _×6, amount u64]`. Accounts: market (W), position (W), bettor (S, W),
  System program, then the subject account (not for price markets).
* 2 `settle`: `[2]`. Accounts: market (W), the subject account (price: a Pyth SOL/USD price update).
* 3 `claim`: `[3]`. Accounts: market (W), position (W), the position's owner (W). Anyone may send it.
* 4 `sweep`: `[4]`. Accounts: market (W), treasury (W).
-/

namespace Program

open LeanSVM LeanSVM.Math LeanSVM.CPI Kit

/-! ## Layout -/

abbrev mSize : UInt64 := 160
abbrev oKind : UInt64 := 8
abbrev oStatus : UInt64 := 9
abbrev oSwept : UInt64 := 10
abbrev oCloses : UInt64 := 16
abbrev oDeadline : UInt64 := 24
abbrev oSubject : UInt64 := 32
abbrev oAux : UInt64 := 64
abbrev oThreshold : UInt64 := 96
abbrev oYes : UInt64 := 104
abbrev oNo : UInt64 := 112
abbrev oPaid : UInt64 := 120
abbrev oBase : UInt64 := 128
abbrev magicMarket : UInt64 := 0x4b4d454449434544

abbrev pSize : UInt64 := 96
abbrev pMarket : UInt64 := 8
abbrev pOwner : UInt64 := 40
abbrev pYes : UInt64 := 72
abbrev pNo : UInt64 := 80
abbrev pClaimed : UInt64 := 88
abbrev magicPosition : UInt64 := 0x5350454449434544

abbrev kindBurn : UInt8 := 1
abbrev kindPrice : UInt8 := 2
abbrev kindHolds : UInt8 := 3
abbrev kindPump : UInt8 := 4
abbrev kindDbc : UInt8 := 5

/-- Readings: 0 not settleable yet, 1 YES, 2 NO, 3 unclear. Statuses use 1, 2, 3 the same way. -/
abbrev rWait : UInt8 := 0
abbrev rYes : UInt8 := 1
abbrev rNo : UInt8 := 2
abbrev rUnclear : UInt8 := 3

/-- Errors of this program (custom codes). -/
abbrev errClosed : UInt64 := Err.custom 1      -- bets are closed, or the result is already known
abbrev errNotSettleable : UInt64 := Err.custom 2
abbrev errSettled : UInt64 := Err.custom 3
abbrev errNotSettled : UInt64 := Err.custom 4
abbrev errClaimed : UInt64 := Err.custom 5
abbrev errNothingToClaim : UInt64 := Err.custom 6
abbrev errBadSubject : UInt64 := Err.custom 7  -- an account isn't the one the market reads
abbrev errBadTimes : UInt64 := Err.custom 8
/-- 366 days, in seconds: the furthest a deadline can be. -/
abbrev maxSpan : UInt64 := 31622400
abbrev errFeeSent : UInt64 := Err.custom 9
abbrev errMintAuthority : UInt64 := Err.custom 10
abbrev errNotCreator : UInt64 := Err.custom 11     -- this wallet can't open markets

/-! ## Fixed keys (as little-endian 64-bit words) -/

abbrev PUMP0 : UInt64 := 0xcf5a6693f6e05601
abbrev PUMP1 : UInt64 := 0xaa5b17bf6815db44
abbrev PUMP2 : UInt64 := 0x3bffd2f597cb8951
abbrev PUMP3 : UInt64 := 0xb0186dfdb62b5d65
abbrev DBC0 : UInt64 := 0xb7b1f724a50c6009
abbrev DBC1 : UInt64 := 0x33a03a97c3b1ccd6
abbrev DBC2 : UInt64 := 0xb5c91c60da03190d
abbrev DBC3 : UInt64 := 0x49d1cab462c6e3de
abbrev PYTH0 : UInt64 := 0x48a6f752bbfab70c
abbrev PYTH1 : UInt64 := 0x908b019a7d315bbb
abbrev PYTH2 : UInt64 := 0x01fefa744702cb57
abbrev PYTH3 : UInt64 := 0x815838cc98dfc4e6
abbrev ATA0 : UInt64 := 0xf189244e8f25978c
abbrev ATA1 : UInt64 := 0x830d8e1429103dbb
abbrev ATA2 : UInt64 := 0x8410ffda99135a0b
abbrev ATA3 : UInt64 := 0x59f8e9dbd87b8e04
/-- Pyth's SOL/USD feed ID. -/
abbrev FEED0 : UInt64 := 0xa4eb2cda6f8b0def
abbrev FEED1 : UInt64 := 0x39dad195405da11d
abbrev FEED2 : UInt64 := 0xbcc7c6d08e2f0d2a
abbrev FEED3 : UInt64 := 0x6db580c2c8fa4c0f
/-- Where the fee goes: GPNMQfA6yTsoH5CeS8NijgqqkQYJG5pCk8Re3Eiv91bp, as four little-endian words. -/
abbrev TREASURY0 : UInt64 := 0x800fee0d6d399ae4
abbrev TREASURY1 : UInt64 := 0x3390d624bedc4175
abbrev TREASURY2 : UInt64 := 0x5de16814428a369a
abbrev TREASURY3 : UInt64 := 0x5303a24f1d37c140

abbrev discPump : UInt64 := 0x60acd86037f8b717
abbrev discDbc : UInt64 := 0x5c774562d105e0d5
abbrev discPyth : UInt64 := 0xcdf47e9d6323f122

/-! ## What each market reads (the model's rules in `Decide/Resolve.lean`, in 64-bit numbers) -/

@[inline] def readBurn (supply n now t : UInt64) : UInt8 :=
  if supply < n then rYes else if t ≤ now then rNo else rWait

@[inline] def readHolds (bal a now t : UInt64) : UInt8 :=
  if now < t then (if bal < a then rNo else rWait) else if a ≤ bal then rYes else rNo

@[inline] def readPump (complete : Bool) (now t : UInt64) : UInt8 :=
  if complete then rYes else if t ≤ now then rNo else rWait

@[inline] def readDbc (progress : UInt8) (finish now t : UInt64) : UInt8 :=
  if 1 ≤ progress && finish ≤ t then rYes else if t ≤ now then rNo else rWait

/-- How long after the deadline a Pyth update still counts, and after how long an unsettled price market refunds. -/
abbrev priceWindow : UInt64 := 120
abbrev priceGrace : UInt64 := 86400

/-- `price` is Pyth's i64 (as its 64-bit pattern): a negative one is unclear. `p - conf` and `p + conf` are taken
without wrapping. An update from outside the window counts for nothing, until a day after `t`: then the market is
unclear, so it refunds. -/
@[inline] def readPrice (price conf pub p t now : UInt64) : UInt8 :=
  if pub < t || t + priceWindow < pub || t + priceWindow < t then
    (if t + priceGrace ≤ now && t ≤ t + priceGrace then rUnclear else rWait)
  else if price ≥ 0x8000000000000000 then rUnclear
  else if conf < price && p < price - conf then rYes
  else if price + conf ≥ price && price + conf < p then rNo
  else rUnclear

/-! ## Small helpers -/

/-- The key at `p` equals the four words. -/
@[noinline] def keyIs (p : Ptr) (w0 w1 w2 w3 : UInt64) : SolanaM Bool := do
  let a ← loadU64 p 0
  let b ← loadU64 p 8
  let c ← loadU64 p 16
  let d ← loadU64 p 24
  return a == w0 && b == w1 && c == w2 && d == w3

@[inline] def storeKeyWords (p : Ptr) (w0 w1 w2 w3 : UInt64) : SolanaM Unit := do
  storeU64 p 0 w0
  storeU64 p 8 w1
  storeU64 p 16 w2
  storeU64 p 24 w3

/-- The clock's unix timestamp. -/
@[noinline] def nowUnix : SolanaM UInt64 := do
  let buf ← stackAlloc 40
  let rc ← getClock buf
  SolanaM.require (rc == 0) Err.invalidArgument
  loadU64 buf 32

/-- The next account in the input, which must not repeat an earlier one. -/
@[inline] def next (acc : AccountView) : SolanaM AccountView := do
  let a ← AccountView.nextCursor acc
  AccountView.requireNonDup a
  return a

/-- An initialized market owned by this program. -/
@[noinline] def checkMarket (m : AccountView) (progId : Ptr) : SolanaM Unit := do
  SolanaM.require (← AccountView.isWritable m) Err.invalidAccountData
  SolanaM.require (← pubkeyEq (AccountView.ownerPtr m) progId) Err.illegalOwner
  SolanaM.require ((← AccountView.dataLen m) == mSize) Err.invalidAccountData
  SolanaM.require ((← AccountView.readDataU64 m 0) == magicMarket) Err.uninitializedAccount

/-- `sha256(slices)` written at `out`: `slices` holds `n` (pointer, length) pairs. -/
@[noinline] def hashSlices (slices n out : Ptr) : SolanaM Unit := do
  let rc ← sha256 slices n out
  SolanaM.require (rc == 0) Err.invalidArgument

/-- Is `key` the program address of `seeds… ‖ bump` under the program whose key is at `prog`? It recomputes
Solana's `create_program_address` hash (the account exists and is owned by that program, so it is a real
address of that program; no curve check is needed). `seeds` are up to three (pointer, length) pairs. -/
@[noinline] def isPda (key : Ptr) (s0 l0 s1 l1 s2 l2 nSeeds : UInt64) (bumpPtr prog : Ptr) : SolanaM Bool := do
  let buf ← stackAlloc 168
  -- "ProgramDerivedAddress" (21 bytes) at buf + 0
  storeU64 buf 0 0x446d6172676f7250
  storeU64 buf 8 0x6441646576697265
  storeU64 buf 16 0x0000007373657264
  let sl := buf + 24      -- up to 6 slices of 16 bytes: seeds, bump, program, marker
  storeU64 sl 0 s0
  storeU64 sl 8 l0
  storeU64 sl 16 s1
  storeU64 sl 24 l1
  storeU64 sl 32 s2
  storeU64 sl 40 l2
  let tail := sl + nSeeds * 16
  storeU64 tail 0 bumpPtr
  storeU64 tail 8 1
  storeU64 tail 16 prog
  storeU64 tail 24 32
  storeU64 tail 32 buf
  storeU64 tail 40 21
  let out := buf + 136
  hashSlices sl (nSeeds + 3) out
  pubkeyEq out key

/-! ## Reading the market's subject account -/

/-- The reading of a burn, wallet-hold or graduation market from its subject account, now. -/
@[noinline] def readSubject (m subj : AccountView) (now : UInt64) : SolanaM UInt8 := do
  let d := AccountView.dataPtr m
  SolanaM.require (← pubkeyEq (AccountView.keyPtr subj) (d + oSubject)) errBadSubject
  let kind ← AccountView.readDataU8 m oKind
  let t ← AccountView.readDataU64 m oDeadline
  let th ← AccountView.readDataU64 m oThreshold
  let len ← AccountView.dataLen subj
  if kind == kindBurn then
    SolanaM.require (← pubkeyEq (AccountView.ownerPtr subj) (d + oAux)) errBadSubject
    SolanaM.require (len ≥ 82) errBadSubject
    let supply ← AccountView.readDataU64 subj 36
    return readBurn supply th now t
  else if kind == kindHolds then
    -- a closed token account (owned by the System program, no data) holds nothing
    if (← keyIs (AccountView.ownerPtr subj) 0 0 0 0) then
      SolanaM.require (len == 0) errBadSubject
      return readHolds 0 th now t
    else
      SolanaM.require (← pubkeyEq (AccountView.ownerPtr subj) (d + oAux)) errBadSubject
      SolanaM.require (len ≥ 165) errBadSubject
      let bal ← AccountView.readDataU64 subj 64
      return readHolds bal th now t
  else if kind == kindPump then
    SolanaM.require (← keyIs (AccountView.ownerPtr subj) PUMP0 PUMP1 PUMP2 PUMP3) errBadSubject
    SolanaM.require (len ≥ 49) errBadSubject
    SolanaM.require ((← AccountView.readDataU64 subj 0) == discPump) errBadSubject
    let complete ← AccountView.readDataU8 subj 48
    return readPump (complete != 0) now t
  else if kind == kindDbc then
    SolanaM.require (← keyIs (AccountView.ownerPtr subj) DBC0 DBC1 DBC2 DBC3) errBadSubject
    SolanaM.require (len == 424) errBadSubject
    SolanaM.require ((← AccountView.readDataU64 subj 0) == discDbc) errBadSubject
    let progress ← AccountView.readDataU8 subj 308
    let finish ← AccountView.readDataU64 subj 344
    return readDbc progress finish now t
  else
    SolanaM.fail errBadSubject

/-- The reading of a SOL price market from a Pyth price update. -/
@[noinline] def readPyth (m upd : AccountView) (now : UInt64) : SolanaM UInt8 := do
  SolanaM.require (← keyIs (AccountView.ownerPtr upd) PYTH0 PYTH1 PYTH2 PYTH3) errBadSubject
  SolanaM.require ((← AccountView.dataLen upd) ≥ 101) errBadSubject
  SolanaM.require ((← AccountView.readDataU64 upd 0) == discPyth) errBadSubject
  SolanaM.require ((← AccountView.readDataU8 upd 40) == 1) errBadSubject           -- fully verified
  SolanaM.require (← keyIs (AccountView.dataPtr upd + 41) FEED0 FEED1 FEED2 FEED3) errBadSubject
  SolanaM.require ((← AccountView.readDataU32 upd 89) == 0xFFFFFFF8) errBadSubject -- exponent −8
  let price ← AccountView.readDataU64 upd 73
  let conf ← AccountView.readDataU64 upd 81
  let pub ← AccountView.readDataU64 upd 93
  let p ← AccountView.readDataU64 m oThreshold
  let t ← AccountView.readDataU64 m oDeadline
  return readPrice price conf pub p t now

/-! ## Instructions -/

/-- Checks the subject of a new market and returns the aux key's source (or the market's own key when unused). -/
@[noinline] def create (a0 : AccountView) (progId ix : Ptr) (ixLen : UInt64) : SolanaM Unit := do
  SolanaM.require (ixLen == 64) Err.invalidInstructionData
  let m := a0
  let creator ← next m
  SolanaM.require (← AccountView.isSigner creator) Err.missingRequiredSignature
  -- For now only the treasury wallet opens markets (later: holders of the token too).
  SolanaM.require (← keyIs (AccountView.keyPtr creator) TREASURY0 TREASURY1 TREASURY2 TREASURY3) errNotCreator
  SolanaM.require (← AccountView.isWritable m) Err.invalidAccountData
  SolanaM.require (← pubkeyEq (AccountView.ownerPtr m) progId) Err.illegalOwner
  SolanaM.require ((← AccountView.dataLen m) == mSize) Err.invalidAccountData
  SolanaM.require ((← AccountView.readDataU64 m 0) == 0) Err.accountAlreadyInitialized
  let kind ← loadU8 ix 1
  let closes ← loadU64 ix 8
  let deadline ← loadU64 ix 16
  let threshold ← loadU64 ix 24
  let now ← nowUnix
  -- The deadline is at most 366 days out, so every market can settle (and its time math never nears 2^64).
  SolanaM.require (now < closes && closes ≤ deadline && deadline - now ≤ maxSpan) errBadTimes
  let d := AccountView.dataPtr m
  if kind == kindBurn then
    let mint ← next creator
    SolanaM.require (← keyIs (AccountView.ownerPtr mint) TOKEN_PROG_W0 TOKEN_PROG_W1 TOKEN_PROG_W2 TOKEN_PROG_W3
      <||> keyIs (AccountView.ownerPtr mint) TOKEN_2022_W0 TOKEN_2022_W1 TOKEN_2022_W2 TOKEN_2022_W3) errBadSubject
    SolanaM.require ((← AccountView.dataLen mint) ≥ 82) errBadSubject
    SolanaM.require ((← AccountView.readDataU8 mint 45) == 1) errBadSubject
    -- no mint authority, so the supply can only go down
    SolanaM.require ((← AccountView.readDataU32 mint 0) == 0) errMintAuthority
    pubkeyCopy (d + oSubject) (AccountView.keyPtr mint)
    pubkeyCopy (d + oAux) (AccountView.ownerPtr mint)
  else if kind == kindHolds then
    let ata ← next creator
    let mint ← next ata
    SolanaM.require (← keyIs (AccountView.ownerPtr mint) TOKEN_PROG_W0 TOKEN_PROG_W1 TOKEN_PROG_W2 TOKEN_PROG_W3
      <||> keyIs (AccountView.ownerPtr mint) TOKEN_2022_W0 TOKEN_2022_W1 TOKEN_2022_W2 TOKEN_2022_W3) errBadSubject
    -- the token account is the wallet's associated token account: [wallet, token program, mint] under ATA
    let ataProg ← stackAlloc 32
    storeKeyWords ataProg ATA0 ATA1 ATA2 ATA3
    let ok ← isPda (AccountView.keyPtr ata) (ix + 32) 32 (AccountView.ownerPtr mint) 32 (AccountView.keyPtr mint) 32
      3 (ix + 2) ataProg
    SolanaM.require ok errBadSubject
    pubkeyCopy (d + oSubject) (AccountView.keyPtr ata)
    pubkeyCopy (d + oAux) (AccountView.ownerPtr mint)
  else if kind == kindPump then
    let curve ← next creator
    SolanaM.require (← keyIs (AccountView.ownerPtr curve) PUMP0 PUMP1 PUMP2 PUMP3) errBadSubject
    SolanaM.require ((← AccountView.dataLen curve) ≥ 49) errBadSubject
    SolanaM.require ((← AccountView.readDataU64 curve 0) == discPump) errBadSubject
    -- the curve is pump.fun's ["bonding-curve", mint] address
    let buf ← stackAlloc 48
    storeU64 buf 0 0x2d676e69646e6f62   -- "bonding-"
    storeU64 buf 8 0x0000006576727563   -- "curve"
    storeKeyWords (buf + 16) PUMP0 PUMP1 PUMP2 PUMP3
    let ok ← isPda (AccountView.keyPtr curve) buf 13 (ix + 32) 32 0 0 2 (ix + 2) (buf + 16)
    SolanaM.require ok errBadSubject
    pubkeyCopy (d + oSubject) (AccountView.keyPtr curve)
  else if kind == kindDbc then
    let pool ← next creator
    SolanaM.require (← keyIs (AccountView.ownerPtr pool) DBC0 DBC1 DBC2 DBC3) errBadSubject
    SolanaM.require ((← AccountView.dataLen pool) == 424) errBadSubject
    SolanaM.require ((← AccountView.readDataU64 pool 0) == discDbc) errBadSubject
    pubkeyCopy (d + oSubject) (AccountView.keyPtr pool)
  else
    SolanaM.require (kind == kindPrice) Err.invalidInstructionData
  AccountView.writeDataU8 m oKind kind
  AccountView.writeDataU64 m oCloses closes
  AccountView.writeDataU64 m oDeadline deadline
  AccountView.writeDataU64 m oThreshold threshold
  AccountView.writeDataU64 m oBase (← AccountView.lamports m)
  AccountView.writeDataU64 m 0 magicMarket

@[noinline] def bet (a0 : AccountView) (progId ix : Ptr) (ixLen : UInt64) : SolanaM Unit := do
  SolanaM.require (ixLen == 16) Err.invalidInstructionData
  let m := a0
  let pos ← next m
  let bettor ← next pos
  let sysProg ← next bettor
  checkMarket m progId
  checkSystemProg sysProg
  SolanaM.require (← AccountView.isSigner bettor) Err.missingRequiredSignature
  SolanaM.require (← AccountView.isWritable bettor) Err.invalidAccountData
  let side ← loadU8 ix 1
  let amt ← loadU64 ix 8
  SolanaM.require ((side == rYes || side == rNo) && amt > 0) Err.invalidInstructionData
  SolanaM.require ((← AccountView.readDataU8 m oStatus) == 0) errSettled
  let now ← nowUnix
  SolanaM.require (now < (← AccountView.readDataU64 m oCloses)) errClosed
  -- the result must not be known yet (price markets close before their deadline, so they can't be)
  let kind ← AccountView.readDataU8 m oKind
  if kind != kindPrice then
    let subj ← next sysProg
    SolanaM.require ((← readSubject m subj now) == rWait) errClosed
  -- the position: a fresh one, or this bettor's position in this market
  SolanaM.require (← AccountView.isWritable pos) Err.invalidAccountData
  SolanaM.require (← pubkeyEq (AccountView.ownerPtr pos) progId) Err.illegalOwner
  SolanaM.require ((← AccountView.dataLen pos) == pSize) Err.invalidAccountData
  let pm ← AccountView.readDataU64 pos 0
  if pm == 0 then
    pubkeyCopy (AccountView.dataPtr pos + pMarket) (AccountView.keyPtr m)
    pubkeyCopy (AccountView.dataPtr pos + pOwner) (AccountView.keyPtr bettor)
    AccountView.writeDataU64 pos 0 magicPosition
  else
    SolanaM.require (pm == magicPosition) Err.invalidAccountData
    SolanaM.require (← pubkeyEq (AccountView.dataPtr pos + pMarket) (AccountView.keyPtr m)) Err.invalidAccountData
    SolanaM.require (← pubkeyEq (AccountView.dataPtr pos + pOwner) (AccountView.keyPtr bettor)) Err.invalidAccountData
  systemTransfer sysProg bettor m amt
  if side == rYes then
    AccountView.writeDataU64 m oYes (← checkedAdd64 (← AccountView.readDataU64 m oYes) amt)
    AccountView.writeDataU64 pos pYes (← checkedAdd64 (← AccountView.readDataU64 pos pYes) amt)
  else
    AccountView.writeDataU64 m oNo (← checkedAdd64 (← AccountView.readDataU64 m oNo) amt)
    AccountView.writeDataU64 pos pNo (← checkedAdd64 (← AccountView.readDataU64 pos pNo) amt)

@[noinline] def settle (a0 : AccountView) (progId : Ptr) (ixLen : UInt64) : SolanaM Unit := do
  SolanaM.require (ixLen == 1) Err.invalidInstructionData
  let m := a0
  let subj ← next m
  checkMarket m progId
  SolanaM.require ((← AccountView.readDataU8 m oStatus) == 0) errSettled
  let kind ← AccountView.readDataU8 m oKind
  let now ← nowUnix
  let r ← if kind == kindPrice then readPyth m subj now else readSubject m subj now
  SolanaM.require (r != rWait) errNotSettleable
  let y ← AccountView.readDataU64 m oYes
  let n ← AccountView.readDataU64 m oNo
  -- a one-sided market refunds
  let status := if y == 0 || n == 0 then rUnclear else r
  AccountView.writeDataU8 m oStatus status

/-- What a position can claim, as in the model: a winner's stake plus their share of the losing pot after the 2%
fee; a refund returns both stakes. -/
@[noinline] def payoutOf (status : UInt8) (yesPot noPot y n : UInt64) : SolanaM UInt64 := do
  if status == rYes then
    let fee ← mulDiv64 noPot 200 10000
    let share ← mulDiv64 y (noPot - fee) yesPot
    checkedAdd64 y share
  else if status == rNo then
    let fee ← mulDiv64 yesPot 200 10000
    let share ← mulDiv64 n (yesPot - fee) noPot
    checkedAdd64 n share
  else if status == rUnclear then
    checkedAdd64 y n
  else
    return 0

@[noinline] def claim (a0 : AccountView) (progId : Ptr) (ixLen : UInt64) : SolanaM Unit := do
  SolanaM.require (ixLen == 1) Err.invalidInstructionData
  let m := a0
  let pos ← next m
  let owner ← next pos
  checkMarket m progId
  SolanaM.require (← AccountView.isWritable pos) Err.invalidAccountData
  SolanaM.require (← AccountView.isWritable owner) Err.invalidAccountData
  SolanaM.require (← pubkeyEq (AccountView.ownerPtr pos) progId) Err.illegalOwner
  SolanaM.require ((← AccountView.dataLen pos) == pSize) Err.invalidAccountData
  SolanaM.require ((← AccountView.readDataU64 pos 0) == magicPosition) Err.uninitializedAccount
  SolanaM.require (← pubkeyEq (AccountView.dataPtr pos + pMarket) (AccountView.keyPtr m)) Err.invalidAccountData
  SolanaM.require (← pubkeyEq (AccountView.dataPtr pos + pOwner) (AccountView.keyPtr owner)) Err.invalidAccountData
  let status ← AccountView.readDataU8 m oStatus
  SolanaM.require (status != 0) errNotSettled
  SolanaM.require ((← AccountView.readDataU8 pos pClaimed) == 0) errClaimed
  let pay ← payoutOf status (← AccountView.readDataU64 m oYes) (← AccountView.readDataU64 m oNo)
    (← AccountView.readDataU64 pos pYes) (← AccountView.readDataU64 pos pNo)
  SolanaM.require (pay > 0) errNothingToClaim
  -- the vault is everything above the market's rent
  let base ← AccountView.readDataU64 m oBase
  let need ← checkedAdd64 base pay
  SolanaM.require (need ≤ (← AccountView.lamports m)) Err.insufficientFunds
  moveLamports m owner pay
  AccountView.writeDataU64 m oPaid (← checkedAdd64 (← AccountView.readDataU64 m oPaid) pay)
  AccountView.writeDataU8 pos pClaimed 1

@[noinline] def sweep (a0 : AccountView) (progId : Ptr) (ixLen : UInt64) : SolanaM Unit := do
  SolanaM.require (ixLen == 1) Err.invalidInstructionData
  let m := a0
  let treasury ← next m
  checkMarket m progId
  SolanaM.require (← keyIs (AccountView.keyPtr treasury) TREASURY0 TREASURY1 TREASURY2 TREASURY3) errBadSubject
  SolanaM.require (← AccountView.isWritable treasury) Err.invalidAccountData
  let status ← AccountView.readDataU8 m oStatus
  SolanaM.require (status == rYes || status == rNo) errNotSettled
  SolanaM.require ((← AccountView.readDataU8 m oSwept) == 0) errFeeSent
  let losing ← AccountView.readDataU64 m (if status == rYes then oNo else oYes)
  let fee ← mulDiv64 losing 200 10000
  let base ← AccountView.readDataU64 m oBase
  let need ← checkedAdd64 base fee
  SolanaM.require (need ≤ (← AccountView.lamports m)) Err.insufficientFunds
  moveLamports m treasury fee
  AccountView.writeDataU8 m oSwept 1

def entrypoint (input : Ptr) : SolanaM Unit := do
  let (_, a0, ix, progId) ← Input.parseIxOnly input
  AccountView.requireNonDup a0
  SolanaM.require (ix.len ≥ 1) Err.invalidInstructionData
  let op ← loadU8 ix.ptr 0
  if op == 0 then create a0 progId ix.ptr ix.len
  else if op == 1 then bet a0 progId ix.ptr ix.len
  else if op == 2 then settle a0 progId ix.len
  else if op == 3 then claim a0 progId ix.len
  else if op == 4 then sweep a0 progId ix.len
  else SolanaM.fail Err.invalidInstructionData

end Program
