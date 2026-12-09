import Program
import Decide.Proofs
import Decide.Resolve

/-!
# The program agrees with the model

`Program.lean` is what runs on chain: 64-bit numbers, account bytes, syscalls. `Decide/` is the model the
promises are proven on: unbounded numbers. This file proves the two meet where the money is decided:

* each market's reader in the program gives the same reading as the model's rule, on the same numbers
  (`burn_agrees`, `holds_agrees`, `pump_agrees`, `dbc_agrees`, `price_agrees`), and so does the one-day
  refund test (`timeout_agrees`; `settle` makes that test before reading the subject account);
* when the program's `payoutOf` returns an amount, it is exactly the model's `payout` for that position
  (`payoutOf_agrees`), so the 64-bit fee, share and sum don't round or wrap differently.

The compiled bytecode itself is tested (see `tests/`), not proven.
-/

namespace Link

open LeanSVM Kit Decide

/-- The byte the program stores for a reading. -/
def code : Reading → UInt8
  | .wait => Program.rWait
  | .yes => Program.rYes
  | .no => Program.rNo
  | .unclear => Program.rUnclear

/-- The byte the program stores in a settled market's `status`. -/
def status : Outcome → UInt8
  | .yes => Program.rYes
  | .no => Program.rNo
  | .refund => Program.rUnclear

/-! ## Readers -/

/-- The 64-bit sum `t + k` equals the true sum for any deadline at least a day below the 64-bit limit (every real
one: deadlines are at most 366 days out). -/
theorem add_toNat {t : UInt64} {k : Nat} (hk : k ≤ 86400) (ht : t.toNat + 86400 < 2 ^ 64) :
    (t + k.toUInt64).toNat = t.toNat + k := by
  rw [UInt64.toNat_add]; simp; omega

theorem timeout_agrees (now t : UInt64) (r : Reading) (ht : t.toNat + 86400 < 2 ^ 64) :
    Program.withTimeout now t (code r) = code (withTimeout now.toNat t.toNat r) := by
  have hg : (t + Program.grace).toNat = t.toNat + 86400 := add_toNat (k := 86400) (by decide) ht
  unfold Program.withTimeout Decide.withTimeout Decide.grace
  by_cases h : t.toNat + 86400 ≤ now.toNat <;> simp [UInt64.le_iff_toNat_le, hg, h, code]

theorem burn_agrees (supply n now t : UInt64) :
    Program.readBurn supply n now t = code (readBurn supply.toNat n.toNat now.toNat t.toNat) := by
  unfold Program.readBurn Decide.readBurn
  by_cases h1 : supply.toNat < n.toNat <;> by_cases h2 : now.toNat ≤ t.toNat <;>
    simp [UInt64.lt_iff_toNat_lt, UInt64.le_iff_toNat_le, h1, h2, code]

theorem holds_agrees (bal a now t : UInt64) (ht : t.toNat + 86400 < 2 ^ 64) :
    Program.readHolds bal a now t = code (readHolds bal.toNat a.toNat now.toNat t.toNat) := by
  have hw : (t + Program.holdsWindow).toNat = t.toNat + 60 := add_toNat (k := 60) (by decide) ht
  unfold Program.readHolds Decide.readHolds Decide.holdsWindow
  by_cases h1 : now.toNat < t.toNat <;> by_cases h2 : t.toNat + 60 < now.toNat <;>
    by_cases h3 : a.toNat ≤ bal.toNat <;>
    simp [UInt64.lt_iff_toNat_lt, UInt64.le_iff_toNat_le, hw, h1, h2, h3, code]

theorem pump_agrees (complete : Bool) (now t : UInt64) :
    Program.readPump complete now t = code (readPump complete now.toNat t.toNat) := by
  unfold Program.readPump Decide.readPump
  cases complete <;> by_cases h : now.toNat ≤ t.toNat <;> simp [UInt64.le_iff_toNat_le, h, code]

theorem dbc_agrees (progress : UInt8) (finish now t : UInt64) :
    Program.readDbc progress finish now t =
      code (readDbc progress.toNat finish.toNat now.toNat t.toNat) := by
  unfold Program.readDbc Decide.readDbc
  have hp : (1 ≤ progress) ↔ 1 ≤ progress.toNat := UInt8.le_iff_toNat_le
  by_cases h1 : 1 ≤ progress.toNat <;> by_cases h2 : finish.toNat ≤ t.toNat <;>
    by_cases h3 : t.toNat < now.toNat <;>
    simp [UInt64.le_iff_toNat_le, UInt64.lt_iff_toNat_lt, hp, h1, h2, h3, code]

/-- An i64 (a Raydium tick or running sum); the program holds its 64-bit pattern. As a signed number: -/
def signed (x : UInt64) : Int := if x.toNat < 2 ^ 63 then x.toNat else (x.toNat : Int) - 2 ^ 64

/-- Wrapping 64-bit math gets the sign right: if `D` is the true sum (equal to `cE − cS` up to wrap-around) and
`D − k × dt` is within ±2^63, then the wrapped `cE − cS − k × dt` is 0, or below 2^63, exactly when `D − k × dt` is
0, or not negative. -/
theorem wrap_sign (cE cS k dt : UInt64) (D : Int)
    (hD : (D - (signed cE - signed cS)) % 2 ^ 64 = 0)
    (hlo : -(2 ^ 63) < D - signed k * (dt.toNat : Int)) (hhi : D - signed k * (dt.toNat : Int) < 2 ^ 63) :
    (cE - cS - k * dt = 0 ↔ D - signed k * (dt.toNat : Int) = 0) ∧
    (cE - cS - k * dt < 0x8000000000000000 ↔ 0 ≤ D - signed k * (dt.toNat : Int)) := by
  have hX : (cE - cS - k * dt).toNat =
      (2 ^ 64 - (k.toNat * dt.toNat % 2 ^ 64) + (2 ^ 64 - cS.toNat + cE.toNat) % 2 ^ 64) % 2 ^ 64 := by
    rw [UInt64.toNat_sub, UInt64.toNat_mul, UInt64.toNat_sub]
  have ha := cE.toNat_lt_size
  have hb := cS.toNat_lt_size
  have hk := k.toNat_lt_size
  simp only [UInt64.size] at ha hb hk
  have hkd : signed k * (dt.toNat : Int) =
      ((k.toNat * dt.toNat : Nat) : Int) - (if k.toNat < 2 ^ 63 then 0 else 2 ^ 64 * (dt.toNat : Int)) := by
    unfold signed; split <;> push_cast <;> simp [Int.sub_mul]
  rw [hkd] at hlo hhi ⊢
  generalize k.toNat * dt.toNat = m at hX hlo hhi ⊢
  rw [← UInt64.toNat_inj, UInt64.lt_iff_toNat_lt]
  generalize (cE - cS - k * dt).toNat = x at hX ⊢
  simp only [UInt64.toNat_zero]
  unfold signed at hD
  constructor <;> split at hD <;> split at hD <;> split at hlo <;> split at hhi <;> simp_all <;> omega

/-- The program's price reader is the model's rule, for snapshot times below 2^32 (they are u32 values), a deadline
below 2^63, and a true window sum `D` whose distance from `k × dt` fits in an i64 (Raydium's ticks are within
±443,636 and a window spans well under 2^32 seconds, so it does by a wide margin). -/
theorem price_agrees (cS cE k tsS tsS1 tsE tsE1 t : UInt64) (D : Int)
    (h1 : tsS.toNat < 2 ^ 32) (h2 : tsS1.toNat < 2 ^ 32) (h3 : tsE.toNat < 2 ^ 32) (h4 : tsE1.toNat < 2 ^ 32)
    (ht : t.toNat < 2 ^ 63)
    (hD : (D - (signed cE - signed cS)) % 2 ^ 64 = 0)
    (hlo : -(2 ^ 63) < D - signed k * ((tsE.toNat - tsS.toNat : Nat) : Int))
    (hhi : D - signed k * ((tsE.toNat - tsS.toNat : Nat) : Int) < 2 ^ 63) :
    Program.readPrice cS cE k tsS tsS1 tsE tsE1 t =
      code (readPrice D (signed k) tsS.toNat tsS1.toNat tsE.toNat tsE1.toNat t.toNat) := by
  have hS : (tsS + Program.avgWindow).toNat = tsS.toNat + 600 := by
    rw [UInt64.toNat_add]; simp [Program.avgWindow]; omega
  have hS1 : (tsS1 + Program.avgWindow).toNat = tsS1.toNat + 600 := by
    rw [UInt64.toNat_add]; simp [Program.avgWindow]; omega
  unfold Program.readPrice Decide.readPrice Decide.avgWindow
  by_cases hw : tsS.toNat + 600 ≤ t.toNat ∧ t.toNat < tsS1.toNat + 600 ∧ tsE.toNat ≤ t.toNat ∧ t.toNat < tsE1.toNat
  case neg =>
    have : (!(tsS + Program.avgWindow ≤ t && t < tsS1 + Program.avgWindow && tsE ≤ t && t < tsE1)) = true := by
      simp [UInt64.lt_iff_toNat_lt, UInt64.le_iff_toNat_le, hS, hS1]; omega
    simp [this, hw, code]
  have hw' : (!(tsS + Program.avgWindow ≤ t && t < tsS1 + Program.avgWindow && tsE ≤ t && t < tsE1)) = false := by
    simp [UInt64.lt_iff_toNat_lt, UInt64.le_iff_toNat_le, hS, hS1]; omega
  have hwn : ¬ ¬ (tsS.toNat + 600 ≤ t.toNat ∧ t.toNat < tsS1.toNat + 600 ∧ tsE.toNat ≤ t.toNat ∧
      t.toNat < tsE1.toNat) := fun h => h hw
  simp only [hw', hwn, Bool.false_eq_true, ite_false]
  by_cases hle : tsE.toNat ≤ tsS.toNat
  · have : tsE ≤ tsS := UInt64.le_iff_toNat_le.mpr hle
    simp [this, hle, code]
  have hle' : ¬ (tsE ≤ tsS) := by rw [UInt64.le_iff_toNat_le]; exact hle
  simp only [hle', hle, ite_false]
  have hdt : (tsE - tsS).toNat = tsE.toNat - tsS.toNat :=
    UInt64.toNat_sub_of_le _ _ (UInt64.le_iff_toNat_le.mpr (by omega))
  rw [← hdt] at hlo hhi
  obtain ⟨hz, hpos⟩ := wrap_sign cE cS k (tsE - tsS) D hD hlo hhi
  rw [← hdt]
  generalize hv : D - signed k * ((tsE - tsS).toNat : Int) = v at hz hpos
  by_cases e0 : cE - cS - k * (tsE - tsS) = 0
  · have : v = 0 := hz.mp e0
    have ha : ¬ (signed k * ((tsE - tsS).toNat : Int) < D) := by omega
    have hb : ¬ (D < signed k * ((tsE - tsS).toNat : Int)) := by omega
    simp [e0, ha, hb, code]
  have hv0 : v ≠ 0 := fun h => e0 (hz.mpr h)
  have hb0 : (cE - cS - k * (tsE - tsS) == 0) = false := by simp [e0]
  simp only [hb0, Bool.false_eq_true, ite_false]
  by_cases hl : cE - cS - k * (tsE - tsS) < 0x8000000000000000
  · have : 0 < v := by have := hpos.mp hl; omega
    have ha : signed k * ((tsE - tsS).toNat : Int) < D := by omega
    simp [hl, ha, code]
  · have : v < 0 := by
      have : ¬ (0 ≤ v) := fun h => hl (hpos.mpr h)
      omega
    have ha : ¬ (signed k * ((tsE - tsS).toNat : Int) < D) := by omega
    have hb : D < signed k * ((tsE - tsS).toNat : Int) := by omega
    simp [hl, ha, hb, code]

/-! ## Payouts -/

/-- If the program's `payoutOf` returns `q` for a position of a settled market, `q` is the model's payout for that
position: same fee, same rounding, no wrap-around. (`payoutOf` needs 16 bytes of stack, for two `mulDiv64`.) -/
theorem payoutOf_agrees (m : Market) (u : Nat) (o : Outcome) (yesPot noPot y n q : UInt64)
    (s s' : SvmState) (hsp : 16 ≤ s.stackSp.toNat)
    (ho : m.outcome = some o) (hyp : m.yesPot = yesPot.toNat) (hnp : m.noPot = noPot.toNat)
    (hy : (m.pos u).yes = y.toNat) (hn : (m.pos u).no = n.toNat)
    (h : Program.payoutOf (status o) yesPot noPot y n s = .ok q s') :
    q.toNat = m.payout u := by
  unfold Program.payoutOf at h
  cases o with
  | yes =>
    simp only [status, Program.rYes, Program.rNo, Program.rUnclear, beq_self_eq_true] at h
    obtain ⟨fee, s1, hf, h⟩ := bind_ok h
    obtain ⟨share, s2, hs, h⟩ := bind_ok h
    obtain ⟨-, hfee, hsp1, -⟩ := Kit.mulDiv64_ok 16 hsp (by decide) hf
    obtain ⟨-, hshare, -, -⟩ := Kit.mulDiv64_ok 8 (by omega) (by decide) hs
    obtain ⟨hq, -, -⟩ := checkedAdd64_ok h
    have hfl : fee.toNat ≤ noPot.toNat := by
      rw [hfee]; simpa [feeOf, feeBps] using feeOf_le noPot.toNat
    rw [UInt64.toNat_sub_of_le _ _ (UInt64.le_iff_toNat_le.mpr hfl)] at hshare
    simp only [Market.payout, ho, Market.fee, hyp, hnp, hy, feeOf, feeBps]
    rw [hq, hshare, hfee]; rfl
  | no =>
    simp only [status, Program.rYes, Program.rNo, Program.rUnclear] at h
    simp only [show ((2 : UInt8) == 2) = true from rfl, ite_true] at h
    obtain ⟨fee, s1, hf, h⟩ := bind_ok h
    obtain ⟨share, s2, hs, h⟩ := bind_ok h
    obtain ⟨-, hfee, hsp1, -⟩ := Kit.mulDiv64_ok 16 hsp (by decide) hf
    obtain ⟨-, hshare, -, -⟩ := Kit.mulDiv64_ok 8 (by omega) (by decide) hs
    obtain ⟨hq, -, -⟩ := checkedAdd64_ok h
    have hfl : fee.toNat ≤ yesPot.toNat := by
      rw [hfee]; simpa [feeOf, feeBps] using feeOf_le yesPot.toNat
    rw [UInt64.toNat_sub_of_le _ _ (UInt64.le_iff_toNat_le.mpr hfl)] at hshare
    simp only [Market.payout, ho, Market.fee, hyp, hnp, hn, feeOf, feeBps]
    rw [hq, hshare, hfee]; rfl
  | refund =>
    simp only [status, Program.rYes, Program.rNo, Program.rUnclear] at h
    simp only [show ((3 : UInt8) == 2) = false from rfl, show ((3 : UInt8) == 3) = true from rfl,
      Bool.false_eq_true, ite_false, ite_true] at h
    obtain ⟨hq, -, -⟩ := checkedAdd64_ok h
    simp only [Market.payout, ho, hy, hn]; exact hq

end Link
