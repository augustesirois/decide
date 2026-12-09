import Decide.Model

/-!
# The market's promises

`Inv` ties the market's counters to its bettors' positions. It holds for a new market and after every
instruction (`Step.inv`), so it holds for every market the program can reach. The promises follow from it.
-/

namespace Decide
namespace Market

/-! ## Small facts about payouts -/

/-- The payout only depends on the outcome, the pots and the user's two stakes. -/
theorem payout_congr {m m' : Market} {u : Nat} (ho : m'.outcome = m.outcome) (hy : m'.yesPot = m.yesPot)
    (hn : m'.noPot = m.noPot) (h1 : (m'.pos u).yes = (m.pos u).yes) (h2 : (m'.pos u).no = (m.pos u).no) :
    m'.payout u = m.payout u := by
  have hf : m'.fee = m.fee := by unfold fee; rw [ho, hy, hn]
  unfold payout; rw [ho, hy, hn, hf, h1, h2]

theorem fee_congr {m m' : Market} (ho : m'.outcome = m.outcome) (hy : m'.yesPot = m.yesPot)
    (hn : m'.noPot = m.noPot) : m'.fee = m.fee := by
  unfold fee; rw [ho, hy, hn]

theorem payout_empty {m : Market} {u : Nat} (h : m.pos u = Pos.empty) : m.payout u = 0 := by
  unfold payout; rw [h]; split <;> simp [Pos.empty]

theorem payout_none {m : Market} (h : m.outcome = none) (u : Nat) : m.payout u = 0 := by
  unfold payout; rw [h]

theorem fee_of_none {m : Market} (h : m.outcome = none) : m.fee = 0 := by unfold fee; rw [h]
theorem fee_of_refund {m : Market} (h : m.outcome = some .refund) : m.fee = 0 := by unfold fee; rw [h]
theorem fee_of_yes {m : Market} (h : m.outcome = some .yes) : m.fee = feeOf m.noPot := by unfold fee; rw [h]
theorem fee_of_no {m : Market} (h : m.outcome = some .no) : m.fee = feeOf m.yesPot := by unfold fee; rw [h]
theorem payout_of_refund {m : Market} (h : m.outcome = some .refund) (u : Nat) :
    m.payout u = (m.pos u).yes + (m.pos u).no := by unfold payout; rw [h]

/-! Fields of the markets after each instruction. -/
section posts
variable (m : Market) (u v : Nat) (side : Side) (amt : Nat) (r : Reading)
@[simp] theorem betPost_outcome : (m.betPost u side amt).outcome = m.outcome := rfl
@[simp] theorem betPost_paid : (m.betPost u side amt).paid = m.paid := rfl
@[simp] theorem betPost_feeSwept : (m.betPost u side amt).feeSwept = m.feeSwept := rfl
@[simp] theorem betPost_vault : (m.betPost u side amt).vault = m.vault + amt := rfl
@[simp] theorem betPost_bettors :
    (m.betPost u side amt).bettors = if u ∈ m.bettors then m.bettors else u :: m.bettors := rfl
@[simp] theorem betPost_yesPot :
    (m.betPost u side amt).yesPot = if side = .yes then m.yesPot + amt else m.yesPot := rfl
@[simp] theorem betPost_noPot :
    (m.betPost u side amt).noPot = if side = .no then m.noPot + amt else m.noPot := rfl
@[simp] theorem betPost_pos :
    (m.betPost u side amt).pos v = if v = u then addStake (m.pos u) side amt else m.pos v := rfl
@[simp] theorem settlePost_outcome : (m.settlePost r).outcome = some (m.outcomeOf r) := rfl
@[simp] theorem settlePost_paid : (m.settlePost r).paid = m.paid := rfl
@[simp] theorem settlePost_feeSwept : (m.settlePost r).feeSwept = m.feeSwept := rfl
@[simp] theorem settlePost_vault : (m.settlePost r).vault = m.vault := rfl
@[simp] theorem settlePost_bettors : (m.settlePost r).bettors = m.bettors := rfl
@[simp] theorem settlePost_yesPot : (m.settlePost r).yesPot = m.yesPot := rfl
@[simp] theorem settlePost_noPot : (m.settlePost r).noPot = m.noPot := rfl
@[simp] theorem settlePost_pos : (m.settlePost r).pos = m.pos := rfl
@[simp] theorem claimPost_outcome : (m.claimPost u).outcome = m.outcome := rfl
@[simp] theorem claimPost_paid : (m.claimPost u).paid = m.paid + m.payout u := rfl
@[simp] theorem claimPost_feeSwept : (m.claimPost u).feeSwept = m.feeSwept := rfl
@[simp] theorem claimPost_vault : (m.claimPost u).vault = m.vault - m.payout u := rfl
@[simp] theorem claimPost_bettors : (m.claimPost u).bettors = m.bettors := rfl
@[simp] theorem claimPost_yesPot : (m.claimPost u).yesPot = m.yesPot := rfl
@[simp] theorem claimPost_noPot : (m.claimPost u).noPot = m.noPot := rfl
@[simp] theorem claimPost_pos :
    (m.claimPost u).pos v = if v = u then { m.pos u with claimed := true } else m.pos v := rfl
@[simp] theorem sweepPost_outcome : m.sweepPost.outcome = m.outcome := rfl
@[simp] theorem sweepPost_paid : m.sweepPost.paid = m.paid := rfl
@[simp] theorem sweepPost_feeSwept : m.sweepPost.feeSwept = true := rfl
@[simp] theorem sweepPost_vault : m.sweepPost.vault = m.vault - m.fee := rfl
@[simp] theorem sweepPost_bettors : m.sweepPost.bettors = m.bettors := rfl
@[simp] theorem sweepPost_yesPot : m.sweepPost.yesPot = m.yesPot := rfl
@[simp] theorem sweepPost_noPot : m.sweepPost.noPot = m.noPot := rfl
@[simp] theorem sweepPost_pos : m.sweepPost.pos = m.pos := rfl
end posts

theorem claimPost_payout (m : Market) (u v : Nat) : (m.claimPost u).payout v = m.payout v :=
  payout_congr rfl rfl rfl (by simp only [claimPost_pos]; split <;> simp_all)
    (by simp only [claimPost_pos]; split <;> simp_all)
theorem claimPost_fee (m : Market) (u : Nat) : (m.claimPost u).fee = m.fee := fee_congr rfl rfl rfl
theorem sweepPost_payout (m : Market) (v : Nat) : m.sweepPost.payout v = m.payout v := rfl
theorem sweepPost_fee (m : Market) : m.sweepPost.fee = m.fee := rfl

theorem fee_le_vaultless {m : Market} : m.fee ≤ m.yesPot + m.noPot := by
  unfold fee; split
  · have := feeOf_le m.noPot; omega
  · have := feeOf_le m.yesPot; omega
  · omega

/-- What a user has already been paid (their payout if claimed, else 0). -/
def claimedPay (m : Market) (u : Nat) : Nat := if (m.pos u).claimed then m.payout u else 0
/-- What a user can still claim. -/
def unclaimedPay (m : Market) (u : Nat) : Nat := if (m.pos u).claimed then 0 else m.payout u

theorem payout_split (m : Market) (u : Nat) : m.payout u = m.claimedPay u + m.unclaimedPay u := by
  unfold claimedPay unclaimedPay; split <;> simp

/-- The fee if it has been sent to the treasury, else 0. -/
def feeOut (m : Market) : Nat := if m.feeSwept then m.fee else 0

theorem feeOut_of_not_swept {m : Market} (h : m.feeSwept = false) : m.feeOut = 0 := by
  unfold feeOut; rw [h]; rfl

/-! ## The invariant -/

structure Inv (m : Market) : Prop where
  nodup : m.bettors.Nodup
  outside : ∀ u, u ∉ m.bettors → m.pos u = Pos.empty
  yesSum : m.yesPot = sumL (fun u => (m.pos u).yes) m.bettors
  noSum : m.noPot = sumL (fun u => (m.pos u).no) m.bettors
  backed : m.vault + m.paid + m.feeOut = m.yesPot + m.noPot
  paidSum : m.paid = sumL m.claimedPay m.bettors
  openClean : m.outcome = none → m.paid = 0 ∧ m.feeSwept = false ∧ ∀ u, (m.pos u).claimed = false
  sweptSettled : m.feeSwept = true → m.outcome = some .yes ∨ m.outcome = some .no
  decided : m.outcome = some .yes ∨ m.outcome = some .no → 0 < m.yesPot ∧ 0 < m.noPot

theorem sumL_zero {f : Nat → Nat} : ∀ {l : List Nat}, (∀ u ∈ l, f u = 0) → sumL f l = 0
  | [], _ => rfl
  | u :: l, h => by
    simp only [sumL_cons, h u (List.mem_cons_self ..), sumL_zero (fun v hv => h v (List.mem_cons_of_mem _ hv))]

/-! ## Promise 2: all payouts plus the fee fit in the pot -/

/-- Winners' payouts: stakes `y` summing to `W`, sharing `K`. Rounding down keeps the total within `W + K`. -/
theorem win_sum_le (y : Nat → Nat) (l : List Nat) (W K : Nat) (hW : 0 < W) (hs : sumL y l = W) :
    sumL (fun u => y u + y u * K / W) l ≤ W + K := by
  rw [sumL_add, hs]
  have h1 := sumL_div_le (fun u => y u * K) W l
  rw [sumL_mul, hs, Nat.mul_div_cancel_left K hW] at h1
  omega

theorem total_payout_le {m : Market} (hI : m.Inv) : sumL m.payout m.bettors + m.fee ≤ m.yesPot + m.noPot := by
  cases ho : m.outcome with
  | none =>
    rw [sumL_zero (fun u _ => payout_none ho u), fee_of_none ho]; omega
  | some o =>
    cases o with
    | refund =>
      have : sumL m.payout m.bettors = m.yesPot + m.noPot := by
        rw [hI.yesSum, hI.noSum, ← sumL_add]
        exact sumL_congr (fun u _ => payout_of_refund ho u)
      rw [fee_of_refund ho]; omega
    | yes =>
      have hd := hI.decided (Or.inl ho)
      have hf : m.fee = feeOf m.noPot := by unfold fee; rw [ho]
      have hle := feeOf_le m.noPot
      have h := win_sum_le (fun u => (m.pos u).yes) m.bettors m.yesPot (m.noPot - m.fee) hd.1 hI.yesSum.symm
      have he : sumL m.payout m.bettors =
          sumL (fun u => (m.pos u).yes + (m.pos u).yes * (m.noPot - m.fee) / m.yesPot) m.bettors :=
        sumL_congr (fun u _ => by unfold payout; rw [ho])
      omega
    | no =>
      have hd := hI.decided (Or.inr ho)
      have hf : m.fee = feeOf m.yesPot := by unfold fee; rw [ho]
      have hle := feeOf_le m.yesPot
      have h := win_sum_le (fun u => (m.pos u).no) m.bettors m.noPot (m.yesPot - m.fee) hd.2 hI.noSum.symm
      have he : sumL m.payout m.bettors =
          sumL (fun u => (m.pos u).no + (m.pos u).no * (m.yesPot - m.fee) / m.noPot) m.bettors :=
        sumL_congr (fun u _ => by unfold payout; rw [ho])
      omega

/-! ## Solvency: the vault always covers what is still owed -/

theorem unclaimed_plus_fee_le_vault {m : Market} (hI : m.Inv) :
    sumL m.unclaimedPay m.bettors + (m.fee - m.feeOut) ≤ m.vault := by
  have h := total_payout_le hI
  rw [sumL_split _ _ _ (payout_split m), ← hI.paidSum] at h
  have hb := hI.backed
  have : m.feeOut ≤ m.fee := by unfold feeOut; split <;> omega
  omega

/-- Every unclaimed payout is covered by the vault. -/
theorem payout_le_vault {m : Market} (hI : m.Inv) {u : Nat} (hc : (m.pos u).claimed = false) :
    m.payout u ≤ m.vault := by
  by_cases hu : u ∈ m.bettors
  · have h1 := le_sumL m.unclaimedPay hu
    have h2 := unclaimed_plus_fee_le_vault hI
    have : m.unclaimedPay u = m.payout u := by unfold unclaimedPay; rw [hc]; rfl
    omega
  · rw [payout_empty (hI.outside u hu)]; exact Nat.zero_le _

/-- The unpaid fee is covered by the vault. -/
theorem fee_le_vault {m : Market} (hI : m.Inv) (hs : m.feeSwept = false) : m.fee ≤ m.vault := by
  have h := unclaimed_plus_fee_le_vault hI
  have : m.feeOut = 0 := by unfold feeOut; rw [hs]; rfl
  omega

/-! ## Every instruction keeps the invariant -/

theorem create_inv (c k : Nat) : (create c k).Inv where
  nodup := List.nodup_nil
  outside := fun _ _ => rfl
  yesSum := rfl
  noSum := rfl
  backed := by simp [create, feeOut]
  paidSum := rfl
  openClean := fun _ => ⟨rfl, rfl, fun _ => rfl⟩
  sweptSettled := by simp [create]
  decided := by simp [create]

/-- How a sum over the bettors changes when user `u` adds `extra` to their term. -/
theorem sumL_bet {l : List Nat} (hnd : l.Nodup) {f g : Nat → Nat} {u extra : Nat} (hout : u ∉ l → f u = 0)
    (hg : ∀ v, g v = if v = u then f u + extra else f v) :
    sumL g (if u ∈ l then l else u :: l) = sumL f l + extra := by
  have hother : ∀ v, v ≠ u → g v = f v := fun v hv => by rw [hg v, ite_eq_right hv]
  have hgu : g u = f u + extra := by rw [hg u, ite_eq_left rfl]
  by_cases hu : u ∈ l
  · rw [ite_eq_left hu]; have := sumL_update_mem hnd hu hother; omega
  · rw [ite_eq_right hu, sumL_cons, sumL_update_not_mem hu hother, hgu, hout hu]; omega

theorem setPos_apply (m : Market) (u : Nat) (p : Pos) (v : Nat) :
    m.setPos u p v = if v = u then p else m.pos v := rfl

theorem bet_inv {m m' : Market} {u side amt now r} (hI : m.Inv) (h : m.bet u side amt now r = some m') :
    m'.Inv := by
  unfold bet at h
  split at h
  · rename_i hc
    obtain ⟨ho, -, -, -, -⟩ := hc
    obtain ⟨hp0, hfs, hcl⟩ := hI.openClean ho
    injection h with h; subst h
    have hmem : u ∈ (m.betPost u side amt).bettors := by
      by_cases hu : u ∈ m.bettors <;> simp [hu]
    have hout0 : u ∉ m.bettors → (m.pos u) = Pos.empty := hI.outside u
    constructor
    · by_cases hu : u ∈ m.bettors
      · simp only [betPost_bettors, ite_eq_left hu]; exact hI.nodup
      · simp only [betPost_bettors, ite_eq_right hu]; exact List.nodup_cons.mpr ⟨hu, hI.nodup⟩
    · intro v hv
      have hvu : v ≠ u := fun e => hv (e ▸ hmem)
      have hv' : v ∉ m.bettors := fun e => hv (by by_cases hu : u ∈ m.bettors <;> simp [hu, e])
      simp only [betPost_pos, ite_eq_right hvu]; exact hI.outside v hv'
    · simp only [betPost_yesPot, betPost_bettors]
      rw [sumL_bet hI.nodup (f := fun v => (m.pos v).yes) (extra := if side = .yes then amt else 0)
        (fun hu => by simp [hout0 hu, Pos.empty])
        (fun v => by simp only [betPost_pos]; split <;> cases side <;> simp [addStake]), ← hI.yesSum]
      cases side <;> simp
    · simp only [betPost_noPot, betPost_bettors]
      rw [sumL_bet hI.nodup (f := fun v => (m.pos v).no) (extra := if side = .no then amt else 0)
        (fun hu => by simp [hout0 hu, Pos.empty])
        (fun v => by simp only [betPost_pos]; split <;> cases side <;> simp [addStake]), ← hI.noSum]
      cases side <;> simp
    · have hb := hI.backed
      rw [feeOut_of_not_swept hfs] at hb
      rw [feeOut_of_not_swept (by simp [hfs])]
      simp only [betPost_vault, betPost_paid, betPost_yesPot, betPost_noPot]
      cases side <;> simp <;> omega
    · simp only [betPost_paid, hp0]
      exact (sumL_zero (fun v _ => by
        unfold claimedPay; rw [payout_none (by simp [ho])]; split <;> rfl)).symm
    · intro _
      refine ⟨by simp [hp0], by simp [hfs], fun v => ?_⟩
      simp only [betPost_pos]; split
      · cases side <;> simp [addStake, hcl u]
      · exact hcl v
    · intro hs; simp [hfs] at hs
    · intro hd; simp [ho] at hd
  · cases h

theorem settle_inv {m m' : Market} {r} (hI : m.Inv) (h : m.settle r = some m') : m'.Inv := by
  unfold settle at h
  split at h
  · rename_i hc
    obtain ⟨ho, -⟩ := hc
    obtain ⟨hp0, hfs, hcl⟩ := hI.openClean ho
    injection h with h; subst h
    constructor
    · exact hI.nodup
    · exact hI.outside
    · exact hI.yesSum
    · exact hI.noSum
    · have hb := hI.backed
      rw [feeOut_of_not_swept hfs] at hb
      rw [feeOut_of_not_swept (by simp [hfs])]; simpa using hb
    · simp only [settlePost_paid, hp0]
      exact (sumL_zero (fun v _ => by unfold claimedPay; simp [hcl v])).symm
    · intro hn; simp at hn
    · intro hs; simp [hfs] at hs
    · intro hd
      simp only [settlePost_outcome, Option.some.injEq, settlePost_yesPot, settlePost_noPot] at hd ⊢
      unfold outcomeOf at hd
      split at hd
      · simp at hd
      · omega
  · cases h

theorem claim_inv {m m' : Market} {u} (hI : m.Inv) (h : m.claim u = some m') : m'.Inv := by
  unfold claim at h
  split at h
  · rename_i hc
    obtain ⟨ho, hcl, hpos, hle⟩ := hc
    injection h with h; subst h
    have hu : u ∈ m.bettors := by
      by_cases hu : u ∈ m.bettors
      · exact hu
      · rw [payout_empty (hI.outside u hu)] at hpos; omega
    constructor
    · exact hI.nodup
    · intro v hv
      have hvu : v ≠ u := fun e => hv (e ▸ hu)
      simp only [claimPost_pos, ite_eq_right hvu]; exact hI.outside v hv
    · rw [claimPost_yesPot, hI.yesSum]
      exact sumL_congr (fun v _ => by simp only [claimPost_pos]; split <;> simp_all)
    · rw [claimPost_noPot, hI.noSum]
      exact sumL_congr (fun v _ => by simp only [claimPost_pos]; split <;> simp_all)
    · have hb := hI.backed
      have hfo : (m.claimPost u).feeOut = m.feeOut := by
        unfold feeOut; rw [claimPost_feeSwept, claimPost_fee]
      rw [hfo, claimPost_vault, claimPost_paid, claimPost_yesPot, claimPost_noPot]; omega
    · have hupd := sumL_update_mem (f := m.claimedPay) (g := (m.claimPost u).claimedPay) hI.nodup hu
        (fun v hv => by unfold claimedPay; rw [claimPost_payout]; simp only [claimPost_pos, ite_eq_right hv])
      have hf0 : m.claimedPay u = 0 := by unfold claimedPay; rw [hcl]; rfl
      have hg : (m.claimPost u).claimedPay u = m.payout u := by
        unfold claimedPay; rw [claimPost_payout]; simp
      rw [claimPost_paid, claimPost_bettors, hI.paidSum]; omega
    · intro hn; exact absurd hn (by simpa using ho)
    · intro hs; simpa using hI.sweptSettled (by simpa using hs)
    · intro hd; simpa using hI.decided (by simpa using hd)
  · cases h

theorem sweep_inv {m m' : Market} (hI : m.Inv) (h : m.sweep = some m') : m'.Inv := by
  unfold sweep at h
  split at h
  · rename_i hc
    obtain ⟨hyn, hfs, hle⟩ := hc
    injection h with h; subst h
    constructor
    · exact hI.nodup
    · exact hI.outside
    · exact hI.yesSum
    · exact hI.noSum
    · have hb := hI.backed
      rw [feeOut_of_not_swept hfs] at hb
      have : m.sweepPost.feeOut = m.fee := by unfold feeOut; simp [sweepPost_fee]
      rw [this, sweepPost_vault, sweepPost_paid, sweepPost_yesPot, sweepPost_noPot]; omega
    · exact hI.paidSum
    · intro hn; rcases hyn with h | h <;> simp [h] at hn
    · intro _; simpa using hyn
    · intro hd; simpa using hI.decided (by simpa using hd)
  · cases h

theorem Step.inv {m m' : Market} (hI : m.Inv) : Step m m' → m'.Inv
  | .bet _ _ _ _ _ h => bet_inv hI h
  | .settle _ h => settle_inv hI h
  | .claim _ h => claim_inv hI h
  | .sweep h => sweep_inv hI h

/-- Markets the program can reach: created, then any instructions. -/
inductive Reachable : Market → Prop
  | create (c k : Nat) : Reachable (create c k)
  | step {m m'} : Reachable m → Step m m' → Reachable m'

theorem Reachable.inv {m : Market} : Reachable m → m.Inv
  | .create c k => create_inv c k
  | .step h s => Step.inv h.inv s

/-! ## The promises -/

/-- **1. Fully backed:** the vault plus what was paid out (and the fee, once sent) is exactly what was bet. -/
theorem fully_backed {m : Market} (h : Reachable m) : m.vault + m.paid + m.feeOut = m.yesPot + m.noPot :=
  h.inv.backed

/-- **2. Payouts add up:** everyone's payout plus the fee never exceeds the two pots. -/
theorem payouts_add_up {m : Market} (h : Reachable m) :
    sumL m.payout m.bettors + m.fee ≤ m.yesPot + m.noPot :=
  total_payout_le h.inv

/-- **2b. Never short:** a claim or the fee sweep never fails for lack of SOL. -/
theorem claim_never_short {m : Market} (h : Reachable m) {u : Nat} (hc : (m.pos u).claimed = false) :
    m.payout u ≤ m.vault :=
  payout_le_vault h.inv hc

theorem claim_succeeds {m : Market} (h : Reachable m) {u : Nat} (ho : m.outcome ≠ none)
    (hc : (m.pos u).claimed = false) (hp : 0 < m.payout u) : (m.claim u).isSome := by
  unfold claim; rw [ite_eq_left ⟨ho, hc, hp, claim_never_short h hc⟩]; rfl

theorem sweep_succeeds {m : Market} (h : Reachable m) (ho : m.outcome = some .yes ∨ m.outcome = some .no)
    (hs : m.feeSwept = false) : m.sweep.isSome := by
  unfold sweep; rw [ite_eq_left ⟨ho, hs, fee_le_vault h.inv hs⟩]; rfl

/-- **3. Winning never loses money:** a winner gets back at least their winning stake. -/
theorem winner_gets_stake_yes {m : Market} {u : Nat} (ho : m.outcome = some .yes) :
    (m.pos u).yes ≤ m.payout u := by
  unfold payout; rw [ho]; exact Nat.le_add_right _ _

theorem winner_gets_stake_no {m : Market} {u : Nat} (ho : m.outcome = some .no) :
    (m.pos u).no ≤ m.payout u := by
  unfold payout; rw [ho]; exact Nat.le_add_right _ _

/-- **4. Exact shares, once:** a claim pays exactly the payout, and a
second claim fails. -/
theorem claim_pays_exactly {m m' : Market} {u : Nat} (h : m.claim u = some m') :
    m'.vault = m.vault - m.payout u ∧ m'.paid = m.paid + m.payout u ∧ m.payout u ≤ m.vault := by
  unfold claim at h; split at h
  · rename_i hc; injection h with h; subst h; exact ⟨rfl, rfl, hc.2.2.2⟩
  · cases h

theorem claim_once {m m' : Market} {u : Nat} (h : m.claim u = some m') : m'.claim u = none := by
  unfold claim at h; split at h
  · injection h with h; subst h
    unfold claim
    rw [ite_eq_right]
    intro ⟨_, hc, _⟩
    simp at hc
  · cases h

/-- The winner's payout formula, for a YES market (NO is symmetric). -/
theorem payout_yes {m : Market} {u : Nat} (ho : m.outcome = some .yes) :
    m.payout u = (m.pos u).yes + (m.pos u).yes * (m.noPot - feeOf m.noPot) / m.yesPot := by
  unfold payout fee; rw [ho]

/-- **5. Refunds are exact:** each user gets back both stakes, there is no fee, and the refunds add up to the
pots. -/
theorem refund_exact {m : Market} {u : Nat} (ho : m.outcome = some .refund) :
    m.payout u = (m.pos u).yes + (m.pos u).no ∧ m.fee = 0 := by
  unfold payout fee; rw [ho]; exact ⟨rfl, rfl⟩

theorem refunds_total {m : Market} (h : Reachable m) (ho : m.outcome = some .refund) :
    sumL m.payout m.bettors = m.yesPot + m.noPot := by
  have hI := h.inv
  rw [hI.yesSum, hI.noSum, ← sumL_add]
  exact sumL_congr (fun u _ => (refund_exact ho).1)

/-- **6. The chain decides:** settling sets exactly the outcome the reading gives, and a one-sided market
refunds. -/
theorem settle_outcome {m m' : Market} {r : Reading} (h : m.settle r = some m') :
    m.outcome = none ∧ r ≠ .wait ∧ m'.outcome = some (m.outcomeOf r) := by
  unfold settle at h; split at h
  · rename_i hc; injection h with h; subst h; exact ⟨hc.1, hc.2, rfl⟩
  · cases h

theorem outcomeOf_yes {m : Market} {r : Reading} :
    m.outcomeOf r = .yes ↔ 0 < m.yesPot ∧ 0 < m.noPot ∧ r = .yes := by
  unfold outcomeOf; split
  · simp; omega
  · rename_i hz; cases r <;> simp <;> omega

theorem outcomeOf_no {m : Market} {r : Reading} :
    m.outcomeOf r = .no ↔ 0 < m.yesPot ∧ 0 < m.noPot ∧ r = .no := by
  unfold outcomeOf; split
  · simp; omega
  · rename_i hz; cases r <;> simp <;> omega

/-- **7. No betting on a known result:** a bet needs an open market, the clock before `closesAt`, and a chain
reading of "not settleable yet". Settling needs the opposite reading, so no state allows both. -/
theorem bet_requires {m m' : Market} {u side amt now r} (h : m.bet u side amt now r = some m') :
    m.outcome = none ∧ now < m.closesAt ∧ r = .wait ∧ minBet ≤ amt ∧ m.yesPot + m.noPot + amt ≤ m.cap := by
  unfold bet at h; split at h
  · rename_i hc; exact hc
  · cases h

theorem not_bet_and_settle {m m₁ m₂ : Market} {u side amt now r}
    (hb : m.bet u side amt now r = some m₁) : m.settle r ≠ some m₂ := by
  intro hs
  exact (settle_outcome hs).2.1 (bet_requires hb).2.2.1

theorem no_bet_after_settle {m m' : Market} {r : Reading} (h : m.settle r = some m')
    (u side amt now r') : m'.bet u side amt now r' = none := by
  have ho := (settle_outcome h).2.2
  unfold bet; rw [ite_eq_right]; intro ⟨h1, _⟩; rw [ho] at h1; cases h1

/-- **8. No admin:** the vault only shrinks through a claim (by that user's payout) or the fee sweep (by the
fee); bets only add to it and settling leaves it alone. -/
theorem vault_moves {m m' : Market} (s : Step m m') :
    (m.vault ≤ m'.vault) ∨ (∃ u, m.claim u = some m' ∧ m'.vault = m.vault - m.payout u) ∨
    (m.sweep = some m' ∧ m'.vault = m.vault - m.fee) := by
  cases s with
  | bet u side amt now r h =>
    left; unfold bet at h; split at h
    · injection h with h; subst h; exact Nat.le_add_right _ _
    · cases h
  | settle r h =>
    left; unfold settle at h; split at h
    · injection h with h; subst h; exact Nat.le_refl _
    · cases h
  | claim u h => right; left; exact ⟨u, h, (claim_pays_exactly h).1⟩
  | sweep h =>
    right; right; refine ⟨h, ?_⟩
    unfold sweep at h; split at h
    · injection h with h; subst h; rfl
    · cases h

/-- Every instruction keeps the two pots within the cap: bets check it; nothing else touches the pots. -/
theorem step_capped {m m' : Market} (s : Step m m') (ih : m.yesPot + m.noPot ≤ m.cap) :
    m'.yesPot + m'.noPot ≤ m'.cap := by
  cases s with
  | bet u side amt now r h =>
    have hc := (bet_requires h).2.2.2.2
    unfold bet at h; split at h
    · injection h with h; subst h
      show (m.betPost u side amt).yesPot + (m.betPost u side amt).noPot ≤ m.cap
      cases side <;> simp <;> omega
    · cases h
  | settle r h =>
    unfold settle at h; split at h
    · injection h with h; subst h; exact ih
    · cases h
  | claim u h =>
    unfold claim at h; split at h
    · injection h with h; subst h; exact ih
    · cases h
  | sweep h =>
    unfold sweep at h; split at h
    · injection h with h; subst h; exact ih
    · cases h

/-- **9. Capped:** the two pots together never pass the cap the market was opened with. -/
theorem pots_le_cap {m : Market} (h : Reachable m) : m.yesPot + m.noPot ≤ m.cap := by
  induction h with
  | create c k => simp [create]
  | step _ s ih => exact step_capped s ih

/-- The fee is 2% of the losing pot, and only after a YES or NO settlement. -/
theorem fee_is_two_percent {m : Market} :
    (m.outcome = some .yes → m.fee = m.noPot * 200 / 10000) ∧
    (m.outcome = some .no → m.fee = m.yesPot * 200 / 10000) ∧
    (m.outcome = none ∨ m.outcome = some .refund → m.fee = 0) := by
  refine ⟨fun h => ?_, fun h => ?_, fun h => ?_⟩
  · unfold fee; rw [h]; rfl
  · unfold fee; rw [h]; rfl
  · unfold fee; rcases h with h | h <;> rw [h]

end Market
end Decide
