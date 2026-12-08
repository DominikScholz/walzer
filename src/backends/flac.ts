// A FLAC decoder (RFC 9639) for Walzer's bundled samples. FLAC is lossless, so the PCM is
// exactly what was encoded and the same in Node, browsers and the native renderer's tools.
// The browser's decodeAudioData would also read FLAC, but it resamples to its context's rate.
//
// Supports what FLAC encoders write: fixed and variable block sizes, 1–8 channels, 4–32 bits,
// CONSTANT / VERBATIM / FIXED / LPC subframes, wasted bits, stereo decorrelation and both
// Rice codings. Checksums are not verified; a stream that does not parse throws.

import type { SampleData } from "./assets.ts";

/** True when `bytes` start with the FLAC stream marker. */
export function isFlac(bytes: ArrayBuffer): boolean {
  const b = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
  return b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43; // "fLaC"
}

/** Sample rate, channels, bits per sample and length in frames, from STREAMINFO. */
export interface FlacInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  frames: number;
}

class Bits {
  /** Byte position of the next unread byte; `bit` bits of the byte before it remain. */
  pos: number;
  private cache = 0;
  private bit = 0;
  constructor(
    private readonly b: Uint8Array,
    pos: number,
  ) {
    this.pos = pos;
  }
  /** Up to 32 bits, unsigned. */
  read(n: number): number {
    let v = 0;
    while (n > 0) {
      if (this.bit === 0) {
        if (this.pos >= this.b.length) throw new Error("FLAC: unexpected end");
        this.cache = this.b[this.pos++]!;
        this.bit = 8;
      }
      const take = n < this.bit ? n : this.bit;
      const shift = this.bit - take;
      v = v * (1 << take) + ((this.cache >>> shift) & ((1 << take) - 1));
      this.bit -= take;
      n -= take;
    }
    return v;
  }
  signed(n: number): number {
    if (n === 0) return 0;
    const v = this.read(n);
    return v >= 2 ** (n - 1) ? v - 2 ** n : v;
  }
  /** Zeros before the next 1 bit, which is consumed. */
  unary(): number {
    let count = 0;
    for (;;) {
      if (this.bit === 0) {
        if (this.pos >= this.b.length) throw new Error("FLAC: unexpected end");
        this.cache = this.b[this.pos++]!;
        this.bit = 8;
        if (this.cache === 0) {
          count += 8;
          this.bit = 0;
          continue;
        }
      }
      const rest = this.cache & ((1 << this.bit) - 1);
      if (rest === 0) {
        count += this.bit;
        this.bit = 0;
        continue;
      }
      const lead = Math.clz32(rest) - (32 - this.bit);
      count += lead;
      this.bit -= lead + 1;
      return count;
    }
  }
  align(): void {
    this.bit = 0;
  }
}

/** STREAMINFO and where the first frame starts. */
function header(b: Uint8Array): { info: FlacInfo; start: number } {
  if (!isFlac(b.buffer.slice(b.byteOffset, b.byteOffset + 4) as ArrayBuffer))
    throw new Error("FLAC: missing fLaC marker");
  let at = 4;
  let info: FlacInfo | undefined;
  for (;;) {
    if (at + 4 > b.length) throw new Error("FLAC: truncated metadata");
    const last = (b[at]! & 0x80) !== 0;
    const type = b[at]! & 0x7f;
    const size = (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!;
    if (type === 0) {
      const r = new Bits(b, at + 4 + 10);
      const sampleRate = r.read(20);
      const channels = r.read(3) + 1;
      const bitsPerSample = r.read(5) + 1;
      const frames = r.read(4) * 2 ** 32 + r.read(32);
      info = { sampleRate, channels, bitsPerSample, frames };
    }
    at += 4 + size;
    if (last) break;
  }
  if (!info) throw new Error("FLAC: no STREAMINFO");
  return { info, start: at };
}

/** The stream's STREAMINFO without decoding audio. */
export function flacInfo(bytes: ArrayBuffer | Uint8Array): FlacInfo {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return header(b).info;
}

const BLOCK_SIZES = [
  0, 192, 576, 1152, 2304, 4608, -1, -2, 256, 512, 1024, 2048, 4096, 8192,
  16384, 32768,
];
const RATES = [
  0, 88200, 176400, 192000, 8000, 16000, 22050, 24000, 32000, 44100, 48000,
  96000,
];
const SIZES = [0, 8, 12, 0, 16, 20, 24, 32];

/** Rice-coded residual into `out[order..n)`. */
function residual(r: Bits, order: number, n: number, out: Float64Array) {
  const method = r.read(2);
  if (method > 1) throw new Error("FLAC: reserved residual coding");
  const paramBits = method === 0 ? 4 : 5;
  const escape = method === 0 ? 15 : 31;
  const partitionOrder = r.read(4);
  const partitions = 1 << partitionOrder;
  const per = n >> partitionOrder;
  let at = order;
  for (let p = 0; p < partitions; p++) {
    const count = p === 0 ? per - order : per;
    const k = r.read(paramBits);
    if (k === escape) {
      const bits = r.read(5);
      for (let i = 0; i < count; i++) out[at++] = r.signed(bits);
      continue;
    }
    const scale = 2 ** k;
    for (let i = 0; i < count; i++) {
      const v = r.unary() * scale + r.read(k);
      // Zigzag: 0, -1, 1, -2, 2, …
      out[at++] = v % 2 === 0 ? v / 2 : -(v + 1) / 2;
    }
  }
}

/** One subframe of `n` samples at `bits` bits into `out`. */
function subframe(r: Bits, bits: number, n: number, out: Float64Array) {
  if (r.read(1)) throw new Error("FLAC: bad subframe padding");
  const type = r.read(6);
  let wasted = 0;
  if (r.read(1)) wasted = r.unary() + 1;
  bits -= wasted;
  if (type === 0) {
    const v = r.signed(bits);
    out.fill(v, 0, n);
  } else if (type === 1) {
    for (let i = 0; i < n; i++) out[i] = r.signed(bits);
  } else if (type >= 8 && type <= 12) {
    const order = type - 8;
    for (let i = 0; i < order; i++) out[i] = r.signed(bits);
    residual(r, order, n, out);
    // Fixed polynomial predictors.
    for (let i = order; i < n; i++) {
      const a = out[i - 1]!,
        b = out[i - 2]!,
        c = out[i - 3]!,
        d = out[i - 4]!;
      out[i]! +=
        order === 0
          ? 0
          : order === 1
            ? a
            : order === 2
              ? 2 * a - b
              : order === 3
                ? 3 * a - 3 * b + c
                : 4 * a - 6 * b + 4 * c - d;
    }
  } else if (type >= 32) {
    const order = type - 31;
    for (let i = 0; i < order; i++) out[i] = r.signed(bits);
    const precision = r.read(4) + 1;
    if (precision === 16) throw new Error("FLAC: bad LPC precision");
    const shift = r.signed(5);
    if (shift < 0) throw new Error("FLAC: negative LPC shift");
    const coefs: number[] = [];
    for (let i = 0; i < order; i++) coefs.push(r.signed(precision));
    residual(r, order, n, out);
    const div = 2 ** shift;
    for (let i = order; i < n; i++) {
      let sum = 0;
      for (let j = 0; j < order; j++) sum += coefs[j]! * out[i - 1 - j]!;
      out[i]! += Math.floor(sum / div);
    }
  } else throw new Error(`FLAC: reserved subframe type ${type}`);
  if (wasted) for (let i = 0; i < n; i++) out[i]! *= 2 ** wasted;
}

/** Decodes a whole FLAC stream to float PCM in [-1, 1). */
export function decodeFlac(bytes: ArrayBuffer | Uint8Array): SampleData {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const { info, start } = header(b);
  if (info.channels > 2)
    throw new Error(
      `FLAC: ${info.channels} channels (Walzer plays mono or stereo)`,
    );
  const scale = 1 / 2 ** (info.bitsPerSample - 1);
  const out = Array.from(
    { length: info.channels },
    () => new Float32Array(info.frames),
  );
  const work = [new Float64Array(65536), new Float64Array(65536)];
  const r = new Bits(b, start);
  let written = 0;
  while (written < info.frames && r.pos + 2 <= b.length) {
    // Frame header.
    const sync = r.read(14);
    if (sync !== 0x3ffe) throw new Error("FLAC: lost frame sync");
    r.read(2); // reserved, blocking strategy
    const sizeCode = r.read(4);
    const rateCode = r.read(4);
    const assignment = r.read(4);
    const sizeBitsCode = r.read(3);
    r.read(1);
    // The frame or sample number, UTF-8 coded: skip it.
    const first = r.read(8);
    let extra = 0;
    for (let mask = 0x80; first & mask && mask > 1; mask >>= 1) extra++;
    for (let i = 1; i < extra; i++) r.read(8);
    let n = BLOCK_SIZES[sizeCode]!;
    if (n === -1) n = r.read(8) + 1;
    else if (n === -2) n = r.read(16) + 1;
    if (rateCode === 12) r.read(8);
    else if (rateCode === 13 || rateCode === 14) r.read(16);
    void RATES;
    r.read(8); // CRC-8
    const bits = SIZES[sizeBitsCode] || info.bitsPerSample;
    const channels = assignment < 8 ? assignment + 1 : 2;
    if (channels !== info.channels)
      throw new Error("FLAC: channel count changed");
    for (let c = 0; c < channels; c++) {
      // The side channel of a decorrelated pair has one bit more.
      const side =
        (assignment === 8 && c === 1) ||
        (assignment === 9 && c === 0) ||
        (assignment === 10 && c === 1);
      subframe(r, bits + (side ? 1 : 0), n, work[c]!);
    }
    const [a, s] = work as [Float64Array, Float64Array];
    const count = Math.min(n, info.frames - written);
    for (let i = 0; i < count; i++) {
      let left = a[i]!,
        right = channels > 1 ? s[i]! : 0;
      if (assignment === 8) right = left - right;
      else if (assignment === 9) left = left + right;
      else if (assignment === 10) {
        const mid = left * 2 + (right % 2 !== 0 ? 1 : 0);
        left = (mid + right) / 2;
        right = (mid - s[i]!) / 2;
      }
      out[0]![written + i] = left * scale;
      if (channels > 1) out[1]![written + i] = right * scale;
    }
    written += count;
    r.align();
    r.read(16); // CRC-16
  }
  if (written < info.frames) throw new Error("FLAC: stream ends early");
  return {
    sampleRate: info.sampleRate,
    data: out[0]!,
    ...(out[1] ? { right: out[1] } : {}),
  };
}
