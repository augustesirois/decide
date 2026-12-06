# Decide

Prediction markets on Solana where the chain decides. Every market settles from on-chain data, with no oracle
committee, no admin and no house, and the payout rules are proven in Lean 4. The program is written in Lean and
compiled to Solana bytecode with [lean-svm](https://github.com/aeyakovenko/lean-svm).

> In Lean, `decide` proves a statement by computing whether it's true. Same idea here.

**Status:** design and mainnet research done; the Lean model and proofs are next. Nothing is deployed yet.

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

## What will be proven

1. The market always holds exactly the bets minus what has been paid out.
2. All payouts plus the fee never exceed the pot.
3. Winning never loses money.
4. Each payout is exactly the formula above, and nobody claims twice.
5. One-sided or unsettleable markets refund every bet exactly.
6. The result is the market's rule applied to accounts that pass the owner and address checks, and nothing else.
7. No bets after betting closes, or once a one-way result (a burn, a graduation) is already known.
8. No admin: SOL moves only through claims, refunds and the fixed fee.

The compiled bytecode is tested, not proven, as with every lean-svm program today.

## Honest limits

- The program sees accounts as they are now, not as they were at T. Results that can't be undone settle the
  moment anyone shows them; the rest settle from the first settle call after T. A change in the last second or
  two before T can be missed. SOL price markets (Pyth keeps history) and Meteora graduations (the pool records
  when its curve finished) are exact.
- In wallet-hold markets the wallet's owner controls the outcome. Only the wallet's main token account counts,
  so moving tokens anywhere else counts as not holding.

## In this repo

- [`docs/accounts.md`](docs/accounts.md): the mainnet account layouts Decide reads (mints, token accounts, Pyth,
  pump.fun, Meteora DBC), how each is checked, and the draft instruction layout.
- [`fixtures/`](fixtures): real mainnet accounts for the tests.
- [`tools/sol.py`](tools/sol.py): dependency-free helpers used to read and check them (base58, PDAs, RPC).

## License

Apache-2.0
