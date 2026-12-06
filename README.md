# Decide

Prediction markets on Solana where the chain decides. Every market settles from on-chain data, with no oracle
committee, no admin and no house, and the payout rules are proven in Lean 4. The program is written in Lean and
compiled to Solana bytecode with [lean-svm](https://github.com/aeyakovenko/lean-svm).

> In Lean, `decide` proves a statement by computing whether it's true. Same idea here.

**Status:** the market model and its proofs are done (core Lean 4.36, no `sorry`). Next: the on-chain program in
lean-svm, proven against this model. Nothing is deployed yet.

## Markets

| Market | Settles from |
|---|---|
| Will $X's supply drop below N by T? | the mint's supply (only mints with no mint authority) |
| SOL above $P at T? | a Pyth SOL/USD price update for time T |
| Will wallet W still hold ≥ A of $X at T? | W's associated token account for $X |
| Will $X graduate by T? | the pump.fun bonding curve or Meteora DBC pool of $X |

Later: "will $X be above $1M market cap at T?" and "will $A's market cap pass $B's?", settled from a median of
pool prices sampled over the last 30 minutes, so a single last-second buy can't decide them.

## How a market works

Parimutuel, like horse betting: everyone bets SOL into a YES pot or a NO pot, and the winners split the losers'
pot.

- **No seed money.** The first bettor can open a market with any amount.
- **Payout:** `stake + stake × losingPot × 98% / winningPot`. The 2% fee comes out of the losing pot only, so a
  winner never gets back less than they bet.
- **Refunds:** if nobody bet on one side, or the data can't settle the market cleanly (for example a SOL price
  inside Pyth's confidence range), everyone gets back exactly what they bet.
- **Anyone can settle.** The program reads the accounts itself; there's no resolver to trust.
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
| 7 | No bets once the market is settled, closed, or the result is known | `bet_requires`, `not_bet_and_settle`, `no_bet_after_settle` |
| 8 | The vault only shrinks through a claim (by that payout) or the fee sweep (by the fee) | `vault_moves` |
| | The fee is 2% of the losing pot, and nothing on a refund | `fee_is_two_percent` |

And for each market type's rule ([`Decide/Resolve.lean`](Decide/Resolve.lean)): what a YES or NO reading means
(`readBurn_yes`, `readPrice_yes`, `readHolds_no`, `readDbc_yes`, …). Meteora graduation is exact: YES iff the
curve finished at or before the deadline.

Each theorem rests only on Lean's standard axioms (`propext`, `Classical.choice`, `Quot.sound`); no `sorry`, no
`native_decide`. Check it:

```sh
lake build
lake env lean scripts/Axioms.lean    # the axioms behind every theorem above
lake env lean scripts/Example.lean   # a worked market: 3 + 1 SOL on YES, 2 SOL on NO
```

In the example, the 3 SOL bettor gets 4.47 SOL, the 1 SOL bettor 1.49 SOL, the fee is 0.04 SOL, and the vault
ends at exactly 0.

What these proofs don't cover yet: the model counts in unbounded numbers, and the program that will run on chain
isn't written. The next step is that program, in lean-svm, with u64 arithmetic and the account checks from
[`docs/accounts.md`](docs/accounts.md), proven to behave like this model. As with every lean-svm program today,
the compiled bytecode will be tested, not proven.

## Honest limits

- The program sees accounts as they are now, not as they were at T. Results that can't be undone settle the
  moment anyone shows them; the rest settle from the first settle call after T. A change in the last second or
  two before T can be missed. SOL price markets (Pyth keeps history) and Meteora graduations (the pool records
  when its curve finished) are exact.
- In wallet-hold markets the wallet's owner controls the outcome. Only the wallet's main token account counts,
  so moving tokens anywhere else counts as not holding.

## In this repo

- [`Decide/`](Decide): the model ([`Model.lean`](Decide/Model.lean)), the rules per market type
  ([`Resolve.lean`](Decide/Resolve.lean)), the proofs ([`Proofs.lean`](Decide/Proofs.lean)) and the sum lemmas
  they use ([`Sum.lean`](Decide/Sum.lean)).
- [`docs/accounts.md`](docs/accounts.md): the mainnet account layouts Decide reads (mints, token accounts, Pyth,
  pump.fun, Meteora DBC), how each is checked, and the draft instruction layout.
- [`fixtures/`](fixtures): real mainnet accounts for the tests.
- [`tools/sol.py`](tools/sol.py): dependency-free helpers used to read and check them (base58, PDAs, RPC).

## License

Apache-2.0
