import Decide
open Decide Market

/-- Alice bets 3 SOL on YES, Bob 1 SOL on YES, Carol 2 SOL on NO; the burn happens; everyone claims. -/
def run : Option Market := do
  let m := create 100 100_000_000_000
  let m ← m.bet 1 .yes 3_000_000_000 10 .wait
  let m ← m.bet 2 .yes 1_000_000_000 11 .wait
  let m ← m.bet 3 .no  2_000_000_000 12 .wait
  let m ← m.settle (readBurn 980_000_000 990_000_000 50 100)
  let m ← m.claim 1
  let m ← m.claim 2
  let m ← m.sweep
  return m

#eval (run.map fun m => (m.outcome, m.payout 1, m.payout 2, m.payout 3, m.fee, m.vault, m.paid))
