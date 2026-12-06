/-!
# Sums over a list of users

`sumL f l` adds `f u` over the users `u` in `l`. The market keeps its bettors in a list without duplicates, and
every pot or payout total in the proofs is one of these sums. Core Lean only.
-/

namespace Decide

/-- `f u₁ + f u₂ + …` over the list. -/
def sumL (f : Nat → Nat) : List Nat → Nat
  | [] => 0
  | u :: l => f u + sumL f l

@[simp] theorem sumL_nil (f : Nat → Nat) : sumL f [] = 0 := rfl
@[simp] theorem sumL_cons (f : Nat → Nat) (u : Nat) (l : List Nat) :
    sumL f (u :: l) = f u + sumL f l := rfl

/-- Functions that agree on the list have the same sum. -/
theorem sumL_congr {f g : Nat → Nat} : ∀ {l : List Nat}, (∀ u ∈ l, f u = g u) → sumL f l = sumL g l
  | [], _ => rfl
  | u :: l, h => by
    simp only [sumL_cons]
    rw [h u (List.mem_cons_self ..), sumL_congr (fun v hv => h v (List.mem_cons_of_mem _ hv))]

theorem sumL_add (f g : Nat → Nat) : ∀ l : List Nat, sumL (fun u => f u + g u) l = sumL f l + sumL g l
  | [] => rfl
  | u :: l => by simp only [sumL_cons, sumL_add f g l]; omega

theorem sumL_mul (f : Nat → Nat) (k : Nat) : ∀ l : List Nat, sumL (fun u => f u * k) l = sumL f l * k
  | [] => by simp
  | u :: l => by simp only [sumL_cons, sumL_mul f k l, Nat.add_mul]

theorem sumL_le_sumL {f g : Nat → Nat} : ∀ {l : List Nat}, (∀ u ∈ l, f u ≤ g u) → sumL f l ≤ sumL g l
  | [], _ => Nat.le_refl _
  | u :: l, h => by
    simp only [sumL_cons]
    exact Nat.add_le_add (h u (List.mem_cons_self ..))
      (sumL_le_sumL (fun v hv => h v (List.mem_cons_of_mem _ hv)))

/-- One user's term is at most the whole sum. -/
theorem le_sumL (f : Nat → Nat) : ∀ {l : List Nat} {u : Nat}, u ∈ l → f u ≤ sumL f l
  | [], _, h => nomatch h
  | v :: l, u, h => by
    simp only [sumL_cons]
    rcases List.mem_cons.mp h with rfl | h
    · omega
    · have := le_sumL f h; omega

/-- A sum that is zero has every term zero. -/
theorem eq_zero_of_sumL_eq_zero (f : Nat → Nat) {l : List Nat} {u : Nat} (hu : u ∈ l)
    (h : sumL f l = 0) : f u = 0 := by
  have := le_sumL f hu; omega

/-- Rounding each term down loses at least as much as rounding the total down. -/
theorem add_div_le (a b d : Nat) : a / d + b / d ≤ (a + b) / d := by
  rcases Nat.eq_zero_or_pos d with rfl | hd
  · simp
  · rw [Nat.le_div_iff_mul_le hd, Nat.add_mul]
    exact Nat.add_le_add (Nat.div_mul_le_self a d) (Nat.div_mul_le_self b d)

theorem sumL_div_le (f : Nat → Nat) (d : Nat) : ∀ l : List Nat, sumL (fun u => f u / d) l ≤ sumL f l / d
  | [] => by simp
  | u :: l => by
    simp only [sumL_cons]
    exact Nat.le_trans (Nat.add_le_add_left (sumL_div_le f d l) _) (add_div_le _ _ _)

/-- Changing one user's term, for a user in a list without duplicates: the sum changes by the difference. -/
theorem sumL_update_mem {f g : Nat → Nat} {w : Nat} :
    ∀ {l : List Nat}, l.Nodup → w ∈ l → (∀ u, u ≠ w → g u = f u) → sumL g l + f w = sumL f l + g w
  | [], _, h, _ => nomatch h
  | v :: l, hnd, hw, hfg => by
    simp only [sumL_cons]
    have hv : v ∉ l := (List.nodup_cons.mp hnd).1
    have hl : l.Nodup := (List.nodup_cons.mp hnd).2
    rcases List.mem_cons.mp hw with rfl | hw
    · have : sumL g l = sumL f l :=
        sumL_congr (fun u hu => hfg u (fun h => hv (h ▸ hu)))
      omega
    · have hne : v ≠ w := fun h => hv (h ▸ hw)
      have := sumL_update_mem hl hw hfg
      rw [hfg v hne]; omega

/-- Changing one user who is not in the list leaves the sum alone. -/
theorem sumL_update_not_mem {f g : Nat → Nat} {w : Nat} {l : List Nat} (hw : w ∉ l)
    (hfg : ∀ u, u ≠ w → g u = f u) : sumL g l = sumL f l :=
  sumL_congr (fun u hu => hfg u (fun h => hw (h ▸ hu)))

/-- Splitting each term into two parts splits the sum. -/
theorem sumL_split (f p q : Nat → Nat) (h : ∀ u, f u = p u + q u) (l : List Nat) :
    sumL f l = sumL p l + sumL q l := by
  rw [← sumL_add]; exact sumL_congr (fun u _ => h u)

end Decide
