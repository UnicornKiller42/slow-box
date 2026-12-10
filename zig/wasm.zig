//! WebAssembly entry points used by the page. Numbers move in and out
//! through eight fixed buffers of 32-bit limbs (little-endian).

const big = @import("bigint.zig");

extern "env" fn random_fill(ptr: [*]u8, len: usize) void;

fn fill(bytes: []u8) void {
    random_fill(bytes.ptr, bytes.len);
}

var bufs: [8]big.Big = undefined;
var ctx: big.Ctx = undefined;
var state: big.Big = undefined;

/// Address of buffer i (L limbs long).
export fn buf(i: u32) [*]u32 {
    return &bufs[i];
}

export fn buf_limbs() u32 {
    return big.L;
}

/// bufs[o] = a random prime with `bits` bits.
export fn gen_prime(bits: u32, o: u32) void {
    big.genPrime(&bufs[o], bits, fill);
}

/// bufs[n_out] = p*q, bufs[y_out] = x^(2^t) mod N, using the primes as a shortcut.
export fn shortcut(p: u32, q: u32, half_limbs: u32, x: u32, t_hi: u32, t_lo: u32, n_out: u32, y_out: u32) void {
    const t = (@as(u64, t_hi) << 32) | t_lo;
    big.shortcut(&bufs[n_out], &bufs[y_out], &bufs[p], &bufs[q], half_limbs, &bufs[x], t);
}

/// Start the slow way: modulus bufs[nb] (nl limbs), starting value bufs[xb].
export fn sq_setup(nb: u32, nl: u32, xb: u32) void {
    ctx.init(&bufs[nb], nl);
    ctx.toMont(&state, &bufs[xb]);
}

/// Do `count` squarings, one after another.
export fn sq_run(count: u32) void {
    var i: u32 = 0;
    while (i < count) : (i += 1) ctx.mul(&state, &state, &state);
}

/// bufs[o] = the current value.
export fn sq_result(o: u32) void {
    ctx.fromMont(&bufs[o], &state);
}

/// Zero a buffer (used to throw the primes away).
export fn wipe(i: u32) void {
    @memset(&bufs[i], 0);
}
