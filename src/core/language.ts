// Everything a song can call. The runner (run.ts) puts these names in scope; the library
// (src/index.ts) exports them.

import { chordOf, type Notation } from "./builders.ts";
import { Part, layer } from "./part.ts";

export { song } from "./song.ts";
export { samples } from "./samples.ts";
export { sound, note, degree, chord } from "./part.ts";
export { seq, cat, weight, rest } from "./builders.ts";
export { euclid } from "./notation.ts";
export { sine, saw, tri, square, rand, perlin, curve } from "./signal.ts";

/**
 * Several parts as one track: `stack(kick, sub)`. With notation items instead, the
 * items at the same time, like "[a, b]": `note(stack("c3", "e3", "g3"))`.
 */
export function stack(...parts: Part[]): Part;
export function stack(...items: unknown[]): Notation;
export function stack(...items: unknown[]): Part | Notation {
  return items.some((item) => item instanceof Part)
    ? layer(...(items as Part[]))
    : chordOf(...items);
}
