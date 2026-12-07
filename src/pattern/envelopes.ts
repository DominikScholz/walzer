// Signals missing from signals.ts (inverted triangles, pointer stand-ins).

import { Pattern, fastcat, signal } from "./pattern.ts";
import { isaw, isaw2, saw, saw2 } from "./signals.ts";

/** Falls during the first half of each cycle and rises during the second (1…0…1). */
export const itri: Pattern<number> = fastcat(isaw, saw);
export const itri2: Pattern<number> = fastcat(isaw2, saw2);

/** Pointer position in the reference's REPL; Walzer has no pointer, so these are 0. */
export const mouseX: Pattern<number> = signal(() => 0);
export const mouseY: Pattern<number> = signal(() => 0);
export const mousex = mouseX;
export const mousey = mouseY;
