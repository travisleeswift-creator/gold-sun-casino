# gen_vectors.py — independent Python generator for vectors.json (Tomás's freeze procedure).
# Written from the spec, not from the TypeScript. Must be byte-identical to scripts/gen-vectors.ts output.
import hmac, hashlib, json, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import roulette_physics as RP
BASE, DEC, BLK, SEATS = 1 << 20, 64, 4, 9
def block(sd, cs, nonce, c): return hmac.new(sd, f"{cs}:{nonce}:{c}".encode(), hashlib.sha256).digest()
class Stream:
    def __init__(s, sd, cs, nonce): s.a = (sd, cs, nonce); s.c = 0; s.w = 8; s.b = b''
    def u32(s):
        if s.w == 8: s.b = block(*s.a, s.c); s.c += 1; s.w = 0
        v = int.from_bytes(s.b[4*s.w:4*s.w+4], 'big'); s.w += 1; return v
    def u32_(s): return s.u32()
    def int(s, n):
        if n == 1: return 0
        lim = (1 << 32) - ((1 << 32) % n)
        while True:
            x = s.u32()
            if x < lim: return x % n
    def shuffle(s, a):
        for i in range(len(a)-1, 0, -1):
            j = s.int(i+1); a[i], a[j] = a[j], a[i]
        return a
def bot_cursor(seat, d, k=0):
    assert 0 <= seat < SEATS and 0 <= d < DEC and 0 <= k < BLK
    return BASE + ((seat*DEC + d)*BLK + k)
def u32at(sd, cs, nonce, c):
    b = block(sd, cs, nonce, c); return [int.from_bytes(b[i:i+4], 'big') for i in range(0, 32, 4)]

TRIPLES = [("T1", bytes(range(32)), "gold-sun", 0),
           ("T2", b"\xff"*32, "a:b:c", 1),
           ("T3", b"GoldSunCasino-vector-seed-3!!!!!", "Zo\u00eb:\u20ac-seed", 4294967296)]
triples = []
for tid, sd, cs, nonce in TRIPLES:
    assert len(sd) == 32
    ints = {}
    for n in (2, 13, 37, 52, 312):
        s = Stream(sd, cs, nonce); vals = [s.int(n) for _ in range(20)]
        ints[str(n)] = {"values": vals, "cursor": s.c, "word": s.w}
    sh = Stream(sd, cs, nonce); order = sh.shuffle(list(range(312)))
    ra = (1048576, 1048577, 1050879)
    rs = Stream(sd, cs, nonce); ics = RP.draw_ics(rs); sim = RP.simulate(ics)
    roul = {"ics": ics, "cursor": rs.c, "word": rs.w, "pocket_index": sim["pocket_index"], "pocket": sim["pocket"],
            "settle_step": sim["settle_step"], "final_hash": sim["final_hash"]}
    triples.append({"id": tid, "roulette": roul, "server_seed": sd.hex(), "client_seed": cs, "nonce": nonce,
        "commitment": hashlib.sha256(sd).hexdigest(),
        "blocks": [block(sd, cs, nonce, c).hex() for c in range(8)],
        "ints": ints, "shuffle312": order, "shuffle312_cursor": sh.c, "shuffle312_word": sh.w,
        "u32At": {str(c): u32at(sd, cs, nonce, c) for c in ra},
        "blockAt": {str(c): block(sd, cs, nonce, c).hex() for c in ra}})
obj = {"schema": "fair-vectors/1", "api": "fair/1.1",
       "roulette_physics": {"version": RP.PHYS["physics_version"], "constants_hash": RP.CONST_HASH},
       "bot_cursors": {"base": BASE, "blocks_per_decision": BLK, "max_decisions": DEC, "max_seats": SEATS,
                       "count": SEATS*DEC*BLK, "max": bot_cursor(8, 63, 3),
                       "k0_table": [[bot_cursor(s, d, 0) for d in range(4)] for s in range(SEATS)]},
       "triples": triples}
sys.stdout.buffer.write((json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8"))
