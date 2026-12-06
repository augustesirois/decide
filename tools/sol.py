"""Small, dependency-free Solana helpers for Step 0: base58, PDAs, and slow mainnet reads."""
import base64, hashlib, json, os, time, urllib.request

RPC = os.environ.get("DECIDE_RPC", "https://api.mainnet-beta.solana.com")
B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def b58e(b: bytes) -> str:
    n = int.from_bytes(b, "big")
    s = ""
    while n:
        n, r = divmod(n, 58)
        s = B58[r] + s
    return "1" * (len(b) - len(b.lstrip(b"\0"))) + s


def b58d(s: str) -> bytes:
    n = 0
    for c in s:
        n = n * 58 + B58.index(c)
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return b"\0" * (len(s) - len(s.lstrip("1"))) + raw


# ed25519: is a 32-byte string a valid point? (PDAs must not be.)
P = 2**255 - 19
D = (-121665 * pow(121666, P - 2, P)) % P


def on_curve(b: bytes) -> bool:
    y = int.from_bytes(b, "little") & ((1 << 255) - 1)
    if y >= P:
        return False
    u = (y * y - 1) % P
    v = (D * y * y + 1) % P
    x2 = u * pow(v, P - 2, P) % P
    if x2 == 0:
        return True
    x = pow(x2, (P + 3) // 8, P)
    if (x * x - x2) % P != 0:
        x = x * pow(2, (P - 1) // 4, P) % P
    return (x * x - x2) % P == 0


def create_pda(seeds, program: bytes) -> bytes:
    h = hashlib.sha256(b"".join(seeds) + program + b"ProgramDerivedAddress").digest()
    if on_curve(h):
        raise ValueError("on curve")
    return h


def find_pda(seeds, program: bytes):
    for bump in range(255, -1, -1):
        try:
            return create_pda(list(seeds) + [bytes([bump])], program), bump
        except ValueError:
            pass
    raise ValueError("no bump")


def rpc(method, params, tries=8):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    for i in range(tries):
        time.sleep(1.2)
        try:
            req = urllib.request.Request(RPC, body, {"content-type": "application/json", "user-agent": "curl/8"})
            out = json.load(urllib.request.urlopen(req, timeout=40))
            if "error" in out:
                raise RuntimeError(out["error"])
            return out["result"]
        except Exception as e:  # rate limits: back off
            if i == tries - 1:
                raise
            time.sleep(4 * (i + 1))


def account(addr: str):
    v = rpc("getAccountInfo", [addr, {"encoding": "base64"}])["value"]
    if v is None:
        return None
    return {"owner": v["owner"], "lamports": v["lamports"], "data": base64.b64decode(v["data"][0])}


def save_fixture(name: str, addr: str, acc):
    d = os.path.join(os.path.dirname(__file__), "..", "fixtures")
    with open(os.path.join(d, name + ".json"), "w") as f:
        json.dump({"address": addr, "owner": acc["owner"], "lamports": acc["lamports"],
                   "data_base64": base64.b64encode(acc["data"]).decode(), "len": len(acc["data"])}, f, indent=1)


u64 = lambda b, o: int.from_bytes(b[o:o + 8], "little")
i64 = lambda b, o: int.from_bytes(b[o:o + 8], "little", signed=True)
i32 = lambda b, o: int.from_bytes(b[o:o + 4], "little", signed=True)
pk = lambda b, o: b58e(b[o:o + 32])
