//! Fixed-size big integers for the time-lock puzzle.
//! Numbers are little-endian arrays of 32-bit limbs; `n` is how many limbs are in use.

const std = @import("std");

/// Room for a 2048-bit product plus a little slack.
pub const L = 66;
pub const Big = [L]u32;

pub fn zero() Big {
    return [_]u32{0} ** L;
}

pub fn fromU64(v: u64) Big {
    var a = zero();
    a[0] = @truncate(v);
    a[1] = @truncate(v >> 32);
    return a;
}

/// Compare a and b over n limbs: -1, 0 or 1.
pub fn cmp(a: []const u32, b: []const u32, n: usize) i32 {
    var i = n;
    while (i > 0) {
        i -= 1;
        if (a[i] != b[i]) return if (a[i] > b[i]) 1 else -1;
    }
    return 0;
}

/// a -= b over n limbs, returns the borrow.
pub fn subIn(a: []u32, b: []const u32, n: usize) u32 {
    var br: u64 = 0;
    for (0..n) |i| {
        const d = @as(u64, a[i]) -% @as(u64, b[i]) -% br;
        a[i] = @truncate(d);
        br = (d >> 32) & 1;
    }
    return @intCast(br);
}

/// a += b over n limbs, returns the carry.
pub fn addIn(a: []u32, b: []const u32, n: usize) u32 {
    var c: u64 = 0;
    for (0..n) |i| {
        const s = @as(u64, a[i]) + @as(u64, b[i]) + c;
        a[i] = @truncate(s);
        c = s >> 32;
    }
    return @intCast(c);
}

pub fn isZero(a: []const u32, n: usize) bool {
    for (0..n) |i| if (a[i] != 0) return false;
    return true;
}

pub fn bit(a: []const u32, i: usize) bool {
    return (a[i / 32] >> @intCast(i % 32)) & 1 == 1;
}

pub fn bitLen(a: []const u32, n: usize) usize {
    var i = n;
    while (i > 0) {
        i -= 1;
        if (a[i] != 0) return i * 32 + (32 - @clz(a[i]));
    }
    return 0;
}

/// r = 2r mod m, for r < m.
pub fn dblMod(r: []u32, m: []const u32, n: usize) void {
    var c: u32 = 0;
    for (0..n) |i| {
        const v = r[i];
        r[i] = (v << 1) | c;
        c = v >> 31;
    }
    if (c != 0 or cmp(r, m, n) >= 0) _ = subIn(r, m, n);
}

/// r = r + a mod m, for r, a < m.
pub fn addMod(r: []u32, a: []const u32, m: []const u32, n: usize) void {
    const c = addIn(r, a, n);
    if (c != 0 or cmp(r, m, n) >= 0) _ = subIn(r, m, n);
}

/// out = a * b mod m for any m > 1 (slow, bit by bit). Needs a < m.
pub fn mulModSlow(out: *Big, a: *const Big, b: *const Big, m: *const Big, n: usize) void {
    const ac = a.*;
    const bc = b.*;
    var r = zero();
    var i = bitLen(&bc, n);
    while (i > 0) {
        i -= 1;
        dblMod(&r, m, n);
        if (bit(&bc, i)) addMod(&r, &ac, m, n);
    }
    out.* = r;
}

/// out = 2^t mod m, for m > 1.
pub fn pow2Mod(out: *Big, t: u64, m: *const Big, n: usize) void {
    var r = zero();
    r[0] = 1;
    if (n == 1 and m[0] == 1) {
        out.* = zero();
        return;
    }
    var i: u7 = 64;
    while (i > 0) {
        i -= 1;
        mulModSlow(&r, &r, &r, m, n);
        if ((t >> @intCast(i)) & 1 == 1) dblMod(&r, m, n);
    }
    out.* = r;
}

/// out (2n limbs) = a * b (n limbs each).
pub fn mulFull(out: *Big, a: *const Big, b: *const Big, n: usize) void {
    var r = zero();
    for (0..n) |i| {
        var c: u64 = 0;
        const bi: u64 = b[i];
        for (0..n) |j| {
            const s = @as(u64, r[i + j]) + @as(u64, a[j]) * bi + c;
            r[i + j] = @truncate(s);
            c = s >> 32;
        }
        r[i + n] = @truncate(c);
    }
    out.* = r;
}

/// Montgomery arithmetic modulo an odd m.
pub const Ctx = struct {
    m: Big,
    n: usize,
    m0inv: u32,
    r2: Big,
    one: Big,

    pub fn init(self: *Ctx, m: *const Big, n: usize) void {
        self.m = zero();
        @memcpy(self.m[0..n], m[0..n]);
        self.n = n;
        var inv: u32 = 1;
        for (0..5) |_| inv *%= 2 -% self.m[0] *% inv;
        self.m0inv = 0 -% inv;
        var r = zero();
        r[0] = 1;
        for (0..64 * n) |_| dblMod(&r, &self.m, n);
        self.r2 = r;
        var o = zero();
        o[0] = 1;
        self.mul(&self.one, &o, &self.r2);
    }

    /// out = a * b / R mod m (CIOS). out may alias a or b.
    pub fn mul(self: *const Ctx, out: *Big, a: *const Big, b: *const Big) void {
        const n = self.n;
        const m = &self.m;
        var t: [L + 2]u32 = undefined;
        @memset(t[0 .. n + 2], 0);
        for (0..n) |i| {
            var c: u64 = 0;
            const bi: u64 = b[i];
            for (0..n) |j| {
                const s = @as(u64, t[j]) + @as(u64, a[j]) * bi + c;
                t[j] = @truncate(s);
                c = s >> 32;
            }
            var s = @as(u64, t[n]) + c;
            t[n] = @truncate(s);
            t[n + 1] = @truncate(s >> 32);
            const mm: u64 = t[0] *% self.m0inv;
            s = @as(u64, t[0]) + mm * @as(u64, m[0]);
            c = s >> 32;
            for (1..n) |j| {
                s = @as(u64, t[j]) + mm * @as(u64, m[j]) + c;
                t[j - 1] = @truncate(s);
                c = s >> 32;
            }
            s = @as(u64, t[n]) + c;
            t[n - 1] = @truncate(s);
            t[n] = t[n + 1] + @as(u32, @truncate(s >> 32));
        }
        if (t[n] != 0 or cmp(&t, m, n) >= 0) _ = subIn(&t, m, n);
        @memcpy(out[0..n], t[0..n]);
        @memset(out[n..], 0);
    }

    pub fn toMont(self: *const Ctx, out: *Big, a: *const Big) void {
        self.mul(out, a, &self.r2);
    }

    pub fn fromMont(self: *const Ctx, out: *Big, a: *const Big) void {
        var o = zero();
        o[0] = 1;
        self.mul(out, a, &o);
    }

    /// out = base^e mod m, with base < m (plain form in and out).
    pub fn exp(self: *const Ctx, out: *Big, base: *const Big, e: *const Big, en: usize) void {
        var b: Big = undefined;
        self.toMont(&b, base);
        var r = self.one;
        var i = bitLen(e, en);
        while (i > 0) {
            i -= 1;
            self.mul(&r, &r, &r);
            if (bit(e, i)) self.mul(&r, &r, &b);
        }
        self.fromMont(out, &r);
    }
};

/// Primes below 2048, used for trial division and as test bases.
pub const small_primes = blk: {
    @setEvalBranchQuota(10_000_000);
    var arr: [309]u32 = undefined;
    var k: usize = 0;
    var x: u32 = 2;
    while (k < arr.len) : (x += 1) {
        var isp = true;
        var d: u32 = 2;
        while (d * d <= x) : (d += 1) {
            if (x % d == 0) {
                isp = false;
                break;
            }
        }
        if (isp) {
            arr[k] = x;
            k += 1;
        }
    }
    break :blk arr;
};

pub fn modSmall(a: []const u32, n: usize, p: u32) u32 {
    var r: u64 = 0;
    var i = n;
    while (i > 0) {
        i -= 1;
        r = ((r << 32) | a[i]) % p;
    }
    return @intCast(r);
}

/// Miller-Rabin with the first `rounds` small primes as bases. c must be odd and > 2048.
pub fn isProbablePrime(c: *const Big, n: usize, rounds: usize) bool {
    var ctx: Ctx = undefined;
    ctx.init(c, n);
    var d = c.*;
    d[0] -= 1; // c is odd, so no borrow
    const cm1 = d;
    var s: usize = 0;
    while (!bit(&d, 0)) {
        // d >>= 1
        for (0..n) |i| {
            const hi: u32 = if (i + 1 < n) d[i + 1] else 0;
            d[i] = (d[i] >> 1) | (hi << 31);
        }
        s += 1;
    }
    var minus_one: Big = undefined;
    ctx.toMont(&minus_one, &cm1);
    for (0..rounds) |k| {
        const a = fromU64(small_primes[k]);
        var y: Big = undefined;
        ctx.exp(&y, &a, &d, n);
        if ((y[0] == 1 and isZero(y[1..], n - 1)) or cmp(&y, &cm1, n) == 0) continue;
        var ym: Big = undefined;
        ctx.toMont(&ym, &y);
        var ok = false;
        var j: usize = 1;
        while (j < s) : (j += 1) {
            ctx.mul(&ym, &ym, &ym);
            if (cmp(&ym, &minus_one, n) == 0) {
                ok = true;
                break;
            }
        }
        if (!ok) return false;
    }
    return true;
}

pub const FillFn = *const fn (buf: []u8) void;

/// out = a random prime of exactly `bits` bits (bits a multiple of 32, >= 64),
/// with the top two bits set so the product of two such primes has exactly 2*bits bits.
pub fn genPrime(out: *Big, bits: usize, fill: FillFn) void {
    const n = bits / 32;
    var c = zero();
    outer: while (true) {
        fill(std.mem.sliceAsBytes(c[0..n]));
        c[n - 1] |= 0xC000_0000;
        c[0] |= 1;
        for (small_primes[1..]) |p| {
            if (modSmall(&c, n, p) == 0) continue :outer;
        }
        if (isProbablePrime(&c, n, 24)) break;
    }
    out.* = c;
}

/// The locker's shortcut: knowing p and q (h limbs each), compute
/// n_out = p*q and y_out = x^(2^t) mod N using 2^t mod (p-1)(q-1).
pub fn shortcut(n_out: *Big, y_out: *Big, p: *const Big, q: *const Big, h: usize, x: *const Big, t: u64) void {
    const n = 2 * h;
    mulFull(n_out, p, q, h);
    var pm1 = p.*;
    pm1[0] -= 1;
    var qm1 = q.*;
    qm1[0] -= 1;
    var phi: Big = undefined;
    mulFull(&phi, &pm1, &qm1, h);
    var e: Big = undefined;
    pow2Mod(&e, t, &phi, n);
    var ctx: Ctx = undefined;
    ctx.init(n_out, n);
    ctx.exp(y_out, x, &e, n);
}

/// The slow way: y = x^(2^t) mod N by t squarings in a row.
pub fn slowWay(y_out: *Big, nmod: *const Big, n: usize, x: *const Big, t: u64) void {
    var ctx: Ctx = undefined;
    ctx.init(nmod, n);
    var s: Big = undefined;
    ctx.toMont(&s, x);
    var i: u64 = 0;
    while (i < t) : (i += 1) ctx.mul(&s, &s, &s);
    ctx.fromMont(y_out, &s);
}

// ---------------------------------------------------------------- tests

fn testFill(buf: []u8) void {
    std.crypto.random.bytes(buf);
}

fn fromHex(comptime hex: []const u8) Big {
    var a = zero();
    var i: usize = 0;
    while (i < hex.len) : (i += 1) {
        const ch = hex[hex.len - 1 - i];
        const v: u32 = std.fmt.charToDigit(ch, 16) catch unreachable;
        a[i / 8] |= v << @intCast((i % 8) * 4);
    }
    return a;
}

test "small primes table" {
    try std.testing.expectEqual(@as(u32, 2), small_primes[0]);
    try std.testing.expectEqual(@as(u32, 2039), small_primes[308]);
}

test "montgomery multiply matches u128 maths" {
    var prng = std.Random.DefaultPrng.init(42);
    const rnd = prng.random();
    for (0..200) |_| {
        const m: u64 = rnd.int(u64) | 1 | (1 << 63);
        const a: u64 = rnd.int(u64) % m;
        const e: u64 = rnd.int(u64);
        var ctx: Ctx = undefined;
        const mb = fromU64(m);
        ctx.init(&mb, 2);
        var out: Big = undefined;
        const ab = fromU64(a);
        const eb = fromU64(e);
        ctx.exp(&out, &ab, &eb, 2);
        // reference
        var r: u128 = 1;
        var base: u128 = a;
        var ee = e;
        while (ee != 0) : (ee >>= 1) {
            if (ee & 1 == 1) r = r * base % m;
            base = base * base % m;
        }
        const got = @as(u64, out[0]) | (@as(u64, out[1]) << 32);
        try std.testing.expectEqual(@as(u64, @intCast(r)), got);
    }
}

test "pow2Mod and mulModSlow match u128 maths (even modulus)" {
    var prng = std.Random.DefaultPrng.init(7);
    const rnd = prng.random();
    for (0..100) |_| {
        const m: u64 = (rnd.int(u64) | (1 << 62)) & ~@as(u64, 1);
        const t: u64 = rnd.int(u32);
        const mb = fromU64(m);
        var out: Big = undefined;
        pow2Mod(&out, t, &mb, 2);
        var r: u128 = 1;
        var base: u128 = 2;
        var tt = t;
        while (tt != 0) : (tt >>= 1) {
            if (tt & 1 == 1) r = r * base % m;
            base = base * base % m;
        }
        const got = @as(u64, out[0]) | (@as(u64, out[1]) << 32);
        try std.testing.expectEqual(@as(u64, @intCast(r)), got);
    }
}

test "known primes and composites" {
    const m127 = fromHex("7fffffffffffffffffffffffffffffff"); // 2^127 - 1
    try std.testing.expect(isProbablePrime(&m127, 4, 24));
    const m128p = fromHex("ffffffffffffffffffffffffffffff61"); // 2^128 - 159, prime
    try std.testing.expect(isProbablePrime(&m128p, 4, 24));
    const comp = fromHex("ffffffffffffffffffffffffffffff63");
    try std.testing.expect(!isProbablePrime(&comp, 4, 24));
    const carm = fromU64(3215031751); // strong pseudoprime to bases 2,3,5,7
    try std.testing.expect(!isProbablePrime(&carm, 1, 24));
}

test "shortcut equals the slow way (64-bit primes)" {
    for (0..20) |_| {
        var p: Big = undefined;
        var q: Big = undefined;
        genPrime(&p, 64, testFill);
        genPrime(&q, 64, testFill);
        var x = zero();
        std.crypto.random.bytes(std.mem.sliceAsBytes(x[0..3]));
        var n: Big = undefined;
        var fast: Big = undefined;
        shortcut(&n, &fast, &p, &q, 2, &x, 5000);
        var slow: Big = undefined;
        slowWay(&slow, &n, 4, &x, 5000);
        try std.testing.expectEqualSlices(u32, slow[0..4], fast[0..4]);
    }
}

test "shortcut equals the slow way (512-bit primes, 1024-bit N)" {
    var p: Big = undefined;
    var q: Big = undefined;
    genPrime(&p, 512, testFill);
    genPrime(&q, 512, testFill);
    try std.testing.expectEqual(@as(usize, 512), bitLen(&p, 16));
    var x = zero();
    std.crypto.random.bytes(std.mem.sliceAsBytes(x[0..31]));
    var n: Big = undefined;
    var fast: Big = undefined;
    shortcut(&n, &fast, &p, &q, 16, &x, 20000);
    try std.testing.expectEqual(@as(usize, 1024), bitLen(&n, 32));
    var slow: Big = undefined;
    slowWay(&slow, &n, 32, &x, 20000);
    try std.testing.expectEqualSlices(u32, slow[0..32], fast[0..32]);
}
