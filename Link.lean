import Program
import Decide.Proofs
import Decide.Resolve

/-!
# The program agrees with the model

`Program.lean` is what runs on chain: 64-bit numbers, account bytes, syscalls. `Decide/` is the model the
promises are proven on: unbounded numbers. This file proves the two meet where the money is decided:

* each market's reader in the program gives the same reading as the model's rule, on the same numbers
  (`burn_agrees`, `holds_agrees`, `pump_agrees`, `dbc_agrees`, `price_agrees`);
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

theorem burn_agrees (supply n now t : UInt64) :
    Program.readBurn supply n now t = code (readBurn supply.toNat n.toNat now.toNat t.toNat) := by
  unfold Program.readBurn Decide.readBurn
  by_cases h1 : supply.toNat < n.toNat <;> by_cases h2 : t.toNat ≤ now.toNat <;>
    simp [UInt64.lt_iff_toNat_lt, UInt64.le_iff_toNat_le, h1, h2, code]

theorem holds_agrees (bal a now t : UInt64) :
    Program.readHolds bal a now t = code (readHolds bal.toNat a.toNat now.toNat t.toNat) := by
  unfold Program.readHolds Decide.readHolds
  by_cases h1 : now.toNat < t.toNat <;> by_cases h2 : bal.toNat < a.toNat <;>
    by_cases h3 : a.toNat ≤ bal.toNat <;>
    simp [UInt64.lt_iff_toNat_lt, UInt64.le_iff_toNat_le, h1, h2, h3, code] <;> omega

theorem pump_agrees (complete : Bool) (now t : UInt64) :
    Program.readPump complete now t = code (readPump complete now.toNat t.toNat) := by
  unfold Program.readPump Decide.readPump
  cases complete <;> by_cases h : t.toNat ≤ now.toNat <;> simp [UInt64.le_iff_toNat_le, h, code]

theorem dbc_agrees (progress : UInt8) (finish now t : UInt64) :
    Program.readDbc progress finish now t =
      code (readDbc progress.toNat finish.toNat now.toNat t.toNat) := by
  unfold Program.readDbc Decide.readDbc
  have hp : (1 ≤ progress) ↔ 1 ≤ progress.toNat := UInt8.le_iff_toNat_le
  by_cases h1 : 1 ≤ progress.toNat <;> by_cases h2 : finish.toNat ≤ t.toNat <;>
    by_cases h3 : t.toNat ≤ now.toNat <;>
    simp [UInt64.le_iff_toNat_le, hp, h1, h2, h3, code]

/-- Pyth's price is an i64; the program holds its 64-bit pattern. As a signed number: -/
def signed (x : UInt64) : Int := if x.toNat < 2 ^ 63 then x.toNat else (x.toNat : Int) - 2 ^ 64

/-- For any deadline at least a day below the 64-bit limit (every real one: deadlines are at most 366 days out). -/
theorem price_agrees (price conf pub p t now : UInt64) (ht : t.toNat + 86400 < 2 ^ 64) :
    Program.readPrice price conf pub p t now =
      code (readPrice (signed price) conf.toNat pub.toNat p.toNat t.toNat now.toNat) := by
  have hpr := price.toNat_lt_size
  have hcf := conf.toNat_lt_size
  have hp := p.toNat_lt_size
  simp only [UInt64.size] at hpr hcf hp
  have hw120 : (t + Program.priceWindow).toNat = t.toNat + 120 := by
    rw [UInt64.toNat_add]; simp [Program.priceWindow]; omega
  have hg : (t + Program.priceGrace).toNat = t.toNat + 86400 := by
    rw [UInt64.toNat_add]; simp [Program.priceGrace]; omega
  unfold Program.readPrice Decide.readPrice signed Decide.priceWindow Decide.priceGrace
  by_cases hw : pub.toNat < t.toNat ∨ t.toNat + 120 < pub.toNat
  · have : (pub < t || t + Program.priceWindow < pub || t + Program.priceWindow < t) = true := by
      simp [UInt64.lt_iff_toNat_lt, hw120]; omega
    have hlate : (t + Program.priceGrace ≤ now && t ≤ t + Program.priceGrace) =
        decide (t.toNat + 86400 ≤ now.toNat) := by
      have h2 : t ≤ t + Program.priceGrace := by rw [UInt64.le_iff_toNat_le, hg]; omega
      simp [UInt64.le_iff_toNat_le, hg, h2]
    rw [ite_eq_left this, hlate]
    by_cases hn : t.toNat + 86400 ≤ now.toNat <;> simp [hw, hn, code]
  have hw' : (pub < t || t + Program.priceWindow < pub || t + Program.priceWindow < t) = false := by
    simp [UInt64.lt_iff_toNat_lt, hw120]; omega
  simp only [hw', hw, Bool.false_eq_true, ite_false]
  by_cases hneg : 2 ^ 63 ≤ price.toNat
  · have h1 : price ≥ 0x8000000000000000 := by
      show (0x8000000000000000 : UInt64) ≤ price
      rw [UInt64.le_iff_toNat_le]; simp; omega
    have h3 : ¬ (price.toNat < 2 ^ 63) := by omega
    simp only [h1, h3, ite_true, ite_false]
    split
    · rfl
    · exfalso; omega
  have h1 : ¬ (price ≥ 0x8000000000000000) := by
    show ¬ ((0x8000000000000000 : UInt64) ≤ price)
    rw [UInt64.le_iff_toNat_le]; simp; omega
  have h3 : price.toNat < 2 ^ 63 := by omega
  simp only [h1, h3, ite_true, ite_false]
  have hnn : ¬ ((price.toNat : Int) < 0) := by omega
  simp only [hnn, ite_false]
  -- the YES test
  by_cases hy : (p.toNat : Int) < (price.toNat : Int) - conf.toNat
  · have hc : conf < price := by rw [UInt64.lt_iff_toNat_lt]; omega
    have hs : (price - conf).toNat = price.toNat - conf.toNat :=
      UInt64.toNat_sub_of_le _ _ (by rw [UInt64.le_iff_toNat_le]; omega)
    have hpp : p < price - conf := by rw [UInt64.lt_iff_toNat_lt, hs]; omega
    simp [hc, hpp, hy, code]
  have hyes : (conf < price && p < price - conf) = false := by
    by_cases hc : conf < price
    · have hs : (price - conf).toNat = price.toNat - conf.toNat :=
        UInt64.toNat_sub_of_le _ _ (UInt64.le_of_lt hc)
      have : ¬ (p < price - conf) := by
        rw [UInt64.lt_iff_toNat_lt, hs]; rw [UInt64.lt_iff_toNat_lt] at hc; omega
      simp [hc, this]
    · simp [hc]
  simp only [hyes, hy, Bool.false_eq_true, ite_false]
  -- the NO test
  by_cases hn : (price.toNat : Int) + conf.toNat < p.toNat
  · have hsum : (price + conf).toNat = price.toNat + conf.toNat := by
      rw [UInt64.toNat_add]; omega
    have ha : price + conf ≥ price := by
      show price ≤ price + conf; rw [UInt64.le_iff_toNat_le, hsum]; omega
    have hb : price + conf < p := by rw [UInt64.lt_iff_toNat_lt, hsum]; omega
    simp [ha, hb, hn, code]
  have hno : (decide (price + conf ≥ price) && decide (price + conf < p)) = false := by
    by_cases hov : price.toNat + conf.toNat < 2 ^ 64
    · have hsum : (price + conf).toNat = price.toNat + conf.toNat := by
        rw [UInt64.toNat_add]; omega
      have : ¬ (price + conf < p) := by rw [UInt64.lt_iff_toNat_lt, hsum]; omega
      simp [this]
    · have hsum : (price + conf).toNat = price.toNat + conf.toNat - 2 ^ 64 := by
        rw [UInt64.toNat_add]; omega
      have : ¬ (price + conf ≥ price) := by
        show ¬ (price ≤ price + conf); rw [UInt64.le_iff_toNat_le, hsum]; omega
      simp [this]
  simp [hno, hn, code]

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
