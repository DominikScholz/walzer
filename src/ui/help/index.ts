// The editor's help, loaded on first use (the editor imports it lazily, so the pattern
// library and the sound catalog stay out of the first page load):
//
// - names: one line for every function, method and control;
// - strings: what the mini-notation token under the pointer means, read by where the
//   string is used (`s`, `note`, `n` with `.scale()`, `chord`, `struct`, `during`, …), and
//   a step grid of what each cycle plays, queried from the real pattern engine;
// - completions: functions, methods, controls with aliases, sounds with their source,
//   banks, scales, chord symbols and voicing dictionaries.

import type { Completion } from "@codemirror/autocomplete";
import {
  CONTROLS,
  canonicalControl,
  controlNames,
} from "../../pattern/controls.ts";
import { mini } from "../../pattern/mini.ts";
import {
  chordNotes,
  getScale,
  parseChordSymbol,
  scaleDegree,
  scaleNames,
  voiceChordSymbol,
  voicingDictionaries,
  type VoicingMode,
} from "../../pattern/harmony.ts";
import { midiToFreq, midiToNoteName, parsePitch } from "../../pattern/notes.ts";
import { CHORD_SYMBOLS, VOICING_STYLE_HELP } from "../../pattern/voicings.ts";
import {
  SYNTH_PRESETS,
  SampleRegistry,
  bankNames,
  describeSound,
  findBank,
  gatedMessage,
  optInsOf,
  soundCatalog,
  type GatedPack,
  type SoundAvailability,
} from "../../score/samples.ts";
import { miniTokens, bracketAt, type MiniToken } from "../mini-tokens.ts";
import { FUNCTIONS, IGNORED, type FunctionHelp } from "./functions.ts";
import { CONTROL_HELP, type ControlHelp } from "./controls.ts";
import { CORE, EXPERIMENTAL } from "./core.ts";

export { FUNCTIONS, CONTROL_HELP };

let optInSource = "",
  lastOptIns = new Set<GatedPack>();
/**
 * The opt-in packs the document loads (Dirt-Samples, the drum machines pack): their names
 * are offered and explained as playable only then. Cached for the last document.
 */
export function documentOptIns(source: string): ReadonlySet<GatedPack> {
  if (source !== optInSource) {
    optInSource = source;
    lastOptIns = optInsOf(source);
  }
  return lastOptIns;
}

/* ---------- Names ---------- */

const functionsByName = new Map<string, FunctionHelp>();
for (const f of FUNCTIONS)
  for (const name of [f.name, ...f.aliases])
    if (!functionsByName.has(name)) functionsByName.set(name, f);
const controlsByName = new Map<string, ControlHelp>(
  CONTROL_HELP.map((c) => [c.name, c]),
);
const ignored = new Set(IGNORED);

/** The help of a control name or alias: its row and the canonical name. */
export function controlHelp(name: string) {
  const canonical = canonicalControl(name) ?? name;
  const help = controlsByName.get(canonical);
  return help && { help, canonical };
}

export function functionHelp(name: string): FunctionHelp | undefined {
  return functionsByName.get(name);
}

/** A function is core when any of its names is in CORE. */
const coreFunction = (f: FunctionHelp) =>
  [f.name, ...f.aliases].some((n) => CORE.has(n));

/** A control is core when its canonical name or any alias is in CORE. */
const coreControl = (canonical: string) =>
  [canonical, ...(CONTROLS.get(canonical)?.aliases ?? [])].some((n) =>
    CORE.has(n),
  );

/** Whether a function or control name is outside the core (tagged experimental). */
export function isExperimental(name: string): boolean {
  const f = functionsByName.get(name);
  if (f) return !coreFunction(f);
  const c = controlHelp(name);
  return c ? !coreControl(c.canonical) : false;
}

const tagged = (info: string, core: boolean) =>
  core ? info : `${info} ${EXPERIMENTAL}`;

const aliasLine = (name: string, main: string, aliases: readonly string[]) => {
  const others = [main, ...aliases].filter((a) => a !== name);
  if (!others.length) return [];
  return [
    name === main
      ? `Also written ${others.join(", ")}.`
      : `Same as ${main}${others.length > 1 ? ` (also ${others.filter((a) => a !== main).join(", ")})` : ""}.`,
  ];
};

/** Wraps a control's example value as an argument: `"bd sd"` stays, `Hz` becomes (Hz). */
const controlArgs = (value: string) => (value ? `(${value})` : "()");

/**
 * Hover lines for a name: `signature  explanation` first, then aliases. `member` is true
 * after a dot (`.fast`).
 */
export function nameHelp(
  name: string,
  options: { member?: boolean } = {},
): string[] | undefined {
  const f = functionsByName.get(name);
  // After a dot, a name that is only a function's alias but also a control is the control:
  // `.density(0.2)` sets the crackle rate, `density(2, pattern)` is `fast`.
  const control = options.member && name !== f?.name && controlHelp(name);
  if (f && !control) {
    const lead =
      f.form === "value"
        ? name
        : f.form === "global" || (!options.member && f.form !== "method")
          ? `${name}${f.args}`
          : `.${name}${f.args}`;
    return [
      `${lead}  ${f.info}`,
      ...aliasLine(name, f.name, f.aliases),
      ...(coreFunction(f) ? [] : [EXPERIMENTAL]),
    ];
  }
  const c = controlHelp(name);
  if (c) {
    const spec = CONTROLS.get(c.canonical);
    const lead = `${options.member ? "." : ""}${name}${controlArgs(c.help.value)}`;
    return [
      `${lead}  ${c.help.info}`,
      ...aliasLine(name, c.canonical, spec?.aliases ?? []),
      ...(coreControl(c.canonical) ? [] : [EXPERIMENTAL]),
    ];
  }
  if (ignored.has(name))
    return [
      `${options.member ? "." : ""}${name}  Visuals, MIDI or other output Walzer does not produce: accepted so pasted code runs, and ignored.`,
    ];
}

/* ---------- Notes and sounds ---------- */

const hz = (midi: number) => `${midiToFreq(midi).toFixed(2)} Hz`;
const noteName = (midi: number) =>
  Number.isInteger(midi) ? midiToNoteName(midi) : `MIDI ${midi}`;

const QUALITY: Record<string, string> = {
  "": "major",
  M: "major",
  maj: "major",
  major: "major",
  m: "minor",
  min: "minor",
  minor: "minor",
  "-": "minor",
  "7": "dominant seventh",
  "^7": "major seventh",
  M7: "major seventh",
  maj7: "major seventh",
  m7: "minor seventh",
  "-7": "minor seventh",
  o: "diminished",
  dim: "diminished",
  o7: "diminished seventh",
  h7: "half-diminished seventh",
  m7b5: "half-diminished seventh",
  aug: "augmented",
  "+": "augmented",
  sus: "suspended fourth",
  sus4: "suspended fourth",
  sus2: "suspended second",
  "6": "sixth",
  m6: "minor sixth",
  "9": "dominant ninth",
  m9: "minor ninth",
  "^9": "major ninth",
  add9: "added ninth",
  "11": "eleventh",
  "13": "thirteenth",
};

const AVAILABILITY: Record<SoundAvailability, string> = {
  synth: "Synthesized as it plays; no sample file.",
  bundled: "Bundled with Walzer: plays offline and may ship in apps and games.",
  "on-demand": "Fetched when a track uses it, and free to reuse.",
  runtime:
    "Fetched from GitHub at runtime because the song loads its pack with samples(). The pack has no verified license, so Walzer never bundles it, does not write it to its sample cache and requests it with no-store: do not ship it.",
};

/**
 * The engine's wave behind a synth sound (`saw` → sawtooth), and whether the name is a
 * preset that plays that wave with settings of its own; undefined for samples.
 */
export function soundWave(name: string) {
  const resolved = new SampleRegistry().resolve(name);
  return resolved.kind === "synth"
    ? { wave: resolved.wave as string, preset: name in SYNTH_PRESETS }
    : undefined;
}

function soundLines(
  atom: string,
  chain: ChainInfo,
  optIns: ReadonlySet<GatedPack>,
): string[] {
  const [name = "", index, gain] = atom.split(":");
  const n =
    index !== undefined && index !== ""
      ? Number(index)
      : typeof chain.n === "number"
        ? chain.n
        : undefined;
  const bank = typeof chain.bank === "string" ? chain.bank : undefined;
  const sound = describeSound(
    name,
    {
      ...(n !== undefined && Number.isFinite(n) ? { n } : {}),
      ...(bank ? { bank } : {}),
    },
    optIns,
  );
  if (sound?.optIn)
    return [
      gatedMessage(
        bank ? `bank "${bank}" (${bank}_${name})` : `"${name}"`,
        sound.optIn,
      ),
      `Until then it ${bank ? "is left out" : "plays as a sine"}. License: ${sound.license}.`,
    ];
  if (!sound)
    return [
      `"${name}" is not a sound Walzer knows${bank ? ` in bank ${bank}` : ""}; it plays as a sine, unless samples() loads it.`,
    ];
  const lines = [`Sound "${name}": ${sound.what}.`];
  if (index !== undefined)
    lines.push(
      `:${index} picks sample ${index} of the set, counting from 0 and wrapping round.`,
    );
  if (gain !== undefined) lines.push(`:${gain} sets the gain to ${gain}.`);
  lines.push(AVAILABILITY[sound.availability]);
  const origin = [
    sound.license && `License: ${sound.license}`,
    sound.url &&
      (sound.url.startsWith("audio/")
        ? `File: ${sound.url}${sound.seconds ? ` (${sound.seconds.toFixed(2)} s)` : ""}`
        : `From: ${sound.url
            .replace(/^https?:\/\//, "")
            .split("/")
            .slice(0, 3)
            .join("/")}`),
  ].filter(Boolean);
  if (origin.length) lines.push(origin.join(" · "));
  return lines;
}

function noteLines(atom: string): string[] {
  const [value = "", extra] = atom.split(":");
  const number = Number(value);
  const lines: string[] = [];
  if (value !== "" && Number.isFinite(number))
    lines.push(`MIDI note ${value}: ${noteName(number)}, ${hz(number)}.`);
  else {
    const pitch = parsePitch(value);
    if (!pitch)
      return [
        `"${value}" is not a note: write a letter, # or b, and an octave (c4, eb3), or a MIDI number.`,
      ];
    lines.push(
      `Note ${value}: MIDI ${pitch.midi}, ${hz(pitch.midi)}${pitch.hasOctave ? "" : " (octave 3 when none is written)"}.`,
    );
  }
  if (extra !== undefined) lines.push(`:${extra} also sets n to ${extra}.`);
  return lines;
}

function chordLines(atom: string, chain: ChainInfo): string[] {
  const chord = parseChordSymbol(atom);
  if (!chord)
    return [
      `"${atom}" is not a chord symbol: a root and a quality, such as C, Am7, F#^7, Bb-7b5 or D/F#.`,
    ];
  let notes: number[];
  try {
    notes = chordNotes(atom);
  } catch {
    return [
      `"${chord.quality}" is not a chord quality Walzer knows (try m, 7, ^7, m7, o, h7, sus, 9).`,
    ];
  }
  const quality = QUALITY[chord.quality] ?? chord.quality;
  const lines = [
    `Chord ${atom}: ${chord.root} ${quality}${chord.bass ? ` over ${chord.bass.name}` : ""}, ${notes.map(noteName).join(" ")} in root position.`,
  ];
  const dictionary =
    typeof chain.dictionary === "string" ? chain.dictionary : "ireal";
  const anchorText = typeof chain.anchor === "string" ? chain.anchor : "c5";
  const anchor =
    typeof chain.anchor === "number"
      ? chain.anchor
      : (parsePitch(anchorText, 3)?.midi ?? 72);
  const mode = (
    typeof chain.mode === "string" ? chain.mode.split(":")[0] : "below"
  ) as VoicingMode;
  const voiced = voiceChordSymbol(atom, { dictionary, anchor, mode });
  if (voiced?.length)
    lines.push(
      `With .voicing() (${dictionary}, ${mode} ${typeof chain.anchor === "number" ? noteName(anchor) : anchorText}): ${voiced.map(noteName).join(" ")}.`,
    );
  else if (chain.voicing)
    lines.push(
      `"${dictionary}" is not a voicing dictionary; use ${voicingDictionaries.join(", ")}.`,
    );
  return lines;
}

function scaleLines(atom: string): string[] {
  const scale = getScale(atom);
  if (!scale)
    return [
      `"${atom}" is not a scale: write a root and a name, such as C:major, D4:dorian or A:minor:pentatonic.`,
    ];
  const notes = scale.intervals.map((_, i) =>
    midiToNoteName(scaleDegree(scale, i).midi),
  );
  return [
    `Scale ${atom}: ${notes.join(" ")}. n() numbers count steps along it from 0, the root; ${scale.intervals.length} is the root an octave up.`,
  ];
}

function degreeLines(atom: string, chain: ChainInfo): string[] {
  const value = Number(atom.split(":")[0]);
  if (chain.chord)
    return [
      `Chord note ${atom}: counted from 0, the lowest note of the voiced chord sounding at that moment; past the top note the numbers go on an octave higher.`,
    ];
  if (typeof chain.scale === "string") {
    const scale = getScale(chain.scale);
    if (scale && Number.isFinite(value)) {
      const midi = scaleDegree(scale, value).midi;
      return [
        `Scale degree ${atom} of ${chain.scale}: ${noteName(midi)} (MIDI ${midi}). 0 is the root; ${scale.intervals.length} is an octave up.`,
      ];
    }
  }
  return [
    Number.isFinite(value)
      ? `n ${atom}: which sample of the sound plays (bd:${atom}), counting from 0. Add .scale("C:major") to make it a scale degree, or .chord() a chord note.`
      : `n takes numbers; "${atom}" is not one.`,
  ];
}

const TRUE = /^(1|true|t|x|yes)$/i,
  FALSE = /^(0|false|f|no)$/i;

/** Uses whose strings are true/false steps. */
const BOOLEAN_USES = new Set([
  "struct",
  "mask",
  "when",
  "keepif",
  "reset",
  "restart",
  "invert",
  "inv",
]);

function booleanLines(atom: string, use: string): string[] {
  const on = TRUE.test(atom) || (!FALSE.test(atom) && atom !== "");
  if (use === "mask")
    return [
      on
        ? `${atom}: the pattern plays in this step.`
        : `${atom}: the pattern is silent in this step.`,
    ];
  if (use === "struct")
    return [
      on
        ? `${atom}: an event starts here, playing what the pattern holds at this moment.`
        : `${atom}: nothing starts here.`,
    ];
  return [on ? `${atom}: true in this step.` : `${atom}: false in this step.`];
}

function duringLines(atom: string): string[] {
  const m = /^(\d+(?:\.\d+)?|\.\d+)-(\d+(?:\.\d+)?|\.\d+)$/.exec(atom);
  if (!m)
    return [`during() windows are start-end in bars, such as "0-8 16-24".`];
  const from = Number(m[1]),
    to = Number(m[2]);
  return [
    `Bars ${from}–${to}: the track plays from the start of bar ${from + 1} to the end of bar ${to} of the loop (counted from 0 in the code, end excluded). Drag the clip in the timeline to change it.`,
  ];
}

/* ---------- Strings: tokens and values ---------- */

/** Literal arguments of the calls on the string's chain: `scale`, `bank`, `anchor`, … */
export type ChainInfo = Record<string, unknown>;

export interface StringUse {
  /** The function, method or control the string is an argument of; "" when unknown. */
  use: string;
  /** Which argument it is (0 for the first). */
  arg?: number;
  /** Literal arguments of the other calls on the same chain, by canonical name. */
  chain?: ChainInfo;
  /** Inside an arrange() section. */
  section?: boolean;
  /** Opt-in packs the document loads (`documentOptIns`). */
  optIns?: ReadonlySet<GatedPack>;
}

/** Canonical form of the use: control aliases resolve (`lpf` → `cutoff`, `sound` → `s`). */
function kindOf(use: string): string {
  if (use === "dict") return "dictionary";
  if (use === "chord" || use === "rootNotes") return "chord";
  if (use === "scale") return "scale";
  const canonical = canonicalControl(use);
  return canonical ?? use;
}

/** What one value (atom) of a pattern string means where it is used. */
export function valueLines(atom: string, context: StringUse): string[] {
  const chain = context.chain ?? {};
  const kind = kindOf(context.use);
  switch (kind) {
    case "s":
      return soundLines(atom, chain, context.optIns ?? new Set());
    case "note":
      return noteLines(atom);
    case "anchor":
      return noteLines(atom).map((l) =>
        l.replace(/^/, "Anchor: voicings stay close to this note. "),
      );
    case "n":
      return degreeLines(atom, chain);
    case "chord":
      return chordLines(atom, chain);
    case "scale":
      return scaleLines(atom);
    case "freq": {
      const f = Number(atom);
      if (!(f > 0)) return [`freq takes a frequency in hertz.`];
      const midi = 69 + 12 * Math.log2(f / 440);
      return [
        `${atom} Hz: about ${midiToNoteName(midi)} (MIDI ${midi.toFixed(2)}).`,
      ];
    }
    case "bank": {
      const bank = findBank(atom);
      if (bank && !context.optIns?.has("machines"))
        return [
          gatedMessage(`bank "${bank.name}"`, "machines"),
          "Until then its sounds are left out.",
        ];
      return bank
        ? [
            `Drum machine ${bank.name} (drum machines pack): ${bank.sounds.length} sounds (${bank.sounds.slice(0, 8).join(", ")}${bank.sounds.length > 8 ? ", …" : ""}).`,
            AVAILABILITY.runtime,
          ]
        : [
            `"${atom}" is not a drum machine bank Walzer knows; a bank names sounds of a sample map, such as one loaded with samples().`,
          ];
    }
    case "dictionary":
      return voicingDictionaries.includes(atom)
        ? [
            `Voicing dictionary ${atom}: ${VOICING_STYLE_HELP[atom]}. .voicing() builds these shapes from any chord's tones.`,
          ]
        : [
            `"${atom}" is not a voicing dictionary; use ${voicingDictionaries.join(", ")}.`,
          ];
    case "mode": {
      const [mode = "", anchor] = atom.split(":");
      const modes: Record<string, string> = {
        below: "the top note at or below the anchor (the default)",
        above: "the bottom note at or above the anchor",
        duck: "like below, leaving out the anchor note itself",
        root: "the chord's root (or slash bass) at or below the anchor, the rest above it",
      };
      return modes[mode]
        ? [
            `Voicing mode ${mode}: ${modes[mode]}.${anchor ? ` :${anchor} sets the anchor.` : ""}`,
          ]
        : [`Voicing modes are below, above, duck and root.`];
    }
    case "arp":
      return [
        `Chord note ${atom}: counted from 0, the lowest note of each chord, wrapping round.`,
      ];
    case "vowel":
      return [
        `Vowel ${atom}: the formant filter makes the sound say "${atom}".`,
      ];
    case "during":
      return duringLines(atom);
  }
  if (BOOLEAN_USES.has(kind)) return booleanLines(atom, kind);
  const control = controlHelp(kind);
  if (control) {
    const spec = CONTROLS.get(control.canonical);
    const parts = atom.split(":");
    if (parts.length > 1 && spec?.split.length)
      return [
        `${atom}: sets ${parts
          .slice(0, spec.split.length)
          .map((p, i) => `${spec.split[i]} ${p}`)
          .join(", ")}.`,
      ];
    return [
      `${control.canonical} ${atom}${/^[-\d.]+$/.test(atom) && /^(Hz|seconds|semitones|dB|cycles|octaves)$/.test(control.help.value) ? ` ${control.help.value === "seconds" ? "s" : control.help.value}` : ""}: ${control.help.info}`,
    ];
  }
  const f = functionsByName.get(kind);
  if (f) {
    const names = f.args
      .replace(/^\(|\)$/g, "")
      .split(",")
      .map((a) => a.trim());
    const arg = names[context.arg ?? 0];
    const label =
      arg && /^[a-z][\w ]*$/i.test(arg)
        ? `the ${arg} of ${kind}()`
        : `an argument of ${kind}()`;
    return [`${atom}: ${label}, changing as this pattern does.`];
  }
  const number = Number(atom);
  if (atom !== "" && Number.isFinite(number)) return [`The number ${atom}.`];
  return [`The value "${atom}".`];
}

/** The euclid arguments around `offset`, when it is inside `(…)`. */
function euclidAround(body: string, offset: number) {
  let depth = 0;
  for (let i = offset; i >= 0; i--) {
    if (body[i] === ")" && i !== offset) depth++;
    else if (body[i] === "(") {
      if (depth === 0) {
        const text = bracketAt(body, i);
        return text && { from: i, text };
      }
      depth--;
    }
  }
}

/** Whether `at` lies inside `<…>` (weights there count cycles). */
function insideAlternation(tokens: MiniToken[], at: number) {
  const stack: string[] = [];
  for (const t of tokens) {
    if (t.from >= at) break;
    if (t.type === "open") stack.push(t.text);
    else if (t.type === "close") stack.pop();
  }
  return stack.at(-1) === "<";
}

function euclidLine(text: string) {
  const args = text
    .slice(1, -1)
    .split(/,(?![^<[{]*[>\]}])/)
    .map((a) => a.trim());
  const [pulses, steps, rotation] = args;
  return `${text}  Euclidean rhythm: ${pulses} hit${pulses === "1" ? "" : "s"} spread as evenly as possible over ${steps} steps${rotation ? `, rotated by ${rotation}` : ""}. Each argument may be a pattern ("<3 5>").`;
}

/** Explains the token at `offset` of a mini-notation string. */
export function tokenLines(
  body: string,
  offset: number,
  context: StringUse,
): string[] {
  const tokens = miniTokens(body);
  const token = tokens.find((t) => offset >= t.from && offset < t.to);
  if (!token) return [];
  const euclid = euclidAround(body, token.from);
  if (token.type === "euclid" || (euclid && token.type === "atom"))
    return euclid ? [euclidLine(euclid.text)] : [];
  const factor = (t: MiniToken) =>
    t.text.slice(1) || bracketAt(body, t.to) || "?";
  switch (token.type) {
    case "open":
    case "close": {
      const pair = {
        "[": "[ … ]",
        "]": "[ … ]",
        "<": "< … >",
        ">": "< … >",
        "{": "{ … }",
        "}": "{ … }",
      }[token.text]!;
      if (pair === "[ … ]")
        return [
          `${pair}  Group: the steps inside share one step of the sequence around them.`,
        ];
      if (pair === "< … >")
        return [
          `${pair}  Alternate: one step per cycle, taking turns: "<a b>" plays a in one cycle and b in the next.`,
        ];
      // `%n` follows the closing brace.
      let close = token.to;
      if (token.text === "{") {
        const group = bracketAt(body, token.from);
        close = group ? token.from + group.length : body.length;
      }
      const after = body.slice(close);
      const steps = after.startsWith("%")
        ? (/^%(-?[\d.]+)/.exec(after)?.[1] ?? bracketAt(after, 1))
        : undefined;
      return [
        `${pair}  Polymeter: the layers (separated by ",") all step at the rate of ${steps ? `${steps} steps per cycle` : "the first layer"}, so layers of other lengths drift against it.`,
      ];
    }
    case "layer":
      return [",  Layer: the parts on either side play at the same time."];
    case "choice":
      return [
        "|  Random choice: each cycle one of the alternatives plays (seeded, so the song repeats).",
      ];
    case "group":
      return ['.  Separates groups: "a b . c d e" is "[a b] [c d e]".'];
    case "range":
      return ['..  Range: "0 .. 3" plays 0 1 2 3 as separate steps.'];
    case "elongate":
      return ["_  Holds the step before it for one more step."];
    case "rest":
      return [`${token.text}  Rest: silence for one step.`];
    case "replicate": {
      const n = token.text.slice(1);
      return [
        n
          ? `!${n}  Repeats the step ${n} times in all, each copy its own step.`
          : "!  Repeats the step before it once more, as its own step.",
      ];
    }
    case "weight": {
      const n = token.text.slice(1) || "2";
      return [
        `@${n}  Weight: this step lasts ${n} units instead of 1${insideAlternation(tokens, token.from) ? ` (inside < > that is ${n} cycles)` : ""}.`,
      ];
    }
    case "degrade": {
      const p = token.text.slice(1);
      return [
        p
          ? `?${p}  Leaves the event out at random, with probability ${p} (seeded).`
          : "?  Leaves the event out at random, half of the time (seeded).",
      ];
    }
    case "fast": {
      const n = factor(token);
      return [
        n.startsWith("<") || n.startsWith("[")
          ? `*${n}  Faster by a pattern: plays ${n} times in its step, the factor changing as that pattern does.`
          : `*${n}  Faster: plays ${n} times within its step.`,
      ];
    }
    case "slow": {
      const n = factor(token);
      return [
        n.startsWith("<") || n.startsWith("[")
          ? `/${n}  Slower by a pattern: one pass takes ${n} steps, changing as that pattern does.`
          : `/${n}  Slower: one pass takes ${n} steps (inside < >, ${n} cycles).`,
      ];
    }
    case "steps":
      return [
        `%${factor(token)}  Steps per cycle of the polymeter { } before it.`,
      ];
    case "atom": {
      if (token.text.endsWith(":"))
        return [
          `${token.text}  The colon joins this value with the pattern after it: ${token.text}<1 2> plays ${token.text}1, then ${token.text}2.`,
        ];
      return valueLines(token.text, context);
    }
  }
  return [];
}

/* ---------- Step grid ---------- */

export interface GridCell {
  /** What the cell shows: the value, or the note it stands for. */
  label: string;
  /** The value as written, when the label differs. */
  value: string;
  off: boolean;
  from: number;
  to: number;
  continued: boolean;
}
export interface GridRow {
  /** First cycle shown in the row, and how many cycles it spans. */
  start: number;
  span: number;
  lanes: GridCell[][];
}
export interface Grid {
  rows: GridRow[];
  period?: number;
  /** A note under the grid ("Degrees shown as notes in C:minor."). */
  note?: string;
}

const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;

/** How a value is shown in the grid where the string is used. */
function display(value: unknown, context: StringUse): string {
  const text = String(value);
  const kind = kindOf(context.use);
  const chain = context.chain ?? {};
  try {
    if ((kind === "note" || kind === "anchor") && /^-?\d+(\.\d+)?$/.test(text))
      return noteName(Number(text));
    if (kind === "n" && !chain.chord && typeof chain.scale === "string") {
      const scale = getScale(chain.scale);
      const degree = Number(text.split(":")[0]);
      if (scale && Number.isFinite(degree))
        return noteName(scaleDegree(scale, degree).midi);
    }
  } catch {
    // Shown as written.
  }
  return text;
}

/**
 * What a pattern string plays, from the pattern engine: one row per cycle (at most 8), or,
 * when steps last longer than a cycle or the pattern repeats after more than 8 cycles, one
 * timeline row over the whole repeat. Throws the parser's error for invalid strings.
 */
export function patternGrid(
  text: string,
  context: StringUse = { use: "" },
): Grid {
  const pattern = mini(text);
  const kind = kindOf(context.use);
  const query = (from: number, to: number) =>
    pattern
      .queryArc(from, to)
      .filter((hap) => hap.whole)
      .map((hap) => ({
        start: hap.whole!.begin.valueOf(),
        end: hap.whole!.end.valueOf(),
        partStart: hap.part.begin.valueOf(),
        partEnd: hap.part.end.valueOf(),
        value: hap.value as unknown,
      }));
  const sample = 64,
    signatures: string[] = [];
  let long = false;
  for (let cycle = 0; cycle < sample; cycle++) {
    const haps = query(cycle, cycle + 1);
    long ||= haps.some((h) => h.end - h.start > 1 + 1e-9);
    signatures.push(
      haps
        .map(
          (h) =>
            `${round(h.start - cycle)}:${round(h.end - h.start)}:${String(h.value)}`,
        )
        .sort()
        .join("|"),
    );
  }
  let period: number | undefined;
  for (let p = 1; p <= sample / 2 && period === undefined; p++)
    if (signatures.every((s, k) => k < p || s === signatures[k - p]))
      period = p;
  const timeline = long || (period ?? 9) > 8;
  const span = timeline ? Math.min(period ?? 16, 32) : 1;
  const count = timeline ? 1 : Math.min(period ?? 4, 8);
  const rows: GridRow[] = [];
  for (let r = 0; r < count; r++) {
    const start = r * span,
      lanes: GridCell[][] = [];
    const seen = new Set<string>();
    for (const hap of query(start, start + span)) {
      // A long event split at cycle boundaries is drawn once.
      const key = `${hap.start}:${hap.end}:${String(hap.value)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const from = (Math.max(hap.start, start) - start) / span,
        to = (Math.min(hap.end, start + span) - start) / span;
      if (to - from < 1e-9) continue;
      const value = String(hap.value);
      const label = display(hap.value, context);
      const cell: GridCell = {
        label,
        value,
        off: BOOLEAN_USES.has(kind) && (FALSE.test(value) || value === ""),
        from,
        to,
        continued: hap.start < start - 1e-9,
      };
      const lane = lanes.find((l) => l.at(-1)!.to <= from + 1e-9);
      if (lane) lane.push(cell);
      else if (lanes.length < 6) lanes.push([cell]);
    }
    rows.push({ start, span, lanes });
  }
  const chain = context.chain ?? {};
  const note =
    kind === "n" && !chain.chord && typeof chain.scale === "string"
      ? `Degrees shown as notes in ${chain.scale}.`
      : kind === "note" && /\d/.test(text) && /(^|[\s<[{,])-?\d/.test(text)
        ? "MIDI numbers shown as note names."
        : undefined;
  return { rows, period, ...(note ? { note } : {}) };
}

/** Whether a string's use plays a step grid (bar windows and names do not). */
export function hasGrid(context: StringUse): boolean {
  const kind = kindOf(context.use);
  return !["during", "scale", "bank", "dictionary", "samples"].includes(kind);
}

/* ---------- Completions ---------- */

const signature = (f: FunctionHelp, member: boolean) =>
  f.form === "value" ? "" : member ? f.args : f.args;
const applyText = (label: string, args: string) =>
  args === "" ? label : args === "()" ? `${label}()` : `${label}(`;

export interface Completions {
  globals: Completion[];
  methods: Completion[];
  /** Sound names that play without an opt-in. */
  sounds: Completion[];
  /** Dirt-Samples names: offered only once the document loads that pack. */
  dirtSounds: Completion[];
  /** The drum machines pack's banks: offered only once the document loads that pack. */
  banks: Completion[];
  scales: Completion[];
  chords: Completion[];
  dictionaries: Completion[];
  modes: Completion[];
  vowels: Completion[];
}

let built: Completions | undefined;

/** The sound names to offer in a document that loads the opt-in packs `optIns`. */
export function soundOptions(
  lists: Completions,
  optIns: ReadonlySet<GatedPack>,
): Completion[] {
  return optIns.has("dirt")
    ? [...lists.sounds, ...lists.dirtSounds]
    : lists.sounds;
}

/** The banks to offer: the drum machines pack's only in documents that load it. */
export function bankOptions(
  lists: Completions,
  optIns: ReadonlySet<GatedPack>,
): Completion[] {
  return optIns.has("machines") ? lists.banks : [];
}

/** Everything the editor completes, built once from the help tables and the library. */
export function completions(): Completions {
  if (built) return built;
  const globals: Completion[] = [],
    methods: Completion[] = [];
  const seen = new Set<string>();
  for (const f of FUNCTIONS)
    for (const label of [f.name, ...f.aliases]) {
      const key = `${label}:${f.form}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const alias = label === f.name ? "" : ` (= ${f.name})`;
      const item = (member: boolean): Completion => ({
        label,
        type: f.form === "value" ? "variable" : member ? "method" : "function",
        detail: `${signature(f, member)}${alias}`,
        info: tagged(f.info, coreFunction(f)),
        apply: applyText(label, f.args),
        boost: label === f.name ? 1 : 0,
      });
      if (f.form !== "method") globals.push(item(false));
      // An alias that is also a control completes as the control after a dot.
      const control = label !== f.name && controlHelp(label);
      if ((f.form === "both" || f.form === "method") && !control)
        methods.push(item(true));
    }
  for (const name of controlNames) {
    const c = controlHelp(name);
    if (!c || seen.has(`${name}:control`)) continue;
    seen.add(`${name}:control`);
    const alias = name === c.canonical ? "" : ` (= ${c.canonical})`;
    const item = (type: string): Completion => ({
      label: name,
      type,
      detail: `${controlArgs(c.help.value)}${alias}`,
      info: tagged(c.help.info, coreControl(c.canonical)),
      apply: `${name}(`,
      boost: name === c.canonical ? 1 : 0,
    });
    if (!functionsByName.has(name)) globals.push(item("function"));
    methods.push(item("property"));
  }
  for (const c of CONTROL_HELP)
    if (!CONTROLS.has(c.name) && !seen.has(`${c.name}:control`)) {
      globals.push({
        label: c.name,
        type: "function",
        detail: controlArgs(c.value),
        info: tagged(c.info, coreControl(c.name)),
        apply: `${c.name}(`,
      });
      methods.push({
        label: c.name,
        type: "property",
        detail: controlArgs(c.value),
        info: tagged(c.info, coreControl(c.name)),
        apply: `${c.name}(`,
      });
    }
  const from: Record<SoundAvailability, string> = {
    synth: "synth",
    bundled: "bundled",
    "on-demand": "on demand",
    runtime: "runtime, no collection-wide license",
  };
  const catalog = soundCatalog();
  const soundOption = (s: (typeof catalog)[number]): Completion => ({
    label: s.name,
    type: "constant",
    detail: `${s.from} · ${from[s.availability]}`,
    info: `${AVAILABILITY[s.availability]} ${s.license ? `License: ${s.license}.` : ""}`.trim(),
    boost: s.availability === "bundled" || s.availability === "synth" ? 1 : 0,
  });
  const sounds = catalog.filter((s) => !s.gated).map(soundOption);
  // Offered only in documents that load Dirt-Samples (see `soundOptions`).
  const dirtSounds = catalog.filter((s) => s.gated === "dirt").map(soundOption);
  // Offered only in documents that load the drum machines pack.
  const banks = bankNames().map((b): Completion => ({
    label: b.name,
    type: "constant",
    detail: `${b.sounds.length} sounds · drum machines pack, no license published`,
    info: `${b.sounds.join(" ")}. ${AVAILABILITY.runtime}`,
  }));
  const scales = scaleNames.map((label): Completion => ({
    label,
    type: "enum",
    detail: "scale",
  }));
  const chords = CHORD_SYMBOLS.map((label): Completion => ({
    label,
    type: "enum",
    detail: QUALITY[label] ? `chord · ${QUALITY[label]}` : "chord",
  }));
  const dictionaries = voicingDictionaries.map((label): Completion => ({
    label,
    type: "enum",
    detail: "voicing style",
    info: VOICING_STYLE_HELP[label],
  }));
  const modes = ["below", "above", "duck", "root"].map((label): Completion => ({
    label,
    type: "enum",
    detail: "voicing mode",
  }));
  const vowels = "a e i o u ae aa oe ue y uh un en an on"
    .split(" ")
    .map((label): Completion => ({ label, type: "enum", detail: "vowel" }));
  built = {
    globals,
    methods,
    sounds,
    dirtSounds,
    banks,
    scales,
    chords,
    dictionaries,
    modes,
    vowels,
  };
  return built;
}
