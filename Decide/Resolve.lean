import Decide.Model

/-!
# What each market type reads from the chain

Each rule turns the values the program reads from mainnet accounts (see `docs/accounts.md`) and the clock into
a `Reading`. A result that can't be undone (a burn on a mint with no mint authority, a graduation, a wallet
dropping below its threshold) is read the moment it happens; the other side only once the deadline `T` has
passed. The program-level proofs will show the compiled reads produce exactly these values.
-/

namespace Decide

/-- "Will the supply drop below `n` by `t`?" (only on mints with no mint authority, so supply never rises). -/
def readBurn (supply n now t : Nat) : Reading :=
  if supply < n then .yes else if t ≤ now then .no else .wait

/-- How long after `t` a Pyth update still counts, in seconds. Pyth's free SOL feed updates about every minute. -/
def priceWindow : Nat := 120

/-- How long after `t` an unsettled price market can be refunded instead, in seconds. -/
def priceGrace : Nat := 86400

/-- "SOL above `p` at `t`?", from a Pyth update `price ± conf` published at `pub` (same units as `p`), read at
`now`. Only an update from the two minutes after `t` counts; a negative price, or a threshold inside the confidence
band, is unclear. If no such update is shown within a day of `t`, the market is unclear (everyone is refunded). -/
def readPrice (price : Int) (conf pub p t now : Nat) : Reading :=
  if pub < t ∨ t + priceWindow < pub then (if t + priceGrace ≤ now then .unclear else .wait)
  else if price < 0 then .unclear
  else if (p : Int) < price - conf then .yes
  else if price + conf < (p : Int) then .no
  else .unclear

/-- "Will the wallet still hold at least `a` at `t`?", from its main token account's balance. -/
def readHolds (bal a now t : Nat) : Reading :=
  if now < t then (if bal < a then .no else .wait)
  else if a ≤ bal then .yes else .no

/-- "Will it graduate by `t`?" on pump.fun, from the curve's `complete` flag. -/
def readPump (complete : Bool) (now t : Nat) : Reading :=
  if complete then .yes else if t ≤ now then .no else .wait

/-- "Will it graduate by `t`?" on Meteora DBC, from `migration_progress` and `finish_curve_timestamp`: exact,
because the pool records when its curve finished. -/
def readDbc (progress finish now t : Nat) : Reading :=
  if 1 ≤ progress ∧ finish ≤ t then .yes else if t ≤ now then .no else .wait

/-! ## What each reading means -/

theorem readBurn_yes {s n now t} : readBurn s n now t = .yes ↔ s < n := by
  unfold readBurn; by_cases h1 : s < n <;> by_cases h2 : t ≤ now <;> simp [h1, h2]

theorem readBurn_no {s n now t} : readBurn s n now t = .no ↔ n ≤ s ∧ t ≤ now := by
  unfold readBurn; by_cases h1 : s < n <;> by_cases h2 : t ≤ now <;> simp [h1, h2] <;> omega

theorem readPrice_yes {price conf pub p t now} :
    readPrice price conf pub p t now = .yes → t ≤ pub ∧ pub ≤ t + priceWindow ∧ (p : Int) < price - conf := by
  unfold readPrice
  by_cases h1 : pub < t ∨ t + priceWindow < pub <;> by_cases hg : t + priceGrace ≤ now <;> by_cases h0 : price < 0 <;>
    by_cases h2 : (p : Int) < price - conf <;> by_cases h3 : price + conf < (p : Int) <;>
    simp [h1, hg, h0, h2, h3] <;> omega

theorem readPrice_no {price conf pub p t now} :
    readPrice price conf pub p t now = .no → t ≤ pub ∧ pub ≤ t + priceWindow ∧ price + conf < (p : Int) := by
  unfold readPrice
  by_cases h1 : pub < t ∨ t + priceWindow < pub <;> by_cases hg : t + priceGrace ≤ now <;> by_cases h0 : price < 0 <;>
    by_cases h2 : (p : Int) < price - conf <;> by_cases h3 : price + conf < (p : Int) <;>
    simp [h1, hg, h0, h2, h3] <;> omega

/-- A price market never stays stuck: a day after its deadline, any update gives a result (a refund at worst). -/
theorem readPrice_late {price conf pub p t now} (h : t + priceGrace ≤ now) :
    readPrice price conf pub p t now ≠ .wait := by
  unfold readPrice
  by_cases h1 : pub < t ∨ t + priceWindow < pub <;> by_cases h0 : price < 0 <;>
    by_cases h2 : (p : Int) < price - conf <;> by_cases h3 : price + conf < (p : Int) <;>
    simp [h1, h, h0, h2, h3]

/-- A YES reading only comes after the deadline, with the balance still at or above the threshold. -/
theorem readHolds_yes {bal a now t} : readHolds bal a now t = .yes ↔ t ≤ now ∧ a ≤ bal := by
  unfold readHolds; by_cases h1 : now < t <;> by_cases h2 : bal < a <;> simp [h1, h2] <;> omega

/-- A NO reading means the balance is below the threshold now (before or after the deadline). -/
theorem readHolds_no {bal a now t} : readHolds bal a now t = .no ↔ bal < a := by
  unfold readHolds; by_cases h1 : now < t <;> by_cases h2 : bal < a <;> simp [h1, h2] <;> omega

theorem readPump_yes {c now t} : readPump c now t = .yes ↔ c = true := by
  unfold readPump; by_cases h2 : t ≤ now <;> cases c <;> simp [h2]

theorem readPump_no {c now t} : readPump c now t = .no ↔ c = false ∧ t ≤ now := by
  unfold readPump; by_cases h2 : t ≤ now <;> cases c <;> simp [h2]

/-- Meteora graduation is exact: YES iff the curve finished at or before the deadline. -/
theorem readDbc_yes {pr f now t} : readDbc pr f now t = .yes ↔ 1 ≤ pr ∧ f ≤ t := by
  unfold readDbc; by_cases ha : 1 ≤ pr <;> by_cases hb : f ≤ t <;> by_cases h2 : t ≤ now <;> simp [ha, hb, h2]

theorem readDbc_no {pr f now t} : readDbc pr f now t = .no ↔ ¬(1 ≤ pr ∧ f ≤ t) ∧ t ≤ now := by
  unfold readDbc; by_cases ha : 1 ≤ pr <;> by_cases hb : f ≤ t <;> by_cases h2 : t ≤ now <;> simp [ha, hb, h2]

/-- No rule ever says "unclear" except the price rule. -/
theorem read_unclear_only_price :
    (∀ s n now t, readBurn s n now t ≠ .unclear) ∧ (∀ b a now t, readHolds b a now t ≠ .unclear) ∧
    (∀ c now t, readPump c now t ≠ .unclear) ∧ (∀ pr f now t, readDbc pr f now t ≠ .unclear) := by
  refine ⟨fun s n now t => ?_, fun b a now t => ?_, fun c now t => ?_, fun pr f now t => ?_⟩
  · unfold readBurn; by_cases h1 : s < n <;> by_cases h2 : t ≤ now <;> simp [h1, h2]
  · unfold readHolds; by_cases h1 : now < t <;> by_cases h2 : b < a <;> by_cases h3 : a ≤ b <;> simp [h1, h2, h3]
  · unfold readPump; by_cases h2 : t ≤ now <;> cases c <;> simp [h2]
  · unfold readDbc; by_cases h1 : 1 ≤ pr ∧ f ≤ t <;> by_cases h2 : t ≤ now <;> simp [h1, h2]

end Decide
