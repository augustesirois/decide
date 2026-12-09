# Decide

Prediction markets on Solana where the chain decides. Every market settles from on-chain data, with no oracle
committee, no admin and no house, and the payout rules are proven in Lean 4. The program is written in Lean and
compiled to Solana bytecode with [lean-svm](https://github.com/aeyakovenko/lean-svm).

> In Lean, `decide` proves a statement by computing whether it's true. Same idea here.

**Status:** the market model and its proofs are done, and so is the on-chain program
([`Program.lean`](Program.lean), 13 KB of sBPF), proven to read markets and compute payouts exactly like the model
and tested against real mainnet accounts. **Live on Solana mainnet:**
[`Dec98AGjEXaf6cCYiF88MbvoNZVXQ7tXY6M4yjD2i6ER`](https://explorer.solana.com/address/Dec98AGjEXaf6cCYiF88MbvoNZVXQ7tXY6M4yjD2i6ER).
No website yet.

## Markets

| Market | Settles from |
|---|---|
| Will $X's supply drop below N by T? | the mint's supply (only mints with no mint authority): YES if shown at or before T, NO if still above after T; a burn only seen after T refunds |
| Will SOL's 10-minute average be above $P at T? | Raydium's largest SOL/USDC pool's own on-chain price history: its average over the 10 minutes before T, priced in USDC |
| Will wallet W still hold ≥ A of $X at T? | the balance of W's associated token account for $X, while W still owns it, read in the 60 s after T |
| Will $X graduate by T? | the pump.fun bonding curve (like burn: YES if shown by T) or Meteora DBC pool (exact, from its finish time) |

Every market also has a cap on both pots together, set when it opens; bets close at least 5 minutes before T; the
smallest bet is 0.01 SOL (SOL price markets close bets before their 10-minute window starts); and any market still
unsettled a day after T refunds everyone.

Later: "will $X be above $1M market cap at T?" and "will $A's market cap pass $B's?", settled from a median of
pool prices sampled over the last 30 minutes, so a single last-second buy can't decide them.

## How a market works

Parimutuel, like horse betting: everyone bets SOL into a YES pot or a NO pot, and the winners split the losers'
pot.

- **No seed money.** The first bettor can open a market with any amount.
- **Payout:** `stake + stake × losingPot × 98% / winningPot`. The 2% fee comes out of the losing pot only, so a
  winner never gets back less than they bet.
- **Refunds:** if nobody bet on one side, or the data can't settle the market cleanly (for example a SOL average
  exactly on the line), everyone gets back exactly what they bet.
- **Anyone can settle.** The program reads the accounts itself; there's no resolver to trust.
- **Who opens markets:** for now only the treasury wallet (enforced by the program); holders of the Decide token
  next.
- **Unclaimed winnings stay claimable forever.**

## What is proven

On the Lean model of a market ([`Decide/Model.lean`](Decide/Model.lean)), for every market reachable from
`create` by any sequence of bets, settlements, claims and fee sweeps:

| # | Promise | Theorem |
|---|---|---|
| 1 | The vault plus what was paid out (plus the fee, once sent) is exactly what was bet | `fully_backed` |
| 2 | All payouts plus the fee never exceed the two pots | `payouts_add_up` |
| 2b | A claim or the fee sweep never fails for lack of SOL | `claim_never_short`, `claim_succeeds`, `sweep_succeeds` |
| 3 | A winner gets back at least their winning stake | `winner_gets_stake_yes`, `winner_gets_stake_no` |
| 4 | A claim pays exactly the payout formula, and a second claim fails | `claim_pays_exactly`, `payout_yes`, `claim_once` |
| 5 | A refund returns both stakes with no fee, and refunds add up to the pots | `refund_exact`, `refunds_total` |
| 6 | Settling sets exactly the outcome the chain's reading gives; a one-sided market refunds | `settle_outcome`, `outcomeOf_yes`, `outcomeOf_no` |
| 7 | No bets once the market is settled, closed, or the result is known; at least 0.01 SOL, within the cap | `bet_requires`, `not_bet_and_settle`, `no_bet_after_settle` |
| 8 | The vault only shrinks through a claim (by that payout) or the fee sweep (by the fee) | `vault_moves` |
| 9 | The two pots together never pass the market's cap | `pots_le_cap` |
| | The fee is 2% of the losing pot, and nothing on a refund | `fee_is_two_percent` |

And for each market type's rule ([`Decide/Resolve.lean`](Decide/Resolve.lean)), the result is about the chain at
the deadline, not about what anyone does after it:

| Promise | Theorem |
|---|---|
| Burn: YES means the supply was below N at some time ≤ T; NO means it never was, up to T. Two settlers, at any times, never get YES and NO | `burn_sound`, `burn_agree` |
| pump.fun: the same for the curve's `complete` flag | `pump_sound`, `pump_agree` |
| Meteora: YES iff the curve finished at or before T | `readDbc_yes`, `readDbc_no` |
| Wallet holds: YES or NO only from a balance read in the 60 s after T | `holds_window` |
| SOL price: exactly one pair of Raydium snapshots bounds a market's 10-minute window, so every settler gets the same average; YES or NO only from snapshots before T | `price_unique`, `last_unique`, `readPrice_yes`, `readPrice_no` |
| Every market can be settled a day after T (a refund at worst) | `timeout_live` |

These rest on facts about the chain, stated as hypotheses: a mint with no mint authority never grows, a pump.fun
curve never un-completes, and Raydium's snapshots come in time order (each one after the one before it).

Each theorem rests only on Lean's standard axioms (`propext`, `Classical.choice`, `Quot.sound`); no `sorry`, no
`native_decide`. Check it:

```sh
lake build
lake env lean scripts/Axioms.lean    # the axioms behind every theorem here
lake env lean scripts/Example.lean   # a worked market: 3 + 1 SOL on YES, 2 SOL on NO
```

In the example, the 3 SOL bettor gets 4.47 SOL, the 1 SOL bettor 1.49 SOL, the fee is 0.04 SOL, and the vault
ends at exactly 0.

## The program

[`Program.lean`](Program.lean) is the program that runs on chain, written in Lean against
[lean-solana-kit](https://github.com/MidTermDev/lean-solana-kit) and compiled by lean-svm. It counts in u64, reads
the real account bytes, and checks every account it's given (owner, size, discriminator, PDA) as described in
[`docs/accounts.md`](docs/accounts.md).

| Instruction | What it does | Compute units |
|---|---|---|
| `create` | treasury only; opens a market: type, close time (at least 5 min before the deadline), deadline (at most 366 days out), threshold, subject, cap; refuses Token-2022 mints with a permanent delegate or confidential balances | 633 |
| `bet` | adds SOL to your YES or NO stake: at least 0.01 SOL, within the cap, only while the reading is still "wait" | 1,732 |
| `settle` | anyone; reads the subject account and sets YES, NO or refund (any market a day after T: refund) | 357 |
| `claim` | anyone; pays a position's payout to its owner, once | 315 |
| `sweep` | sends the 2% fee to the treasury, once | 186 |

The market account is its own vault: bets go into it and claims come out of it, and it never drops below its rent.

**Proven link to the model** ([`Link.lean`](Link.lean)):

| Promise | Theorem |
|---|---|
| Each market type's 64-bit reader gives the same reading as the model's rule (no wrap-around; for the SOL average, the program's wrapping i64 math gets the exact sign of the true average minus the line) | `burn_agrees`, `holds_agrees`, `pump_agrees`, `dbc_agrees`, `wrap_sign`, `price_agrees` |
| The one-day refund test is the model's | `timeout_agrees` |
| When `payoutOf` returns an amount, it is exactly the model's `payout` for that position: same 2% fee, same rounding | `payoutOf_agrees` |

So the promises above hold for the numbers the program computes.

**Tested** ([`tests/`](tests)): 91 checks in [LiteSVM](https://github.com/LiteSVM/litesvm) against real mainnet
accounts ($LEAN's mint and a holder's token account, Raydium's SOL/USDC snapshot account, live and finished pump.fun curves,
live and migrated Meteora DBC pools), plus 220 claims in 60 random markets that each pay exactly the model's
formula. Run everything:

```sh
./scripts/test.sh    # proofs, axioms, build/decide.so, LiteSVM tests (needs Rust)
```

**Not proven:** the instruction handlers around those pieces (account checks, transfers, state updates) are
tested, not proven, and as with every lean-svm program today, so is the compiled bytecode.

## On mainnet

**The deployed program is the previous version.** This code (sha256 `71ebec30…` for `build/decide.so`) fixes
settlement timing, which the deployed version reads at settle time rather than at T, and settles SOL price markets
from Raydium instead of Pyth; it goes live with the next upgrade. No markets have been opened on the deployed
version.

| | |
|---|---|
| Program | `Dec98AGjEXaf6cCYiF88MbvoNZVXQ7tXY6M4yjD2i6ER` |
| Fee treasury (set in the program) | `GPNMQfA6yTsoH5CeS8NijgqqkQYJG5pCk8Re3Eiv91bp` |
| Upgrade authority | `GU7bRhVZc8fXKjcP45mj3h3RkfkuSsxtwZrrTvj6wHzY`, kept for now to fix early bugs; the plan is to make the program immutable |
| sha256 of the deployed program | `c5a9d676fd556672525b3693a696f8bba34b04f1f64d9373b9eead481bc0ff05` (the first 13,352 bytes of the program account; the rest is zero padding) |

lean-svm builds are byte-for-byte reproducible, so you can check the program on chain is this code:

```sh
lake exe lean-svm build Program Program.entrypoint -o build/decide.so
solana program dump -um Dec98AGjEXaf6cCYiF88MbvoNZVXQ7tXY6M4yjD2i6ER onchain.so
shasum -a 256 build/decide.so                                # c5a9d676…
head -c $(wc -c < build/decide.so) onchain.so | shasum -a 256 # c5a9d676…
```

## Honest limits

- The program reads accounts as they are when someone settles. For burns and pump.fun graduations that is enough
  to be exact about YES up to T and NO after T (the event only goes one way); a burn or graduation that nobody
  shows until after T refunds, so a settler should be watching at T. Wallet balances are read in the minute after
  T, so a transfer inside that minute can still change the result.
- SOL price markets use one pool's 10-minute average, not "the" price at one second. It is priced in USDC, so it
  would be off if USDC lost its peg. The pool keeps about 40 minutes of snapshots (100, at least 15 s apart), so a
  market must be settled within that time after T (the bot does it within a minute); otherwise it refunds a day
  later. Moving the average means holding the pool's price off for many snapshots against arbitrage, which costs
  far more than a capped pot pays. If Raydium changes the account's layout, markets refund instead of paying out
  wrongly.
- Whoever can move the subject can decide the market: a large holder can burn, a buyer can finish a curve, a
  wallet's owner can move its tokens. Thresholds and caps should make that cost more than the pot.
- SOL sent straight to a market account (not through `bet`) stays there, and so do the rent and rounding dust.
- In wallet-hold markets only the wallet's main token account counts, and only while the wallet still owns it.

## In this repo

- [`app/`](app): the website (Vite, React, Tailwind, Motion). `npm i && npm run dev` in `app/`; it reads the
  chain through `/rpc`, which forwards to `RPC_URL` (the public mainnet RPC by default).
- [`bot/`](bot): a settle bot. Anyone can settle; this one does it on time, watching every market around its
  deadline so burns and graduations settle YES by T and NO just after, and wallet balances in the minute after T.
  It can't pick a result, since the program checks the data itself.
- [`Program.lean`](Program.lean): the on-chain program. [`Link.lean`](Link.lean): the proofs that it agrees with
  the model. [`tests/`](tests): the LiteSVM tests.
- [`Decide/`](Decide): the model ([`Model.lean`](Decide/Model.lean)), the rules per market type
  ([`Resolve.lean`](Decide/Resolve.lean)), the proofs ([`Proofs.lean`](Decide/Proofs.lean)) and the sum lemmas
  they use ([`Sum.lean`](Decide/Sum.lean)).
- [`docs/accounts.md`](docs/accounts.md): the mainnet account layouts Decide reads (mints, token accounts, Raydium snapshots,
  pump.fun, Meteora DBC), how each is checked, and the draft instruction layout.
- [`fixtures/`](fixtures): real mainnet accounts for the tests.
- [`tools/sol.py`](tools/sol.py): dependency-free helpers used to read and check them (base58, PDAs, RPC).

## License

Apache-2.0
