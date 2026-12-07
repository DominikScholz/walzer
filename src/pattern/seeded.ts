// Stateless, hash-based random signals over musical time.
//
// Every value is a pure function of its integer inputs, which are hashed
// with MurmurHash3_x86_32 (block step and fmix32 finaliser) by Austin
// Appleby, published in the SMHasher project and placed in the public
// domain by its author. No state, no period: each (seed, time, draw)
// tuple is hashed independently.

/** Time grid per cycle: 2^11 * 3^2 * 5^3 * 7 = 16,128,000 steps. */
const GRID = 16128000;
const TWO32 = 4294967296;

const rotl = (x: number, r: number): number => (x << r) | (x >>> (32 - r));

/** One MurmurHash3_x86_32 block step (Appleby, public domain). */
function step(h: number, k: number): number {
  k = Math.imul(k, 0xcc9e2d51);
  k = rotl(k, 15);
  k = Math.imul(k, 0x1b873593);
  h ^= k;
  h = rotl(h, 13);
  return (Math.imul(h, 5) + 0xe6546b64) | 0;
}

/** Low and high 32-bit words of an integer-valued double. */
const lo = (x: number): number => x >>> 0;
const hi = (x: number): number => Math.floor(x / TWO32) | 0;

/**
 * MurmurHash3_x86_32 (seed 0) over eight 32-bit words: a domain tag, the
 * stream seed, two integers `x` and `y` (each as two words) and a word `w`.
 * Returns an unsigned 32-bit integer.
 */
function hash(dom: number, s: number, x: number, y: number, w: number): number {
  let h = step(0, dom);
  h = step(h, lo(s));
  h = step(h, hi(s));
  h = step(h, lo(x));
  h = step(h, hi(x));
  h = step(h, lo(y));
  h = step(h, hi(y));
  h = step(h, w);
  h ^= 32; // input length in bytes
  // fmix32 finaliser (Appleby, public domain).
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Maps a uint32 to [0, 1); the largest result is 1 - 2^-32. */
const unit = (h: number): number => h / TWO32;

/** Truncates to an integer; NaN and infinities become 0. */
const int = (v: number): number => (Number.isFinite(v) ? Math.trunc(v) : 0);

/** Draw number `i` for time `t` on (already truncated) stream `s`. */
function draw(t: number, s: number, i: number): number {
  if (!Number.isFinite(t)) return 0;
  let c = Math.floor(t);
  let q = Math.round((t - c) * GRID);
  if (q === GRID) {
    c += 1;
    q = 0;
  }
  return unit(hash(0, s, c, q, i));
}

/**
 * Uniform pseudo-random number in [0, 1) for time `t` (cycles) on stream
 * `seed`.
 */
export function randAt(t: number, seed = 0): number {
  return draw(t, int(seed), 0);
}

/**
 * `n` numbers in [0, 1) for one time. The first equals randAt(t, seed); the
 * rest are further, mutually independent draws for the same time and stream.
 */
export function randsAt(t: number, n: number, seed = 0): number[] {
  if (!Number.isFinite(n) || n < 1) return [];
  const s = int(seed);
  const out: number[] = [];
  for (let i = 0; i < Math.floor(n); i++) out.push(draw(t, s, i));
  return out;
}

/** Perlin's quintic fade 6u^5 - 15u^4 + 10u^3 (Ken Perlin, 2002). */
const fade = (u: number): number => u * u * u * (u * (u * 6 - 15) + 10);

/**
 * Smooth 1-D value noise in [0, 1): a random level at every integer x, eased
 * between neighbours with a smooth fade so the curve has no corners at
 * integers.
 */
export function smoothNoiseAt(x: number, seed = 0): number {
  if (!Number.isFinite(x)) return 0;
  const s = int(seed);
  const i = Math.floor(x);
  const a = unit(hash(2, s, i, 0, 0));
  const b = unit(hash(2, s, i + 1, 0, 0));
  const v = a + (b - a) * fade(x - i);
  return v < 1 ? v : a;
}

/**
 * "Ramp" noise in [0, 1): sawtooth-shaped. Inside each unit interval the value
 * rises linearly from one random level; at each integer it jumps to a new
 * starting level. Consecutive intervals must use different, deterministic
 * levels.
 */
export function rampNoiseAt(x: number, seed = 0): number {
  if (!Number.isFinite(x)) return 0;
  const s = int(seed);
  const i = Math.floor(x);
  const p = unit(hash(3, s, i, 0, 0));
  const q = unit(hash(3, s, i, 0, 1));
  const start = Math.min(p, q);
  const v = start + (Math.max(p, q) - start) * (x - i);
  return v < 1 ? v : start;
}

/**
 * A deterministic permutation of 0..n-1 for integer cycle number `cycle` on
 * stream `seed` (unbiased shuffle driven by the generator above).
 */
export function permutationAt(cycle: number, n: number, seed = 0): number[] {
  if (!Number.isFinite(n) || n < 1) return [];
  const len = Math.floor(n);
  const c = int(cycle);
  const s = int(seed);
  const out: number[] = [];
  for (let i = 0; i < len; i++) out.push(i);
  // Durstenfeld's in-place Fisher-Yates shuffle; each index is drawn by
  // rejection sampling so every j in 0..i is exactly equally likely.
  let ctr = 0;
  for (let i = len - 1; i > 0; i--) {
    const m = i + 1;
    const limit = TWO32 - (TWO32 % m);
    let h = hash(4, s, c, len, ctr++);
    while (h >= limit) h = hash(4, s, c, len, ctr++);
    const j = h % m;
    const tmp = out[i] ?? i;
    out[i] = out[j] ?? j;
    out[j] = tmp;
  }
  return out;
}
