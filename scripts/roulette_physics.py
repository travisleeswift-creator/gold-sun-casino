# roulette_physics.py: independent Python port of src/shared/roulette-physics.ts (Q32.32 integer integrator).
# Used by gen_vectors.py so vectors.json proves the TypeScript integrator is reproducible outside JS.
# JS BigInt division truncates toward zero, so tdiv() is used wherever an operand can be negative.
import hashlib, json

def sha(s): return hashlib.sha256(s.encode()).hexdigest()
def tdiv(a, b):
    q = abs(a) // abs(b)
    return q if (a >= 0) == (b > 0) else -q
ONE = 1 << 32
TWO_PI = 26986075409
HZ = 120
MAX_STEPS, FORCE_RAMP, MIN_SETTLE = 900, 780, 540
WHEEL = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26]
PHYS = {"physics_version": "roulette-fp/1.0.0", "step_hz": 120, "max_steps": 900, "r_rim_q32": 1803886264, "r_cone_outer_q32": 1803886264,
        "r_pocket_outer_q32": 1159641170, "r_pocket_inner_q32": 858993459, "r_floor_q32": 1009317315, "ball_radius_q32": 38654706,
        "diamonds_count": 8, "pockets_count": 37, "diamond_restitution_q32": 1932735283, "pocket_restitution_q32": 1503238554,
        "friction_q32": 515396076, "track_drag_per_step_q32": 11264000, "omega_crit_q32": str(19327352832)}
CONST_HASH = sha(json.dumps(PHYS, separators=(",", ":")))
def mul(a, b): return (a * b) >> 32
def mod2pi(a): return a % TWO_PI
def xs(x):
    M = 0xFFFFFFFF
    x &= M
    if x == 0: x = 0x6d2b79f5
    x ^= (x << 13) & M; x ^= x >> 17; x ^= (x << 5) & M
    return x & M

def draw_ics(stream):
    return {"wheelW": 2100 + stream.int(601), "ballW": 18000 + stream.int(10001), "releaseA": stream.int(65536),
            "releaseH": stream.int(41), "salt": stream.u32(), "wheelPhase": stream.u32()}

def simulate(ics):
    rRim, rPO, rPI, rFloor = PHYS["r_rim_q32"], PHYS["r_pocket_outer_q32"], PHYS["r_pocket_inner_q32"], PHYS["r_floor_q32"]
    drag = PHYS["track_drag_per_step_q32"]
    omega_crit = (4500 * ONE) // (1000 * HZ)
    r, vr = rRim, 0
    y = (70 * ONE) // 1000 + (ics["releaseH"] * ONE) // 10000
    tb = (ics["releaseA"] * TWO_PI) // 65536
    ob = -((ics["ballW"] * ONE) // (1000 * HZ))
    tw = (ics["wheelPhase"] * TWO_PI) // 4294967296
    ow = (ics["wheelW"] * ONE) // (1000 * HZ)
    prng = ics["salt"] & 0xFFFFFFFF
    phase = "track"; cnt = 0; settle_step = MAX_STEPS; idx = 0
    h = sha(f"{CONST_HASH}:{ics['wheelW']}:{ics['ballW']}:{ics['releaseA']}:{ics['releaseH']}:{ics['salt']}:{ics['wheelPhase']}")
    hashes = []
    cone_g = -1220000
    d1, d2 = (300 * ONE) // 1000, (400 * ONE) // 1000
    s8, s37 = TWO_PI // 8, TWO_PI // 37
    last_d, last_f = -1, -1
    for step in range(1, MAX_STEPS + 1):
        tw = mod2pi(tw + ow)
        if phase == "track":
            aw = -ob if ob < 0 else ob
            dec = drag + (mul(aw, aw) >> 3)
            if aw > dec: ob = -(aw - dec) if ob < 0 else aw - dec
            else: ob = 0
            tb = mod2pi(tb + ob)
            if aw <= omega_crit: phase = "cone"; vr = -4000000
        elif phase == "cone":
            vr += cone_g
            if step >= FORCE_RAMP: vr = tdiv(vr * 85, 100)
            r += vr
            tb = mod2pi(tb + ob)
            if d1 <= r <= d2:
                ds = tb // s8; lf = tb % s8
                if ds != last_d and lf < s8 // 10:
                    last_d = ds; prng = xs(prng)
                    jit = (prng % 1001) - 500
                    vr = -mul(vr, PHYS["diamond_restitution_q32"]) - 1500000
                    ob = tdiv(ob * (880 + tdiv(jit, 5)), 1000)
            frac = tdiv((r - rPO) * ONE, rRim - rPO)
            y = mul(frac, (70 * ONE) // 1000) if frac > 0 else 0
            if r <= rPO: phase = "rotor"; r = rPO - 1000000; y = 0
        elif phase == "rotor":
            rel = mod2pi(tb - tw); fs = rel // s37
            if fs != last_f:
                last_f = fs; prng = xs(prng)
                rw = ob - ow
                damped = -mul(rw, PHYS["pocket_restitution_q32"])
                bump = ((prng % 401) - 200) * 15000
                ob = ow + damped + (bump if step < FORCE_RAMP else 0)
            rw = ob - ow
            dn = 80 if step >= FORCE_RAMP else 94
            ob = ow + tdiv(rw * dn, 100)
            tb = mod2pi(tb + ob)
            dr = rFloor - r
            vr = tdiv(vr * 82, 100) + (dr >> 4)
            r += vr
            if r < rPI: r = rPI; vr = tdiv(-vr, 2)
            if r > rPO: r = rPO; vr = tdiv(-vr, 2)
            y = 0
            arw = abs(rw); avr = abs(vr)
            if step >= MIN_SETTLE and arw < (400 * ONE) // (1000 * HZ) and avr < 1500000: cnt += 1
            else: cnt = 0
            if cnt >= 24 or step == MAX_STEPS:
                phase = "settled"; settle_step = step
                fr = mod2pi(tb - tw)
                idx = ((fr * 37) // TWO_PI) % 37
                pc = (idx * TWO_PI + TWO_PI // 2) // 37
                tb = mod2pi(tw + pc); r = rFloor; y = 0; ob = ow
        elif phase == "settled":
            tb = mod2pi(tb + ow)
        if step % 10 == 0:
            h = sha(f"{h}|{step}|{r}|{tb}|{tw}|{ob}"); hashes.append(h)
        if phase == "settled" and step >= settle_step + 12: break
    return {"pocket_index": idx, "pocket": WHEEL[idx], "settle_step": settle_step, "final_hash": hashes[-1] if hashes else h}
