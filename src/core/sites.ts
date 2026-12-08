// Where the strings of a song were written, so the editor can light up the step that is
// sounding. The runner (run.ts) reports every string literal as the song's code reaches
// it; a function that reads a string as notation then asks where it came from. Outside the
// runner (a song imported as a module) nothing is tracked and nothing is lit.

/** `length` characters at `at` in a notation string were written at `from` in the code. */
export interface Segment {
  at: number;
  length: number;
  from: number;
}

/** A notation string and where its characters were written. */
export interface Source {
  text: string;
  segments: readonly Segment[];
}

let seen: Map<string, number> | undefined;

/** Runs `run` while string literals are tracked. */
export function trackingSites<T>(run: () => T): T {
  const outer = seen;
  seen = new Map();
  try {
    return run();
  } finally {
    seen = outer;
  }
}

/** Notes that the literal `text` was written at offset `from`; returns the text. */
export function markSite(text: string, from: number): string {
  seen?.set(text, from);
  return text;
}

/** Where the most recently reached literal with this text was written. */
export function siteOf(text: string): number | undefined {
  return seen?.get(text);
}

/** A string as a source, with its site when the runner knows it. */
export function sourceOf(text: string): Source {
  const from = siteOf(text);
  return {
    text,
    segments: from === undefined ? [] : [{ at: 0, length: text.length, from }],
  };
}

/** The code range of `length` characters at `at` of a source, if it was written as such. */
export function rangeIn(
  source: Source,
  at: number,
  length: number,
): [number, number] | undefined {
  const segment = source.segments.find(
    (s) => at >= s.at && at + length <= s.at + s.length,
  );
  if (!segment) return undefined;
  const from = segment.from + at - segment.at;
  return [from, from + length];
}
