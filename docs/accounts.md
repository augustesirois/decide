# Mainnet accounts Decide reads (checked 2026-12-06)

Every layout below was read from real mainnet accounts with `tools/sol.py` (no dependencies, public RPC). The
accounts are saved in [`fixtures/`](../fixtures) for the LiteSVM tests. "Offset" means a byte offset into the account's data.

## 1. Token mints (supply-burn markets)

- Owner: the SPL Token program `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA` **or** Token-2022
  `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`. Both $LEAN and today's pump.fun coins are **Token-2022**
  (400 and 412 bytes, with extensions); the first 82 bytes are the same in both.
- `[0..4]` mint-authority option (0 = none), `[36..44]` **supply** (u64), `[44]` decimals, `[45]` initialized,
  `[46..50]` freeze-authority option.
- $LEAN: supply 999,979,709.948031 (about 20k tokens burned already), no mint authority, no freeze authority.
- **Rule we need:** a burn market is only allowed on a mint with **no mint authority** (checked at creation).
  Then the supply can only go down, so "it was below N" stays true.

## 2. Token accounts (wallet-hold markets)

- Main token account = the associated token account (ATA): PDA of `[wallet, token program, mint]` under
  `ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL`. Checked: our derivation gives the real $LEAN token account of a
  wallet (`2FKV…tdx`, bump 255).
- `[0..32]` mint, `[32..64]` owner, `[64..72]` **amount** (u64). Token-2022 accounts are longer (170 bytes here)
  with the same first 165.
- A closed ATA (owner System, no data) counts as balance 0.

## 3. Raydium SOL/USDC snapshots (price markets)

- Pool `3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv` (Raydium CLMM `CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK`,
  WSOL/USDC, 0.04% fee; about $5.1M deposited and $12.6M traded a day when checked on 2026-12-09). Its
  `observation_key` (pool `[201..233]`) is the snapshot account below.
- Snapshot account `3Y695CuQ8AP4anbwAqiEBeQF9KxqHFr8piEwvw3UePnQ`, 4,483 bytes, owner the CLMM program,
  discriminator `7aaec5358109a584`. `[8]` initialized, `[9..17]` recent epoch, `[17..19]` **index of the newest
  snapshot** (u16), `[19..51]` **pool** (must be the pool above), then 100 snapshots of 44 bytes from `[51]`:
  `[0..4]` **time** (u32 unix seconds), `[4..12]` **running sum of tick × seconds** (i64, wrapping), `[12..44]`
  padding. The program pins the account address, owner, length, discriminator and pool.
- The pool writes a snapshot on a swap that moves the tick, at least 15 s after the last one (about 29 s apart on
  average when checked, covering about 47 minutes), with the tick from **before** that swap. Only Raydium's program
  writes it. A tick is the price on a log scale: price = 1.0001^tick × 10^(9−6) USDC per SOL.
- Rule: the settler names snapshots `s` and `e`. The program accepts them only if `s` is the last snapshot at or
  before `T − 600` and `e` the last at or before `T` (each is followed in time by the next one in the ring, and
  neither is the newest), which picks exactly one pair (`price_unique`). Then with `D = cum[e] − cum[s]` and
  `dt = time[e] − time[s]`: YES if `D > k × dt` (the average tick is above the line `k`), NO if below, refund if
  equal. `k` is stored as an i64 tick within ±443,636.
- Read today: a 591 s average of tick −28,102.04, $60.20 per SOL.

## 4. pump.fun curves (graduation)

- Program `6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P`; curve = PDA `["bonding-curve", mint]`; 206 bytes,
  discriminator `17b7f83760d8ac60`. The curve doesn't store its mint, so the **address check is required**
  (bumps seen: 255, 254, 253, 247).
- `[8]` virtual tokens, `[16]` virtual SOL, `[24]` real tokens, `[32]` real SOL, `[40]` supply (all u64),
  **`[48]` complete** (bool), `[49..81]` creator.
- Checked on 8 live coins: 3 complete (reserves 0), 5 trading. Curve progress for later markets:
  `1 − realTokens / 793,100,000,000,000`.

## 5. Meteora DBC pools (graduation)

- Program `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN`; pool = PDA
  `["pool", config, max(base, quote), min(base, quote)]`; 424 bytes, discriminator `d5e005d16245775c`
  (`VirtualPool`; refuse `TransferHookPool`).
- From the source (`state/virtual_pool.rs`) and checked on chain: `[72]` config, `[104]` creator,
  **`[136]` base mint**, `[305]` is_migrated, **`[308]` migration_progress** (0 pre-curve, 1 curve done,
  2 locked vesting, 3 pool created), `[312..344]` pool metrics, **`[344..352]` `finish_curve_timestamp`** (unix seconds; $LEAN's pool
  finished its curve at 1795824129, one second before its DAMM v2 pool opened). This makes graduation markets
  exact on DBC: graduated by T iff `finish_curve_timestamp ≤ T`.
- Checked: $LEAN's own launch pool (`CoHW…`, migrated, progress 3) and a live pool (progress 0); our PDA
  derivation matches both.
- Graduated = `migration_progress ≥ 1`.

## 6. How to trust an account we didn't create

- If the owning program stores the mint inside the account (Meteora DBC, token accounts): check the
  **owner**, the **size**, the **discriminator or magic**, and the **mint field**. Only that program can write
  accounts it owns, so this is enough.
- If it doesn't (pump.fun curves, ATAs): recompute the **address** with `sol_sha256` over
  `seeds ‖ bump ‖ programId ‖ "ProgramDerivedAddress"`, the bump coming from the instruction. No curve check is
  needed: the account exists and is owned by that program, so it's the real one.
- Simplest: do the full check once, at market creation, store the account's address in the market, and from then
  on just compare addresses and owner.

## 7. lean-svm (at 2d4ad2f)

All present: `sha256` (`sol_sha256`, modeled byte-exact), `getClock` (unix timestamp at offset 32),
`AccountView.ownerPtr` / `keyPtr` / `dataPtr` / `dataLen`, `lamports` / `setLamports` (direct lamport moves on
accounts the program owns), `systemTransfer`, and account creation with `systemAllocateSigned` +
`systemAssignSigned` using a 3-seed PDA `[tag (4 B), key (32 B), bump]`. Our PDAs fit that shape:
market = `["mrkt", sha256(market params)]`, position = `["posn", sha256(market ‖ user)]`.

## 8. Timing: what the chain can and can't tell us

The program only sees accounts **as they are now**, not as they were at the deadline. So:

- **One-way results settle early.** A burn (with no mint authority) and a graduation can't be undone, so YES
  settles the moment anyone shows it. Wallet holds work the other way round: NO settles the moment anyone
  shows the balance below the threshold before T.
- **The other side settles after T** from the first settle call. Our bot calls settle at T; anyone else can too.
- Since the Stage 1 upgrade: a burn or pump.fun graduation is YES only if shown at or before T; after T it is NO
  while it still hasn't happened, and a refund if it has (it can't be dated). Wallet balances are read only in the
  60 s after T. DBC graduation is exact, using `finish_curve_timestamp`.
- **SOL price:** the 10-minute average before T comes from snapshots written before T, so it is fixed at T; it
  can be settled from the first snapshot after T until the window rolls out of the ring (about 40 minutes).

## 9. Instruction layout (draft, from before the program was written)

The layout the program actually uses is in the header of [`Program.lean`](../Program.lean).

### Market account (PDA `["mrkt", id]`, program-owned)

| Offset | Field |
|---|---|
| 0 | magic `DECIDE01` |
| 8 | kind (1 burn, 2 SOL price, 3 wallet holds, 4 graduation), status (0 open, 1 YES, 2 NO, 3 refund), bump, venue (pump / DBC) |
| 16 | deadline T (i64), bets close (i64) |
| 32 | subject accounts: up to 4 addresses (mint, ATAs, curve or pool), checked at creation |
| 160 | threshold (u64: supply N, balance A, or for price markets a Raydium tick as an i64) |
| 176 | YES pot, NO pot, paid out (u64 each), fee bps (u16) |
| … | creator (for the rent refund), creation time |

### Position account (PDA `["posn", sha256(market ‖ user)]`)

YES stake, NO stake (u64), claimed (u8). A user may bet on both sides.

### Instructions

| # | Name | Does |
|---|---|---|
| 0 | `create` | kind, parameters, T; checks the subject accounts as in section 7; refuses burn markets on mints with a mint authority and markets whose result is already known |
| 1 | `bet` | side, lamports; only before bets close, and (for one-way kinds) only while the result isn't known yet |
| 2 | `settle` | reads the subject accounts (and Raydium's snapshots for price markets, naming two of them) and sets YES / NO / refund by the rules above |
| 3 | `claim` | pays a winner `stake + stake × losingPot × (1 − fee) / winningPot`, or a full refund; marks the position claimed |
| 4 | `sweep` | the fee to the treasury, once, after settling (never touches unclaimed winnings) |

Decided (2026-12-06):

- **Unclaimed winnings stay claimable forever**: the market and position accounts stay open; no deadline, no
  sweep of unclaimed money.
- Graduation venues: pump.fun and Meteora DBC.

- **Fee: 2% of the losing pot**, fixed in the program. Winners never get back less than they bet.
- Treasury: planned as a Squads multisig vault; for now a single wallet, `GPNMQfA6…`, compiled in.
