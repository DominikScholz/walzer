// Signals: values that change over the song, read at the moment a note starts.
//
//   .lpf(sine.slow(8).range(400, 2000))    a filter that opens and closes over 8 bars
//   .pan(rand.range(0.3, 0.7))             a new position for every note
//
// A signal is a function of the time in bars (and of the song's seed, for the random
// ones). It is immutable: every method returns a new signal.

import { randAt, smoothNoiseAt, streamSeed } from "./seeded.ts";

export class Signal {
  constructor(private readonly read: (bar: number, seed: number) => number) {}

  /** The value at `bar` (a time in bars) for a song with this seed. */
  at(bar: number, seed = 0): number {
    return this.read(bar, seed);
  }
  /** One round takes `bars` times as long. */
  slow(bars: number): Signal {
    positive(bars, "slow()");
    return new Signal((t, s) => this.read(t / bars, s));
  }
  /** `times` rounds per bar. */
  fast(times: number): Signal {
    positive(times, "fast()");
    return new Signal((t, s) => this.read(t * times, s));
  }
  /** Starts `bars` later (earlier when negative). */
  shift(bars: number): Signal {
    finite(bars, "shift()");
    return new Signal((t, s) => this.read(t - bars, s));
  }
  /** Scales 0…1 to `low`…`high`. */
  range(low: number, high: number): Signal {
    finite(low, "range()");
    finite(high, "range()");
    return new Signal((t, s) => low + this.read(t, s) * (high - low));
  }
  /** Scales 0…1 to `low`…`high` in equal ratios, as pitch and cutoff are heard. */
  exp(low: number, high: number): Signal {
    if (!(low > 0 && high > 0))
      throw new Error("exp() needs two numbers above 0.");
    return new Signal((t, s) => low * (high / low) ** this.read(t, s));
  }
  /** Changes every value with a function. */
  map(change: (value: number) => number): Signal {
    if (typeof change !== "function")
      throw new Error("map() needs a function.");
    return new Signal((t, s) => Number(change(this.read(t, s))));
  }
  /** Another stream of a random signal: `rand.seed(1)` and `rand.seed(2)` are unrelated. */
  seed(key: number): Signal {
    finite(key, "seed()");
    return new Signal((t, s) => this.read(t, streamSeed(s, key)));
  }
}

function finite(value: number, what: string) {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error(`${what} needs a number.`);
}
function positive(value: number, what: string) {
  if (typeof value !== "number" || !(value > 0) || !Number.isFinite(value))
    throw new Error(`${what} needs a number above 0.`);
}

const phase = (t: number) => t - Math.floor(t);

/** Rises from 0 to 1 over a bar, then starts again. */
export const saw = new Signal((t) => phase(t));
/** A sine wave between 0 and 1, one round per bar, starting in the middle and rising. */
export const sine = new Signal((t) => 0.5 + 0.5 * Math.sin(2 * Math.PI * t));
/** Rises from 0 to 1 over half a bar and falls back over the other half. */
export const tri = new Signal((t) => 1 - Math.abs(2 * phase(t) - 1));
/** 0 for the first half of a bar, 1 for the second. */
export const square = new Signal((t) => (phase(t) < 0.5 ? 0 : 1));
/** A new random number between 0 and 1 at every moment, fixed by the song's seed. */
export const rand = new Signal((t, s) => randAt(t, s));
/** Smooth random movement between 0 and 1: a new level every bar, eased between them. */
export const perlin = new Signal((t, s) => smoothNoiseAt(t, s));

/** A smooth curve through the given points, one per bar; the first and last hold. */
export function curve(points: readonly number[]): Signal {
  if (
    !Array.isArray(points) ||
    points.length < 2 ||
    points.length > 1024 ||
    !points.every((p) => typeof p === "number" && Number.isFinite(p))
  )
    throw new Error("curve() needs a list of 2 to 1024 numbers.");
  const values = [...points];
  return new Signal((t) => {
    const position = Math.max(0, Math.min(values.length - 1, t));
    const i = Math.min(values.length - 2, Math.floor(position));
    const x = position - i;
    const ease = x * x * x * (x * (x * 6 - 15) + 10);
    return values[i]! + (values[i + 1]! - values[i]!) * ease;
  });
}
