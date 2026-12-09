import Decide.Model

/-!
# What each market type reads from the chain

Each rule turns the values the program reads from mainnet accounts (see `docs/accounts.md`) and the clock into
a `Reading`. A market asks about the chain **at its deadline `t`**, so a reading must never depend on what
someone does after `t`:

* burn and pump.fun graduation: the event only goes one way (supply only falls, a curve only completes), so YES
  is read the moment it happens, up to `t`; after `t`, "not happened" is NO, and "happened" can no longer be
  dated, so it refunds;
* Meteora DBC graduation: exact, because the pool records when its curve finished;
* wallet holds: read in the `holdsWindow` seconds after `t`, then refund;
* SOL price: the average of Raydium's SOL/USDC pool over the 10 minutes before `t`, from the pool's own snapshots;
  exactly one pair of snapshots qualifies, so no settler can pick the price;
* and every market refunds once `grace` has passed after `t` without a result, so none can be stuck.

The theorems below say this in Lean: `burn_sound`, `pump_sound`, `holds_window`, `price_unique`, `timeout_live`.
-/

namespace Decide

/-- How long after `t` an unsettled market refunds instead, in seconds (one day). -/
def grace : Nat := 86400

/-- How long after `t` a wallet-hold market can be read, in seconds. -/
def holdsWindow : Nat := 60

/-- A SOL price market averages the 10 minutes before its deadline, in seconds. -/
def avgWindow : Nat := 600

/-- Any market a day after its deadline: unclear (everyone is refunded). Before that, its own rule. -/
def withTimeout (now t : Nat) (r : Reading) : Reading :=
  if t + grace ≤ now then .unclear else r

/-- "Will the supply drop below `n` by `t`?" (only on mints with no mint authority, so supply never rises). -/
def readBurn (supply n now t : Nat) : Reading :=
  if now ≤ t then (if supply < n then .yes else .wait)
  else if supply < n then .unclear else .no

/-- "SOL's 10-minute average above the threshold at `t`?", from Raydium's SOL/USDC pool. The pool keeps snapshots
`(time, running sum of tick × seconds)`, at least 15 s apart; a pool's tick is its price on a log scale
(price = 1.0001^tick, in USDC per SOL after the decimals). The market uses the last snapshot at or before
`t − avgWindow` (time `tsS`, followed by one at `tsS1`) and the last at or before `t` (`tsE`, followed by `tsE1`),
and `D`, the sum of tick × seconds between them. YES if the average tick `D / (tsE − tsS)` is above the threshold
tick `k`, NO if below; equal, or no snapshot inside the window, is unclear. Only data from before `t` counts. -/
def readPrice (D k : Int) (tsS tsS1 tsE tsE1 t : Nat) : Reading :=
  if ¬ (tsS + avgWindow ≤ t ∧ t < tsS1 + avgWindow ∧ tsE ≤ t ∧ t < tsE1) then .wait
  else if tsE ≤ tsS then .unclear
  else if k * ((tsE - tsS : Nat) : Int) < D then .yes
  else if D < k * ((tsE - tsS : Nat) : Int) then .no
  else .unclear

/-- "Will the wallet hold at least `a` at `t`?", from its main token account's balance, read in the
`holdsWindow` seconds after `t`; later, unclear. -/
def readHolds (bal a now t : Nat) : Reading :=
  if now < t then .wait
  else if t + holdsWindow < now then .unclear
  else if a ≤ bal then .yes else .no

/-- "Will it graduate by `t`?" on pump.fun, from the curve's `complete` flag (which never goes back). -/
def readPump (complete : Bool) (now t : Nat) : Reading :=
  if now ≤ t then (if complete then .yes else .wait)
  else if complete then .unclear else .no

/-- "Will it graduate by `t`?" on Meteora DBC, from `migration_progress` and `finish_curve_timestamp`: exact,
because the pool records when its curve finished. -/
def readDbc (progress finish now t : Nat) : Reading :=
  if 1 ≤ progress ∧ finish ≤ t then .yes else if t < now then .no else .wait

/-! ## Every market ends -/

/-- **Liveness:** a day after the deadline, every market can be settled (a refund at worst). -/
theorem timeout_live {now t : Nat} (r : Reading) (h : t + grace ≤ now) : withTimeout now t r ≠ .wait := by
  unfold withTimeout; simp [h]

theorem withTimeout_early {now t : Nat} {r : Reading} (h : now < t + grace) : withTimeout now t r = r := by
  unfold withTimeout; simp; omega

/-! ## Burn: the result is the chain up to `t`

The chain's supply over time is `S`, which never rises (the mint has no mint authority). A settler at time `now`
reads `S now`. -/

/-- **Burn is sound:** YES means the supply was below `n` at some time at or before `t`; NO means it never was,
up to `t`. Whatever anyone burns after `t` can't make YES. -/
theorem burn_sound (S : Nat → Nat) (hS : ∀ a b, a ≤ b → S b ≤ S a) (n now t : Nat) :
    (readBurn (S now) n now t = .yes → ∃ τ, τ ≤ t ∧ S τ < n) ∧
    (readBurn (S now) n now t = .no → ∀ τ, τ ≤ t → n ≤ S τ) := by
  unfold readBurn
  refine ⟨fun h => ?_, fun h => ?_⟩
  · by_cases h1 : now ≤ t <;> by_cases h2 : S now < n <;> simp [h1, h2] at h
    exact ⟨now, h1, h2⟩
  · by_cases h1 : now ≤ t <;> by_cases h2 : S now < n <;> simp [h1, h2] at h
    intro τ hτ; have := hS τ now (by omega); omega

/-- **Burn settlers agree:** two settlers, at any two times, never read YES and NO. -/
theorem burn_agree (S : Nat → Nat) (hS : ∀ a b, a ≤ b → S b ≤ S a) (n a b t : Nat)
    (ha : readBurn (S a) n a t = .yes) (hb : readBurn (S b) n b t = .no) : False := by
  obtain ⟨τ, hτ, hlt⟩ := (burn_sound S hS n a t).1 ha
  have := (burn_sound S hS n b t).2 hb τ hτ; omega

/-! ## pump.fun graduation: the same, with a flag that only turns on -/

/-- **pump.fun is sound:** YES means the curve was complete at some time at or before `t`; NO means it wasn't,
at any time up to `t`. -/
theorem pump_sound (C : Nat → Bool) (hC : ∀ a b, a ≤ b → C a = true → C b = true) (now t : Nat) :
    (readPump (C now) now t = .yes → ∃ τ, τ ≤ t ∧ C τ = true) ∧
    (readPump (C now) now t = .no → ∀ τ, τ ≤ t → C τ = false) := by
  unfold readPump
  refine ⟨fun h => ?_, fun h => ?_⟩
  · by_cases h1 : now ≤ t <;> cases h2 : C now <;> simp [h1, h2] at h
    exact ⟨now, h1, h2⟩
  · by_cases h1 : now ≤ t <;> cases h2 : C now <;> simp [h1, h2] at h
    intro τ hτ
    cases h3 : C τ
    · rfl
    · have := hC τ now (by omega) h3; rw [h2] at this; cases this

theorem pump_agree (C : Nat → Bool) (hC : ∀ a b, a ≤ b → C a = true → C b = true) (a b t : Nat)
    (ha : readPump (C a) a t = .yes) (hb : readPump (C b) b t = .no) : False := by
  obtain ⟨τ, hτ, hc⟩ := (pump_sound C hC a t).1 ha
  have := (pump_sound C hC b t).2 hb τ hτ; rw [hc] at this; cases this

/-! ## Meteora DBC graduation -/

/-- Meteora graduation is exact: YES iff the curve finished at or before the deadline. -/
theorem readDbc_yes {pr f now t} : readDbc pr f now t = .yes ↔ 1 ≤ pr ∧ f ≤ t := by
  unfold readDbc; by_cases ha : 1 ≤ pr <;> by_cases hb : f ≤ t <;> by_cases h2 : t < now <;> simp [ha, hb, h2]

/-- NO only once the deadline has passed, without a finish at or before it. -/
theorem readDbc_no {pr f now t} : readDbc pr f now t = .no ↔ ¬(1 ≤ pr ∧ f ≤ t) ∧ t < now := by
  unfold readDbc; by_cases ha : 1 ≤ pr <;> by_cases hb : f ≤ t <;> by_cases h2 : t < now <;> simp [ha, hb, h2]

/-! ## Wallet holds: read only just after `t` -/

/-- **Holds is read at the deadline:** a YES or NO reading only comes from a balance read in the `holdsWindow`
seconds after `t`, and says exactly whether that balance reached `a`. -/
theorem holds_window {bal a now t} :
    (readHolds bal a now t = .yes ↔ t ≤ now ∧ now ≤ t + holdsWindow ∧ a ≤ bal) ∧
    (readHolds bal a now t = .no ↔ t ≤ now ∧ now ≤ t + holdsWindow ∧ bal < a) := by
  unfold readHolds
  constructor <;>
  by_cases h1 : now < t <;> by_cases h2 : t + holdsWindow < now <;> by_cases h3 : a ≤ bal <;>
    simp [h1, h2, h3] <;> omega

/-! ## SOL price: one pair of snapshots, and only that one

Raydium's snapshots form a history whose times never go back: snapshot `i + 1` comes after snapshot `i`. -/

/-- In a history whose times never go back, at most one snapshot is the last one at or before a given time. -/
theorem last_unique (ts : Nat → Nat) (h : ∀ i, ts i ≤ ts (i + 1)) (x i j : Nat)
    (hi : ts i ≤ x ∧ x < ts (i + 1)) (hj : ts j ≤ x ∧ x < ts (j + 1)) : i = j := by
  have hm : ∀ a b, a ≤ b → ts a ≤ ts b := by
    intro a b hab
    induction b with
    | zero =>
      have : a = 0 := by omega
      subst this; exact Nat.le_refl _
    | succ b ih =>
      by_cases e : a = b + 1
      · subst e; exact Nat.le_refl _
      · exact Nat.le_trans (ih (by omega)) (h b)
  rcases Nat.lt_trichotomy i j with hl | he | hl
  · have := hm (i + 1) j (by omega); omega
  · exact he
  · have := hm (j + 1) i (by omega); omega

/-- **Only one price:** whichever snapshots a settler shows, any two readings that aren't "wait" are the same,
because they must use the same two snapshots. `cum` is the running sum the pool keeps. -/
theorem price_unique (ts : Nat → Nat) (h : ∀ i, ts i ≤ ts (i + 1)) (cum : Nat → Int) (k : Int) (t s e s' e' : Nat)
    (h1 : readPrice (cum e - cum s) k (ts s) (ts (s + 1)) (ts e) (ts (e + 1)) t ≠ .wait)
    (h2 : readPrice (cum e' - cum s') k (ts s') (ts (s' + 1)) (ts e') (ts (e' + 1)) t ≠ .wait) :
    readPrice (cum e - cum s) k (ts s) (ts (s + 1)) (ts e) (ts (e + 1)) t =
    readPrice (cum e' - cum s') k (ts s') (ts (s' + 1)) (ts e') (ts (e' + 1)) t := by
  have acc : ∀ a b, readPrice (cum b - cum a) k (ts a) (ts (a + 1)) (ts b) (ts (b + 1)) t ≠ .wait →
      (ts a ≤ t - avgWindow ∧ t - avgWindow < ts (a + 1)) ∧ (ts b ≤ t ∧ t < ts (b + 1)) := by
    intro a b hr
    unfold readPrice at hr
    by_cases hw : ts a + avgWindow ≤ t ∧ t < ts (a + 1) + avgWindow ∧ ts b ≤ t ∧ t < ts (b + 1)
    · omega
    · simp [hw] at hr
  obtain ⟨hs, he⟩ := acc s e h1
  obtain ⟨hs', he'⟩ := acc s' e' h2
  rw [last_unique ts h _ s s' hs hs', last_unique ts h _ e e' he he']

/-- A YES or NO reading only uses snapshots from before the deadline, and compares the average tick with `k`. -/
theorem readPrice_yes {D k tsS tsS1 tsE tsE1 t} :
    readPrice D k tsS tsS1 tsE tsE1 t = .yes →
      tsS + avgWindow ≤ t ∧ tsE ≤ t ∧ tsS < tsE ∧ k * ((tsE - tsS : Nat) : Int) < D := by
  unfold readPrice
  by_cases h1 : tsS + avgWindow ≤ t ∧ t < tsS1 + avgWindow ∧ tsE ≤ t ∧ t < tsE1 <;> by_cases h2 : tsE ≤ tsS <;>
    by_cases h3 : k * ((tsE - tsS : Nat) : Int) < D <;> by_cases h4 : D < k * ((tsE - tsS : Nat) : Int) <;>
    simp [h1, h2, h3, h4] <;> omega

theorem readPrice_no {D k tsS tsS1 tsE tsE1 t} :
    readPrice D k tsS tsS1 tsE tsE1 t = .no →
      tsS + avgWindow ≤ t ∧ tsE ≤ t ∧ tsS < tsE ∧ D < k * ((tsE - tsS : Nat) : Int) := by
  unfold readPrice
  by_cases h1 : tsS + avgWindow ≤ t ∧ t < tsS1 + avgWindow ∧ tsE ≤ t ∧ t < tsE1 <;> by_cases h2 : tsE ≤ tsS <;>
    by_cases h3 : k * ((tsE - tsS : Nat) : Int) < D <;> by_cases h4 : D < k * ((tsE - tsS : Nat) : Int) <;>
    simp [h1, h2, h3, h4] <;> omega

end Decide
