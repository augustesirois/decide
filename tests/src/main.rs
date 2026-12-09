// Decide in LiteSVM (Agave's runtime): cargo run --release --manifest-path tests/Cargo.toml -- build/decide.so
//
// Every market type against real mainnet accounts (fixtures/, read on 2026-12-06), then a differential test:
// random markets whose every claim must pay exactly what the model's formula says.

use {
    litesvm::LiteSVM,
    solana_account::Account,
    solana_address::Address,
    solana_clock::Clock,
    solana_instruction::{account_meta::AccountMeta, Instruction},
    solana_keypair::Keypair,
    solana_message::Message,
    solana_signer::Signer,
    solana_transaction::Transaction,
    std::str::FromStr,
};

const SOL: u64 = 1_000_000_000;
const MARKET_LEN: usize = 176;
const MIN_BET: u64 = 10_000_000;
const CAP: u64 = 1_000 * SOL;
const POSITION_LEN: usize = 96;

// ---------- fixtures ----------

fn b64(s: &str) -> Vec<u8> {
    let val = |c: u8| match c {
        b'A'..=b'Z' => c - b'A',
        b'a'..=b'z' => c - b'a' + 26,
        b'0'..=b'9' => c - b'0' + 52,
        b'+' => 62,
        _ => 63,
    };
    let mut out = vec![];
    let bytes: Vec<u8> = s.bytes().filter(|&c| c != b'=').collect();
    for chunk in bytes.chunks(4) {
        let mut n = 0u32;
        for (i, &c) in chunk.iter().enumerate() {
            n |= (val(c) as u32) << (18 - 6 * i);
        }
        for i in 0..chunk.len() - 1 {
            out.push((n >> (16 - 8 * i)) as u8);
        }
    }
    out
}

fn field<'a>(json: &'a str, key: &str) -> &'a str {
    let k = format!("\"{key}\": \"");
    let i = json.find(&k).unwrap() + k.len();
    &json[i..i + json[i..].find('"').unwrap()]
}

struct Fixture {
    address: Address,
    account: Account,
}

fn fixture(dir: &str, name: &str) -> Fixture {
    let json = std::fs::read_to_string(format!("{dir}/{name}.json")).unwrap();
    Fixture {
        address: Address::from_str(field(&json, "address")).unwrap(),
        account: Account {
            lamports: 10_000_000,
            data: b64(field(&json, "data_base64")),
            owner: Address::from_str(field(&json, "owner")).unwrap(),
            executable: false,
            rent_epoch: 0,
        },
    }
}

fn key_from_words(w: [u64; 4]) -> Address {
    let mut b = [0u8; 32];
    for i in 0..4 {
        b[8 * i..8 * i + 8].copy_from_slice(&w[i].to_le_bytes());
    }
    Address::from(b)
}

/// GPNMQfA6yTsoH5CeS8NijgqqkQYJG5pCk8Re3Eiv91bp
fn treasury() -> Address {
    key_from_words([0x800fee0d6d399ae4, 0x3390d624bedc4175, 0x5de16814428a369a, 0x5303a24f1d37c140])
}

// ---------- the model's payout, in u128 ----------

fn fee_of(losing: u64) -> u64 {
    (losing as u128 * 200 / 10000) as u64
}

/// status 1 YES, 2 NO, 3 refund.
fn model_payout(status: u8, yes_pot: u64, no_pot: u64, y: u64, n: u64) -> u64 {
    match status {
        1 => y + (y as u128 * (no_pot - fee_of(no_pot)) as u128 / yes_pot as u128) as u64,
        2 => n + (n as u128 * (yes_pot - fee_of(yes_pot)) as u128 / no_pot as u128) as u64,
        3 => y + n,
        _ => 0,
    }
}

// ---------- the environment ----------

struct Env {
    svm: LiteSVM,
    program: Address,
    payer: Keypair,
    cu: Vec<(String, u64)>,
}

impl Env {
    fn set_time(&mut self, t: i64) {
        let mut c: Clock = self.svm.get_sysvar();
        c.unix_timestamp = t;
        self.svm.set_sysvar(&c);
    }

    fn put(&mut self, address: Address, account: Account) {
        self.svm.set_account(address, account).unwrap();
    }

    fn lamports(&self, a: &Address) -> u64 {
        self.svm.get_account(a).map(|x| x.lamports).unwrap_or(0)
    }

    fn data(&self, a: &Address) -> Vec<u8> {
        self.svm.get_account(a).unwrap().data
    }

    /// A fresh program-owned account, as the client would create it.
    fn fresh(&mut self, len: usize) -> Address {
        let a = Address::new_unique();
        let lamports = self.svm.minimum_balance_for_rent_exemption(len);
        self.put(a, Account { lamports, data: vec![0; len], owner: self.program, executable: false, rent_epoch: 0 });
        a
    }

    fn wallet(&mut self, sol: u64) -> Keypair {
        let k = Keypair::new();
        self.svm.airdrop(&k.pubkey(), sol).unwrap();
        k
    }

    fn send(&mut self, label: &str, data: Vec<u8>, accounts: Vec<AccountMeta>, signers: &[&Keypair]) -> Result<u64, String> {
        let ix = Instruction { program_id: self.program, data, accounts };
        let mut all: Vec<&Keypair> = vec![&self.payer];
        all.extend_from_slice(signers);
        // Signature checks are off (the treasury's key isn't here): every signer flag still comes from the message.
        let mut tx = Transaction::new_unsigned(Message::new(&[ix], Some(&self.payer.pubkey())));
        tx.partial_sign(&all, self.svm.latest_blockhash());
        let res = self.svm.send_transaction(tx);
        self.svm.expire_blockhash();
        match res {
            Ok(meta) => {
                if !self.cu.iter().any(|(l, _)| l == label) {
                    self.cu.push((label.to_string(), meta.compute_units_consumed));
                }
                Ok(meta.compute_units_consumed)
            }
            Err(e) => Err(format!("{:?}", e.err)),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn create(&mut self, kind: u8, bump: u8, closes: u64, deadline: u64, threshold: u64, key: Address, extra: &[Address])
        -> (Address, Result<u64, String>) {
        let m = self.fresh(MARKET_LEN);
        let r = self.create_at(m, kind, bump, closes, deadline, threshold, key, extra);
        (m, r)
    }

    #[allow(clippy::too_many_arguments)]
    fn create_at(&mut self, m: Address, kind: u8, bump: u8, closes: u64, deadline: u64, threshold: u64, key: Address,
        extra: &[Address]) -> Result<u64, String> {
        self.create_by(treasury(), m, kind, bump, closes, deadline, threshold, key, extra, CAP)
    }

    /// `create`, signed by `creator` (only the treasury may open markets).
    #[allow(clippy::too_many_arguments)]
    fn create_by(&mut self, creator: Address, m: Address, kind: u8, bump: u8, closes: u64, deadline: u64, threshold: u64,
        key: Address, extra: &[Address], cap: u64) -> Result<u64, String> {
        let mut data = vec![0u8, kind, bump, 0, 0, 0, 0, 0];
        for w in [closes, deadline, threshold] {
            data.extend_from_slice(&w.to_le_bytes());
        }
        data.extend_from_slice(key.as_ref());
        data.extend_from_slice(&cap.to_le_bytes());
        let mut accounts = vec![AccountMeta::new(m, false), AccountMeta::new_readonly(creator, true)];
        accounts.extend(extra.iter().map(|a| AccountMeta::new_readonly(*a, false)));
        self.send("create", data, accounts, &[])
    }

    /// A bet from `bettor` into position `pos` (a fresh one if None). Returns the position.
    fn bet(&mut self, m: Address, pos: Option<Address>, bettor: &Keypair, side: u8, amt: u64, subject: Option<Address>)
        -> (Address, Result<u64, String>) {
        let pos = pos.unwrap_or_else(|| self.fresh(POSITION_LEN));
        let mut data = vec![1u8, side, 0, 0, 0, 0, 0, 0];
        data.extend_from_slice(&amt.to_le_bytes());
        let mut accounts = vec![
            AccountMeta::new(m, false),
            AccountMeta::new(pos, false),
            AccountMeta::new(bettor.pubkey(), true),
            AccountMeta::new_readonly(Address::default(), false),
        ];
        if let Some(s) = subject {
            accounts.push(AccountMeta::new_readonly(s, false));
        }
        let r = self.send("bet", data, accounts, &[bettor]);
        (pos, r)
    }

    fn settle(&mut self, m: Address, subject: Address) -> Result<u64, String> {
        self.send("settle", vec![2], vec![AccountMeta::new(m, false), AccountMeta::new_readonly(subject, false)], &[])
    }

    fn claim(&mut self, m: Address, pos: Address, owner: Address) -> Result<u64, String> {
        self.send("claim", vec![3], vec![AccountMeta::new(m, false), AccountMeta::new(pos, false), AccountMeta::new(owner, false)], &[])
    }

    fn sweep(&mut self, m: Address, to: Address) -> Result<u64, String> {
        self.send("sweep", vec![4], vec![AccountMeta::new(m, false), AccountMeta::new(to, false)], &[])
    }

    fn status(&self, m: &Address) -> u8 {
        self.data(m)[9]
    }

    /// Claims for `owner` and returns what they received.
    fn claim_gain(&mut self, m: Address, pos: Address, owner: Address) -> Option<u64> {
        let before = self.lamports(&owner);
        self.claim(m, pos, owner).ok()?;
        Some(self.lamports(&owner) - before)
    }
}

fn u64_at(d: &[u8], o: usize) -> u64 {
    u64::from_le_bytes(d[o..o + 8].try_into().unwrap())
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

#[allow(unused_must_use)]
fn main() {
    let so = std::env::args().nth(1).expect("usage: decide-tests <decide.so> [fixtures dir]");
    let fx = std::env::args().nth(2).unwrap_or_else(|| "fixtures".to_string());
    let mut svm = LiteSVM::new().with_sigverify(false);
    let program = Address::new_unique();
    svm.add_program_from_file(program, &so).unwrap();
    let payer = Keypair::new();
    svm.airdrop(&payer.pubkey(), 1_000 * SOL).unwrap();
    let mut env = Env { svm, program, payer, cu: vec![] };
    let tr = treasury();
    env.put(tr, Account { lamports: SOL, data: vec![], owner: Address::default(), executable: false, rent_epoch: 0 });

    let mut pass = true;
    let mut check = |name: &str, c: bool| {
        println!("{} {name}", if c { "ok  " } else { "FAIL" });
        pass &= c;
    };

    let now = 1_000i64;
    env.set_time(now);

    // ---------- 1. Supply burn, on $LEAN's real mint (Token-2022, no mint authority) ----------
    let mint = fixture(&fx, "lean_mint");
    env.put(mint.address, mint.account.clone());
    let supply = u64_at(&mint.account.data, 36);
    let n = supply - 1_000_000;
    let (m, r) = env.create(1, 0, 2_000, 3_000, n, Address::default(), &[mint.address]);
    check("burn: create on $LEAN's mint (metadata extensions are fine)", r.is_ok());
    let stranger = env.wallet(SOL).pubkey();
    let m_x = env.fresh(MARKET_LEN);
    check("create: refused from any wallet but the treasury",
        env.create_by(stranger, m_x, 1, 0, 2_000, 3_000, n, Address::default(), &[mint.address], CAP).is_err());
    check("burn: a market can't be created twice", env.create_at(m, 1, 0, 2_000, 3_000, n, Address::default(), &[mint.address]).is_err());
    let mut with_auth = mint.account.clone();
    with_auth.data[0] = 1;
    let auth_mint = Address::new_unique();
    env.put(auth_mint, with_auth);
    check("burn: refused on a mint that can still mint",
        env.create(1, 0, 2_000, 3_000, n, Address::default(), &[auth_mint]).1.is_err());
    for (ty, name) in [(12u16, "a permanent delegate"), (4, "confidential transfers"), (24, "confidential mint/burn")] {
        let mut bad = mint.account.clone();
        bad.data[166..168].copy_from_slice(&ty.to_le_bytes());
        let a = Address::new_unique();
        env.put(a, bad);
        check(&format!("burn: refused on a mint with {name}"), env.create(1, 0, 2_000, 3_000, n, Address::default(), &[a]).1.is_err());
    }
    check("burn: refused when bets would close in the past", env.create(1, 0, 900, 3_000, n, Address::default(), &[mint.address]).1.is_err());
    check("burn: refused when bets close less than 5 minutes before the deadline",
        env.create(1, 0, 2_000, 2_299, n, Address::default(), &[mint.address]).1.is_err());
    check("burn: bets closing exactly 5 minutes before is fine",
        env.create(1, 0, 2_000, 2_300, n, Address::default(), &[mint.address]).1.is_ok());
    check("burn: refused with a deadline more than 366 days out",
        env.create(1, 0, 2_000, 1_000 + 31_622_401, n, Address::default(), &[mint.address]).1.is_err());
    check("burn: a deadline exactly 366 days out is fine",
        env.create(1, 0, 2_000, 1_000 + 31_622_400, n, Address::default(), &[mint.address]).1.is_ok());
    let m_c = env.fresh(MARKET_LEN);
    check("create: refused with a cap below the minimum bet",
        env.create_by(tr, m_c, 1, 0, 2_000, 3_000, n, Address::default(), &[mint.address], MIN_BET - 1).is_err());

    let alice = env.wallet(10 * SOL);
    let bob = env.wallet(10 * SOL);
    let carol = env.wallet(10 * SOL);
    check("bet: below 0.01 SOL is refused", env.bet(m, None, &alice, 1, MIN_BET - 1, Some(mint.address)).1.is_err());
    let (pa, r1) = env.bet(m, None, &alice, 1, 3 * SOL, Some(mint.address));
    let (pb, r2) = env.bet(m, None, &bob, 1, SOL, Some(mint.address));
    let (pc, r3) = env.bet(m, None, &carol, 2, 2 * SOL, Some(mint.address));
    check("burn: three bets (3 + 1 SOL YES, 2 SOL NO)", r1.is_ok() && r2.is_ok() && r3.is_ok());
    check("burn: bettors paid in", env.lamports(&alice.pubkey()) < 7 * SOL + 1 && env.lamports(&carol.pubkey()) < 8 * SOL + 1);
    check("burn: a bet into someone else's position is refused", env.bet(m, Some(pa), &bob, 1, SOL, Some(mint.address)).1.is_err());
    check("burn: a bet with the wrong mint is refused", env.bet(m, None, &bob, 1, SOL, Some(auth_mint)).1.is_err());
    check("burn: nothing to settle yet", env.settle(m, mint.address).is_err());
    check("burn: no claim before settling", env.claim(m, pa, alice.pubkey()).is_err());
    // the burn happens, before the deadline
    let mut burned = mint.account.clone();
    burned.data[36..44].copy_from_slice(&(n - 1).to_le_bytes());
    env.put(mint.address, burned.clone());
    check("burn: once burned, bets are refused", env.bet(m, None, &bob, 2, SOL, Some(mint.address)).1.is_err());
    check("burn: settles YES as soon as the supply is below N", env.settle(m, mint.address).is_ok() && env.status(&m) == 1);
    check("burn: can't settle twice", env.settle(m, mint.address).is_err());
    let base = u64_at(&env.data(&m), 128);
    check("burn: a claim to the wrong wallet is refused", env.claim(m, pa, bob.pubkey()).is_err());
    let ga = env.claim_gain(m, pa, alice.pubkey());
    let gb = env.claim_gain(m, pb, bob.pubkey());
    check("burn: 3 SOL on YES gets 4.47 SOL", ga == Some(4_470_000_000));
    check("burn: 1 SOL on YES gets 1.49 SOL", gb == Some(1_490_000_000));
    check("burn: a second claim fails", env.claim(m, pa, alice.pubkey()).is_err());
    check("burn: the loser has nothing to claim", env.claim(m, pc, carol.pubkey()).is_err());
    check("burn: the fee can only go to the treasury", env.sweep(m, carol.pubkey()).is_err());
    let t0 = env.lamports(&tr);
    check("burn: the fee (2% of 2 SOL) goes to the treasury", env.sweep(m, tr).is_ok() && env.lamports(&tr) - t0 == 40_000_000);
    check("burn: the fee only once", env.sweep(m, tr).is_err());
    check("burn: the market is back to its rent exactly", env.lamports(&m) == base);
    // a burn after the deadline can't make YES
    let burn_market = |env: &mut Env| -> Address {
        env.put(mint.address, mint.account.clone());
        env.set_time(now);
        let (m, r) = env.create(1, 0, 2_000, 3_000, n, Address::default(), &[mint.address]);
        assert!(r.is_ok(), "burn create {r:?}");
        let a = env.wallet(3 * SOL);
        let b = env.wallet(3 * SOL);
        assert!(env.bet(m, None, &a, 1, SOL, Some(mint.address)).1.is_ok());
        assert!(env.bet(m, None, &b, 2, SOL, Some(mint.address)).1.is_ok());
        m
    };
    let m = burn_market(&mut env);
    env.set_time(3_000);
    env.put(mint.address, burned.clone());
    check("burn: burned at the deadline itself still counts: YES", env.settle(m, mint.address).is_ok() && env.status(&m) == 1);
    let m = burn_market(&mut env);
    env.set_time(3_000);
    check("burn: at the deadline, unburned: not settleable yet", env.settle(m, mint.address).is_err());
    env.set_time(3_001);
    env.put(mint.address, burned.clone());
    check("burn: burned after the deadline: no YES, the market refunds", env.settle(m, mint.address).is_ok() && env.status(&m) == 3);
    let m = burn_market(&mut env);
    env.set_time(3_001);
    check("burn: deadline passed without the burn: NO", env.settle(m, mint.address).is_ok() && env.status(&m) == 2);
    // a mint that disappears: stuck until a day has passed, then refunds
    let m = burn_market(&mut env);
    env.put(mint.address, Account { lamports: 1, data: vec![], owner: Address::default(), executable: false, rent_epoch: 0 });
    env.set_time(3_000 + 86_399);
    check("timeout: a closed mint can't be read", env.settle(m, mint.address).is_err());
    env.set_time(3_000 + 86_400);
    check("timeout: a day after the deadline, any market refunds", env.settle(m, mint.address).is_ok() && env.status(&m) == 3);
    env.put(mint.address, mint.account.clone());

    // ---------- 2. SOL price: Raydium's 10-minute average, on its real SOL/USDC snapshot account ----------
    let ray = fixture(&fx, "raydium_sol_usdc_observations");
    let obs = ray.address;
    env.put(obs, ray.account.clone());
    let d = ray.account.data.clone();
    let idx = u16::from_le_bytes([d[17], d[18]]) as usize;
    let ts = |i: usize| u32::from_le_bytes(d[51 + i * 44..55 + i * 44].try_into().unwrap()) as u64;
    let cum = |i: usize| i64::from_le_bytes(d[55 + i * 44..63 + i * 44].try_into().unwrap());
    let nx = |i: usize| (i + 1) % 100;
    // the deadline: one second before the newest snapshot, so the window ends at snapshot idx − 1
    let t = ts(idx) - 1;
    // the one snapshot at or before x whose successor (in time) is after x, never the newest
    let last_at = |x: u64| (0..100).find(|&i| i != idx && ts(i) <= x && x < ts(nx(i))).unwrap();
    let (s0, e0) = (last_at(t - 600), last_at(t));
    let (dt, dd) = (ts(e0) - ts(s0), cum(e0) as i128 - cum(s0) as i128);
    let avg = dd as f64 / dt as f64;
    println!("     (Raydium: average tick {avg:.2} over {dt} s = ${:.4} per SOL; snapshots {s0} → {e0})",
        1.0001f64.powf(avg) * 1e3);
    let price_market = |env: &mut Env, k: i64| -> Address {
        env.set_time(t as i64 - 3_600);
        let (m, r) = env.create(2, 0, t - 600, t, k as u64, Address::default(), &[]);
        assert!(r.is_ok(), "price create {r:?}");
        let a = env.wallet(3 * SOL);
        let b = env.wallet(3 * SOL);
        assert!(env.bet(m, None, &a, 1, SOL, None).1.is_ok());
        assert!(env.bet(m, None, &b, 2, SOL, None).1.is_ok());
        env.set_time(t as i64 + 30);
        m
    };
    let settle_at = |env: &mut Env, m: Address, sub: Address, s: u8, e: u8| -> Result<u64, String> {
        env.send("settle", vec![2, s, e], vec![AccountMeta::new(m, false), AccountMeta::new_readonly(sub, false)], &[])
    };
    let (s8, e8) = (s0 as u8, e0 as u8);
    let k_lo = avg.floor() as i64;
    let m = price_market(&mut env, k_lo - 5);
    check("price: average above the threshold: YES", settle_at(&mut env, m, obs, s8, e8).is_ok() && env.status(&m) == 1);
    let m = price_market(&mut env, k_lo + 5);
    check("price: average below the threshold: NO", settle_at(&mut env, m, obs, s8, e8).is_ok() && env.status(&m) == 2);
    // the exact sign, next to the true average, against 128-bit math here
    let mut agree = true;
    for k in [k_lo - 1, k_lo, k_lo + 1, k_lo + 2] {
        let m = price_market(&mut env, k);
        let want = if dd > k as i128 * dt as i128 { 1 } else if dd < k as i128 * dt as i128 { 2 } else { 3 };
        agree &= settle_at(&mut env, m, obs, s8, e8).is_ok() && env.status(&m) == want;
    }
    check("price: thresholds one tick around the average settle exactly as 128-bit math says", agree);
    // a tie: make the window sum exactly k × dt; the market refunds
    let mut tie = ray.account.clone();
    let tied = cum(s0) + k_lo * dt as i64;
    tie.data[55 + e0 * 44..63 + e0 * 44].copy_from_slice(&tied.to_le_bytes());
    env.put(obs, tie);
    let m = price_market(&mut env, k_lo);
    check("price: an average exactly at the threshold: refund", settle_at(&mut env, m, obs, s8, e8).is_ok() && env.status(&m) == 3);
    env.put(obs, ray.account.clone());
    let m = price_market(&mut env, k_lo - 5);
    let p = (e0 + 99) % 100;
    check("price: an earlier end snapshot is refused", settle_at(&mut env, m, obs, s8, p as u8).is_err());
    check("price: a later start snapshot is refused", settle_at(&mut env, m, obs, nx(s0) as u8, e8).is_err());
    check("price: the newest snapshot can't bound the window", settle_at(&mut env, m, obs, s8, idx as u8).is_err());
    check("price: a snapshot number past 99 is refused", settle_at(&mut env, m, obs, 100, e8).is_err());
    check("price: settling without naming snapshots is refused", env.settle(m, obs).is_err());
    let copy = Address::new_unique();
    env.put(copy, ray.account.clone());
    check("price: a copy of the account at another address is refused", settle_at(&mut env, m, copy, s8, e8).is_err());
    let mut other = ray.account.clone();
    other.owner = Address::new_unique();
    env.put(obs, other);
    check("price: the account not owned by Raydium is refused", settle_at(&mut env, m, obs, s8, e8).is_err());
    let mut other = ray.account.clone();
    other.data[19] ^= 1;
    env.put(obs, other);
    check("price: snapshots of another pool are refused", settle_at(&mut env, m, obs, s8, e8).is_err());
    env.put(obs, ray.account.clone());
    check("price: the right snapshots settle it", settle_at(&mut env, m, obs, s8, e8).is_ok() && env.status(&m) == 1);
    // a deadline whose window has rolled out of the ring: no snapshots qualify; after a day it refunds
    let old = ts(nx(idx)) + 300;
    env.set_time(old as i64 - 3_600);
    let (m, r) = env.create(2, 0, old - 600, old, (k_lo - 5) as u64, Address::default(), &[]);
    assert!(r.is_ok(), "{r:?}");
    env.set_time(t as i64 + 30);
    let any = (0..100u8).all(|a| (0..100u8).step_by(7).all(|b| settle_at(&mut env, m, obs, a, b).is_err()));
    check("price: a window older than the ring can't be settled", any);
    env.set_time(old as i64 + 86_400);
    check("price: a day after the deadline, it refunds", settle_at(&mut env, m, obs, 0, 1).is_ok() && env.status(&m) == 3);
    env.set_time(1_500);
    let far = 10_000_000u64;
    check("price: refused when bets close less than 10 minutes before the deadline",
        env.create(2, 0, far - 599, far, 1, Address::default(), &[]).1.is_err());
    check("price: a threshold beyond Raydium's ticks is refused",
        env.create(2, 0, far - 600, far, 500_000, Address::default(), &[]).1.is_err());
    let (m2, r) = env.create(2, 0, 2_000, far, (-28_000i64) as u64, Address::default(), &[]);
    check("price: a negative tick threshold is accepted", r.is_ok());
    env.set_time(2_000);
    let late = env.wallet(2 * SOL);
    check("price: no bets once betting closes", env.bet(m2, None, &late, 1, SOL, None).1.is_err());

    // ---------- 3. Wallet holds, on a real Token-2022 associated token account ----------
    let ata = fixture(&fx, "lean_token_account");
    let wallet = Address::from_str("FPgQsNzM9kyPYP9bVM5513mDJNbqKGLkAtirSGC9h37F").unwrap();
    let set_bal = |env: &mut Env, bal: u64| {
        let mut a = ata.account.clone();
        a.data[64..72].copy_from_slice(&bal.to_le_bytes());
        env.put(ata.address, a);
    };
    let holds_market = |env: &mut Env| -> Address {
        env.set_time(now);
        set_bal(env, 5_000);
        let (m, r) = env.create(3, 255, 2_000, 3_000, 1_000, wallet, &[ata.address, mint.address]);
        assert!(r.is_ok(), "holds create {r:?}");
        let a = env.wallet(3 * SOL);
        let b = env.wallet(3 * SOL);
        assert!(env.bet(m, None, &a, 1, SOL, Some(ata.address)).1.is_ok());
        assert!(env.bet(m, None, &b, 2, SOL, Some(ata.address)).1.is_ok());
        m
    };
    env.set_time(now);
    set_bal(&mut env, 5_000);
    let (m, r) = env.create(3, 255, 2_000, 3_000, 1_000, wallet, &[ata.address, mint.address]);
    check("holds: create on the wallet's associated token account", r.is_ok());
    check("holds: refused with the wrong bump", env.create(3, 255 - 1, 2_000, 3_000, 1_000, wallet, &[ata.address, mint.address]).1.is_err());
    check("holds: refused for another wallet", env.create(3, 255, 2_000, 3_000, 1_000, alice.pubkey(), &[ata.address, mint.address]).1.is_err());
    let a = env.wallet(3 * SOL);
    let b = env.wallet(3 * SOL);
    let (_pa, r1) = env.bet(m, None, &a, 1, SOL, Some(ata.address));
    let (pb, r2) = env.bet(m, None, &b, 2, 2 * SOL, Some(ata.address));
    check("holds: bets while the wallet holds", r1.is_ok() && r2.is_ok());
    set_bal(&mut env, 999);
    check("holds: a drop before the deadline settles nothing (it can come back)", env.settle(m, ata.address).is_err());
    env.set_time(3_000);
    check("holds: below the threshold at the deadline: NO", env.settle(m, ata.address).is_ok() && env.status(&m) == 2);
    check("holds: NO wins 2 + 0.98 SOL", env.claim_gain(m, pb, b.pubkey()) == Some(2 * SOL + 980_000_000));
    let m = holds_market(&mut env);
    env.set_time(3_060);
    check("holds: still holding 60 s after the deadline: YES", env.settle(m, ata.address).is_ok() && env.status(&m) == 1);
    let m = holds_market(&mut env);
    env.set_time(3_061);
    check("holds: later than 60 s after the deadline: refund", env.settle(m, ata.address).is_ok() && env.status(&m) == 3);
    let m = holds_market(&mut env);
    let mut moved = ata.account.clone();
    moved.data[32..64].copy_from_slice(alice.pubkey().as_ref());
    env.put(ata.address, moved);
    env.set_time(3_000);
    check("holds: a token account handed to another owner holds nothing: NO", env.settle(m, ata.address).is_ok() && env.status(&m) == 2);
    let m = holds_market(&mut env);
    env.put(ata.address, Account { lamports: 1, data: vec![], owner: Address::default(), executable: false, rent_epoch: 0 });
    env.set_time(3_000);
    check("holds: a closed token account counts as zero: NO", env.settle(m, ata.address).is_ok() && env.status(&m) == 2);
    set_bal(&mut env, 5_000);
    env.set_time(now);

    // ---------- 4. pump.fun graduation, on a real bonding curve ----------
    let a = env.wallet(20 * SOL);
    let b = env.wallet(20 * SOL);
    let curve = fixture(&fx, "pump_curve_live");
    env.put(curve.address, curve.account.clone());
    let pump_mint = Address::from_str("7JRooSkF4YGPJUYndV8CyoxzZdMaEgnoL6tDkVsDpump").unwrap();
    let mut done = curve.account.clone();
    done.data[48] = 1;
    let (m, r) = env.create(4, 255, 2_000, 3_000, 0, pump_mint, &[curve.address]);
    check("pump: create on a live bonding curve", r.is_ok());
    check("pump: refused when the curve isn't this mint's", env.create(4, 255, 2_000, 3_000, 0, mint.address, &[curve.address]).1.is_err());
    let (pa, r1) = env.bet(m, None, &a, 1, SOL, Some(curve.address));
    let (_pb, r2) = env.bet(m, None, &b, 2, SOL, Some(curve.address));
    if r1.is_err() || r2.is_err() { println!("     {r1:?} {r2:?}"); }
    check("pump: bets while on the curve", r1.is_ok() && r2.is_ok());
    env.put(curve.address, done.clone());
    check("pump: completes: bets refused", env.bet(m, None, &b, 2, SOL, Some(curve.address)).1.is_err());
    check("pump: completes before the deadline: settles YES", env.settle(m, curve.address).is_ok() && env.status(&m) == 1);
    check("pump: YES wins 1 + 0.98 SOL", env.claim_gain(m, pa, a.pubkey()) == Some(SOL + 980_000_000));
    env.put(curve.address, curve.account.clone());
    let (m, _) = env.create(4, 255, 2_000, 3_000, 0, pump_mint, &[curve.address]);
    env.bet(m, None, &a, 1, SOL, Some(curve.address));
    env.bet(m, None, &b, 2, SOL, Some(curve.address));
    check("pump: before the deadline, not settleable", env.settle(m, curve.address).is_err());
    env.set_time(3_000);
    check("pump: at the deadline itself, not settleable yet", env.settle(m, curve.address).is_err());
    env.set_time(3_001);
    check("pump: deadline passed without graduating: NO", env.settle(m, curve.address).is_ok() && env.status(&m) == 2);
    env.set_time(now);
    let (m, _) = env.create(4, 255, 2_000, 3_000, 0, pump_mint, &[curve.address]);
    env.bet(m, None, &a, 1, SOL, Some(curve.address));
    env.bet(m, None, &b, 2, SOL, Some(curve.address));
    env.set_time(3_001);
    env.put(curve.address, done.clone());
    check("pump: graduated after the deadline: no YES, the market refunds", env.settle(m, curve.address).is_ok() && env.status(&m) == 3);
    env.put(curve.address, curve.account.clone());
    env.set_time(now);

    // ---------- 5. Meteora DBC graduation, exact by the curve's finish time ----------
    let live = fixture(&fx, "dbc_pool_live");
    env.put(live.address, live.account.clone());
    let (m, r) = env.create(5, 0, 2_000, 3_000, 0, Address::default(), &[live.address]);
    check("dbc: create on a live pool", r.is_ok());
    env.bet(m, None, &a, 1, SOL, Some(live.address));
    env.bet(m, None, &b, 2, SOL, Some(live.address));
    let mut fin = live.account.clone();
    fin.data[308] = 1;
    fin.data[344..352].copy_from_slice(&1_500u64.to_le_bytes());
    env.put(live.address, fin);
    check("dbc: the curve finished before the deadline: YES", env.settle(m, live.address).is_ok() && env.status(&m) == 1);
    let migrated = fixture(&fx, "dbc_pool_migrated");
    env.put(migrated.address, migrated.account.clone());
    let finished = u64_at(&migrated.account.data, 344);
    env.set_time(finished as i64 - 1_000);
    let (m, r) = env.create(5, 0, finished - 400, finished - 1, 0, Address::default(), &[migrated.address]);
    check("dbc: create on $LEAN's own launch pool", r.is_ok());
    env.bet(m, None, &a, 1, SOL, Some(migrated.address));
    env.bet(m, None, &b, 2, SOL, Some(migrated.address));
    env.set_time(finished as i64 + 10);
    check("dbc: $LEAN finished its curve 1 s after this deadline: NO, exactly",
        env.settle(m, migrated.address).is_ok() && env.status(&m) == 2);
    let mut fake = live.account.clone();
    fake.owner = Address::new_unique();
    let fa = Address::new_unique();
    env.put(fa, fake);
    env.set_time(now);
    check("dbc: a pool not owned by Meteora DBC is refused", env.create(5, 0, 2_000, 3_000, 0, Address::default(), &[fa]).1.is_err());

    // ---------- 6. One-sided market: refund; the cap ----------
    env.put(curve.address, curve.account.clone());
    let (m, _) = env.create(4, 255, 2_000, 3_000, 0, pump_mint, &[curve.address]);
    let (p1, _) = env.bet(m, None, &a, 1, SOL, Some(curve.address));
    let (p1, _) = env.bet(m, Some(p1), &a, 1, SOL / 2, Some(curve.address));
    env.set_time(3_001);
    check("refund: nobody on NO: the market refunds", env.settle(m, curve.address).is_ok() && env.status(&m) == 3);
    check("refund: both bets back exactly", env.claim_gain(m, p1, a.pubkey()) == Some(SOL + SOL / 2));
    check("refund: no fee on a refund", env.sweep(m, tr).is_err());
    env.set_time(now);
    let mc = env.fresh(MARKET_LEN);
    check("cap: a market capped at 2 SOL", env.create_by(tr, mc, 4, 255, 2_000, 3_000, 0, pump_mint, &[curve.address], 2 * SOL).is_ok());
    check("cap: 1.5 SOL fits", env.bet(mc, None, &a, 1, SOL + SOL / 2, Some(curve.address)).1.is_ok());
    check("cap: 0.6 SOL more would pass it", env.bet(mc, None, &b, 2, SOL / 2 + SOL / 10, Some(curve.address)).1.is_err());
    check("cap: 0.5 SOL more fills it exactly", env.bet(mc, None, &b, 2, SOL / 2, Some(curve.address)).1.is_ok());

    // ---------- 7. Differential: random markets, every claim against the model ----------
    let mut rng = Rng(0x9E3779B97F4A7C15);
    let mut claims = 0;
    let mut diff_ok = true;
    for round in 0..60 {
        env.put(curve.address, curve.account.clone());
        env.set_time(now);
        let (m, _) = env.create(4, 255, 2_000, 3_000, 0, pump_mint, &[curve.address]);
        let base = u64_at(&env.data(&m), 128);
        let k = 1 + rng.below(6) as usize;
        let mut bets = vec![];
        for _ in 0..k {
            let w = env.wallet(50 * SOL);
            let side = 1 + rng.below(2) as u8;
            let cap = if rng.below(3) == 0 { 1_000 } else { 20 * SOL };
            let amt = MIN_BET + rng.below(cap);
            let (p, r) = env.bet(m, None, &w, side, amt, Some(curve.address));
            diff_ok &= r.is_ok();
            bets.push((w, p, side, amt));
        }
        if rng.below(2) == 0 {
            let mut done = curve.account.clone();
            done.data[48] = 1;
            env.put(curve.address, done);
        } else {
            env.set_time(3_001);
        }
        diff_ok &= env.settle(m, curve.address).is_ok();
        let d = env.data(&m);
        let (status, yp, np) = (d[9], u64_at(&d, 104), u64_at(&d, 112));
        let mut paid = 0u64;
        for (w, p, side, amt) in &bets {
            let (y, n) = if *side == 1 { (*amt, 0) } else { (0, *amt) };
            let want = model_payout(status, yp, np, y, n);
            let got = env.claim_gain(m, *p, w.pubkey()).unwrap_or(0);
            if got != want {
                println!("     round {round}: status {status}, bet {amt} on {side}: got {got}, model {want}");
                diff_ok = false;
            }
            paid += got;
            claims += 1;
        }
        let fee = if status == 1 { fee_of(np) } else if status == 2 { fee_of(yp) } else { 0 };
        if fee > 0 {
            diff_ok &= env.sweep(m, tr).is_ok();
        }
        // the market keeps its rent plus rounding dust only (under one lamport per winner)
        let left = env.lamports(&m) - base;
        diff_ok &= paid + fee + left == yp + np && left <= k as u64;
    }
    check(&format!("differential: {claims} claims in 60 random markets pay exactly the model's formula"), diff_ok);

    println!("\ncompute units (first success of each):");
    for (l, c) in &env.cu {
        println!("  {l:7} {c}");
    }
    if !pass {
        std::process::exit(1);
    }
    println!("\nall checks passed");
}
