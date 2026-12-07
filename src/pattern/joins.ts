// Extra ways of flattening a pattern of patterns, used by the `reset`/`restart`
// operator variants and by `pickReset`/`pickRestart`.

import { Hap, Pattern, TimeSpan, focusSpan } from "./pattern.ts";

/**
 * Flattens a pattern of patterns so that each inner pattern starts again at the onset
 * of its outer event: from the start of its current cycle (`restart = false`, "reset")
 * or from cycle 0 (`restart = true`). Wholes are where outer and inner wholes overlap.
 */
export function resetJoin<T>(
  pat: Pattern<Pattern<T>>,
  restart: boolean,
): Pattern<T> {
  return new Pattern<T>((state) => {
    const out: Hap<T>[] = [];
    for (const outer of pat.query(state)) {
      if (!outer.whole) continue;
      const onset = outer.whole.begin;
      const shift = restart ? onset : onset.sub(onset.sam());
      const inner = outer.value
        .withQueryTime((t) => t.sub(shift))
        .withHapTime((t) => t.add(shift));
      for (const hap of inner.query(state.setSpan(outer.part))) {
        let whole: TimeSpan | undefined;
        if (hap.whole) {
          whole = hap.whole.intersection(outer.whole);
          if (!whole) continue;
        }
        const part = hap.part.intersection(outer.part);
        if (!part) continue;
        out.push(new Hap(whole, part, hap.value, hap.combineContext(outer)));
      }
    }
    return out;
  });
}

/**
 * Like `squeezeJoin` (a cycle of each inner pattern is fitted into its outer event), but
 * inner wholes are kept as they are instead of being cut to the outer event. The reference's
 * `shuffle` and `scramble` behave this way: a slice of a longer event keeps the event's
 * full (stretched) whole.
 */
export function squeezeJoinWholes<T>(pat: Pattern<Pattern<T>>): Pattern<T> {
  return new Pattern<T>((state) => {
    const out: Hap<T>[] = [];
    for (const outer of pat.query(state)) {
      if (!outer.whole) continue;
      const { begin, end } = outer.whole;
      const inner = focusSpan(outer.value, begin, end);
      for (const hap of inner.query(state.setSpan(outer.part))) {
        const part = outer.part.intersection(hap.part);
        if (!part) continue;
        out.push(
          new Hap(hap.whole, part, hap.value, hap.combineContext(outer)),
        );
      }
    }
    return out;
  });
}
