import Decide.Sum

/-!
# The market, as a pure Lean model

One parimutuel market: bettors put SOL (lamports) on YES or NO, the chain's reading settles it, winners split
the losing pot minus a 2% fee, and a one-sided or unclear market refunds everyone. Each instruction is a
function that returns the new market, or `none` when the transaction would fail.

What the chain says (`Reading`) comes from the market's own rule, in `Decide.Resolve`. Here it is an input.
-/

namespace Decide

inductive Side | yes | no
  deriving DecidableEq, Repr

inductive Outcome | yes | no | refund
  deriving DecidableEq, Repr

/-- What the market's rule reads from the chain right now: not settleable yet, YES, NO, or too close to call. -/
inductive Reading | wait | yes | no | unclear
  deriving DecidableEq, Repr

/-- One user's position in one market. -/
structure Pos where
  yes : Nat
  no : Nat
  claimed : Bool
  deriving DecidableEq, Repr

def Pos.empty : Pos := ⟨0, 0, false⟩

/-- The fee: 2% (200 basis points) of the losing pot, rounded down. -/
abbrev feeBps : Nat := 200
def feeOf (losing : Nat) : Nat := losing * feeBps / 10000

theorem feeOf_le (l : Nat) : feeOf l ≤ l := by
  unfold feeOf; exact Nat.le_trans (Nat.div_le_div_right (Nat.mul_le_mul_left l (by decide : 200 ≤ 10000)))
    (by rw [Nat.mul_div_cancel _ (by decide)]; exact Nat.le_refl l)

/-- The smallest bet: 0.01 SOL, so every payout is above the rent-exempt minimum of an empty wallet. -/
abbrev minBet : Nat := 10000000

structure Market where
  /-- Bets are accepted while the clock is before this. -/
  closesAt : Nat
  /-- The most the two pots may hold together, set when the market is opened. -/
  cap : Nat
  /-- `none` while the market is open. -/
  outcome : Option Outcome
  yesPot : Nat
  noPot : Nat
  /-- Lamports the market holds (above its rent). -/
  vault : Nat
  /-- Lamports paid out to users so far. -/
  paid : Nat
  feeSwept : Bool
  /-- Everyone who has bet, without duplicates. -/
  bettors : List Nat
  pos : Nat → Pos

namespace Market

/-- A new market. -/
def create (closesAt cap : Nat) : Market :=
  ⟨closesAt, cap, none, 0, 0, 0, 0, false, [], fun _ => Pos.empty⟩

/-- The fee of a settled market: 2% of the losing pot. Nothing on a refund. -/
def fee (m : Market) : Nat :=
  match m.outcome with
  | some .yes => feeOf m.noPot
  | some .no => feeOf m.yesPot
  | _ => 0

/-- What user `u` can claim: a winner gets their stake back plus their share of the losing pot after the fee;
a refund returns both stakes. -/
def payout (m : Market) (u : Nat) : Nat :=
  match m.outcome with
  | some .yes => (m.pos u).yes + (m.pos u).yes * (m.noPot - m.fee) / m.yesPot
  | some .no => (m.pos u).no + (m.pos u).no * (m.yesPot - m.fee) / m.noPot
  | some .refund => (m.pos u).yes + (m.pos u).no
  | none => 0

/-- `pos` with user `u`'s position replaced. -/
def setPos (m : Market) (u : Nat) (p : Pos) : Nat → Pos :=
  fun v => if v = u then p else m.pos v

def addStake (p : Pos) (side : Side) (amt : Nat) : Pos :=
  match side with
  | .yes => { p with yes := p.yes + amt }
  | .no => { p with no := p.no + amt }

/-- The market after a bet. -/
def betPost (m : Market) (u : Nat) (side : Side) (amt : Nat) : Market :=
  { m with
    yesPot := if side = .yes then m.yesPot + amt else m.yesPot
    noPot := if side = .no then m.noPot + amt else m.noPot
    vault := m.vault + amt
    bettors := if u ∈ m.bettors then m.bettors else u :: m.bettors
    pos := m.setPos u (addStake (m.pos u) side amt) }

/-- Bet `amt` lamports on `side`: only while open, before `closesAt`, while the chain can't settle it yet, at
least `minBet`, and only while both pots together stay within the market's cap. -/
def bet (m : Market) (u : Nat) (side : Side) (amt now : Nat) (r : Reading) : Option Market :=
  if m.outcome = none ∧ now < m.closesAt ∧ r = .wait ∧ minBet ≤ amt ∧ m.yesPot + m.noPot + amt ≤ m.cap then
    some (m.betPost u side amt)
  else none

/-- The outcome a reading gives: a one-sided market always refunds. -/
def outcomeOf (m : Market) (r : Reading) : Outcome :=
  if m.yesPot = 0 ∨ m.noPot = 0 then .refund
  else match r with
    | .yes => .yes
    | .no => .no
    | _ => .refund

def settlePost (m : Market) (r : Reading) : Market := { m with outcome := some (m.outcomeOf r) }

/-- Settle: anyone, once, as soon as the chain gives a reading. -/
def settle (m : Market) (r : Reading) : Option Market :=
  if m.outcome = none ∧ r ≠ .wait then some (m.settlePost r) else none

def claimPost (m : Market) (u : Nat) : Market :=
  { m with
    vault := m.vault - m.payout u
    paid := m.paid + m.payout u
    pos := m.setPos u { m.pos u with claimed := true } }

/-- Claim: once per user, any time after settling. -/
def claim (m : Market) (u : Nat) : Option Market :=
  if m.outcome ≠ none ∧ (m.pos u).claimed = false ∧ 0 < m.payout u ∧ m.payout u ≤ m.vault then
    some (m.claimPost u)
  else none

def sweepPost (m : Market) : Market := { m with vault := m.vault - m.fee, feeSwept := true }

/-- Send the fee to the treasury, once, after a YES or NO settlement. -/
def sweep (m : Market) : Option Market :=
  if (m.outcome = some .yes ∨ m.outcome = some .no) ∧ m.feeSwept = false ∧ m.fee ≤ m.vault then
    some m.sweepPost
  else none

/-- One instruction, from `m` to `m'`. -/
inductive Step : Market → Market → Prop
  | bet {m m'} (u side amt now r) : m.bet u side amt now r = some m' → Step m m'
  | settle {m m'} (r) : m.settle r = some m' → Step m m'
  | claim {m m'} (u) : m.claim u = some m' → Step m m'
  | sweep {m m'} : m.sweep = some m' → Step m m'

end Market
end Decide
