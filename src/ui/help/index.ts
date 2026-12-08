// The editor's help, loaded on first use (the editor imports it lazily, so the sound
// catalog stays out of the first page load):
//
// - names: one line for every function, method and signal;
// - strings: what the notation token under the pointer means, read by where the string is
//   used (`sound`, `note`, `degree` with `.scale()`, `chord`, `struct`, `during`, …), and a step
//   grid of what each bar plays, laid out by the reader that plays the song;
// - completions: functions, methods, sounds with their source, banks, scales and chords.

import type { Completion } from "@codemirror/autocomplete";
import { SOUND_METHODS } from "../../core/controls.ts";
import { parseNotation, stepsBetween } from "../../core/notation.ts";
import {
  CHORDS,
  SCALE_NAMES,
  VOICING_NAMES,
  invertVoicing,
  midiOf,
  noteName as nameOfMidi,
  parseChord,
  parseScale,
  scaleNote,
  voiceChord,
  type VoicingMode,
  type VoicingName,
} from "../../core/theory.ts";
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
import { miniTokens, type MiniToken } from "../mini-tokens.ts";
import { FUNCTIONS, type FunctionHelp } from "./functions.ts";
import { CONTROL_HELP, type ControlHelp } from "./controls.ts";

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

/** A name can be several things: `fast` is a method of parts and of signals. */
const functionsByName = new Map<string, FunctionHelp[]>();
for (const f of FUNCTIONS)
  functionsByName.set(f.name, [...(functionsByName.get(f.name) ?? []), f]);
const controlsByName = new Map<string, ControlHelp>(
  CONTROL_HELP.map((c) => [c.name, c]),
);

/** The help of a sound method. */
export function controlHelp(name: string): ControlHelp | undefined {
  return controlsByName.get(name);
}

/** The help of a function, method or signal; after a dot, of the method. */
export function functionHelp(
  name: string,
  member = false,
): FunctionHelp | undefined {
  const all = functionsByName.get(name) ?? [];
  return (
    all.find((f) => (f.form === "method") === member) ??
    (member ? undefined : all[0])
  );
}

/**
 * Hover lines for a name: `signature  explanation`. `member` is true after a dot
 * (`.fast`).
 */
export function nameHelp(
  name: string,
  options: { member?: boolean } = {},
): string[] | undefined {
  const member = options.member ?? false;
  // After a dot a sound method wins over a function of the same name (`.sound`, `.note`).
  const control = controlHelp(name);
  const f = functionHelp(name, member);
  if (f && !(member && control && f.form !== "method"))
    return [`${f.form === "method" ? "." : ""}${name}${f.args}  ${f.info}`];
  if (control) return [`.${name}(${control.args})  ${control.info}`];
}

/* ---------- Notes and sounds ---------- */

const hz = (midi: number) => `${(440 * 2 ** ((midi - 69) / 12)).toFixed(2)} Hz`;
const noteName = (midi: number) =>
  Number.isInteger(midi) ? nameOfMidi(midi) : `MIDI ${midi}`;

/** What each voicing of `.voicing()` is, for hovers and completions. */
const VOICINGS: Record<VoicingName, string> & Record<string, string> = {
  full: "the root at the bottom and three voices or more over it (the default)",
  rootless:
    "four voices without the root, with the ninth or thirteenth that suits the chord, as a pianist plays over a bass",
  drop2:
    "four voices in close position with the second from the top an octave lower",
  close: "every note of the chord once, as near together as they go",
};

const QUALITY: Record<string, string> = {
  "": "major",
  M: "major",
  maj: "major",
  major: "major",
  m: "minor",
  min: "minor",
  minor: "minor",
  "5": "fifth (no third)",
  "7": "dominant seventh",
  M7: "major seventh",
  maj7: "major seventh",
  m7: "minor seventh",
  min7: "minor seventh",
  mM7: "minor with a major seventh",
  dim: "diminished",
  dim7: "diminished seventh",
  m7b5: "half-diminished seventh",
  aug: "augmented",
  sus: "suspended fourth",
  sus4: "suspended fourth",
  sus2: "suspended second",
  "7sus4": "dominant seventh, suspended fourth",
  "6": "sixth",
  m6: "minor sixth",
  "69": "sixth with a ninth",
  "9": "dominant ninth",
  m9: "minor ninth",
  maj9: "major ninth",
  add9: "added ninth",
  madd9: "minor, added ninth",
  "11": "eleventh",
  m11: "minor eleventh",
  "13": "thirteenth",
  "7b9": "dominant seventh with a flat ninth",
  "7#9": "dominant seventh with a sharp ninth",
  "7#11": "dominant seventh with a sharp eleventh",
  "7b13": "dominant seventh with a flat thirteenth",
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
  const [name = "", index] = atom.split(":");
  const n =
    index !== undefined && index !== ""
      ? Number(index)
      : typeof chain.variant === "number"
        ? chain.variant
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
      `:${index} picks variant ${index} of the set, counting from 0 and wrapping round.`,
    );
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
  const midi = midiOf(atom);
  if (midi === undefined)
    return [
      `"${atom}" is not a note: write a letter, # or b, and an octave (c4, eb3), or a MIDI number.`,
    ];
  if (/^-?[\d.]+$/.test(atom))
    return [`MIDI note ${atom}: ${noteName(midi)}, ${hz(midi)}.`];
  return [
    `Note ${atom}: MIDI ${midi}, ${hz(midi)}${/\d$/.test(atom) ? "" : " (octave 3 when none is written)"}.`,
  ];
}

function chordLines(atom: string, chain: ChainInfo): string[] {
  let chord;
  try {
    chord = parseChord(atom);
  } catch {
    return [
      `"${atom}" is not a chord Walzer knows: a root and a quality, such as C, Am7, F#maj7, Bbm7b5 or D/F#, or C3:m7 with an octave.`,
    ];
  }
  const quality = atom.includes(":")
    ? (atom.split(":")[1] ?? "")
    : (/^[A-G][#b]*([^/]*)/.exec(atom)?.[1] ?? "");
  const lines = [
    `Chord ${atom}: ${QUALITY[quality] ?? quality}, ${voiceChord(chord).map(noteName).join(" ")} in root position.`,
  ];
  // A whole number written on the chain; one that changes over time is left out.
  const steps = Number(chain.inversion);
  const inverted =
    Number.isInteger(steps) && steps !== 0 && Math.abs(steps) <= 24;
  const invert = (notes: number[]) =>
    inverted ? invertVoicing(notes, steps) : notes;
  if (chain.voicing || chain.anchor !== undefined || chain.mode !== undefined) {
    const anchorText =
      typeof chain.anchor === "string" || typeof chain.anchor === "number"
        ? String(chain.anchor)
        : "c5";
    const anchor = midiOf(anchorText) ?? 72;
    const mode = (
      ["below", "above", "root"].includes(String(chain.mode))
        ? chain.mode
        : "below"
    ) as VoicingMode;
    const name = VOICING_NAMES.find((n) => n === chain.voicing) ?? "full";
    const notes = invert(voiceChord(chord, { anchor, mode, name }))
      .map(noteName)
      .join(" ");
    const place = `${mode} ${noteName(anchor)}`;
    lines.push(
      // The root mode is root position, and a close voicing sits at its anchor: only the
      // others follow the chord before.
      mode === "root"
        ? `Voiced ${place}: ${notes}.`
        : name === "close"
          ? `Voiced close ${place}: ${notes}.`
          : `Voiced ${name} ${place}: ${notes} by itself; after another chord, the voicing nearest to that one.`,
    );
  } else if (inverted)
    lines.push(
      `Inversion ${steps}: ${invert(voiceChord(chord)).map(noteName).join(" ")}.`,
    );
  return lines;
}

function scaleLines(atom: string): string[] {
  try {
    const { steps } = parseScale(atom);
    const notes = steps.map((_, i) => noteName(scaleNote(i, atom)));
    return [
      `Scale ${atom}: ${notes.join(" ")}. degree() numbers count steps along it from 0, the root; ${steps.length} is the root an octave up.`,
    ];
  } catch {
    return [
      `"${atom}" is not a scale: write a root with its octave and a name, such as C4:major or D3:dorian. Scales: ${SCALE_NAMES.join(", ")}.`,
    ];
  }
}

function degreeLines(atom: string, chain: ChainInfo): string[] {
  const value = Number(atom);
  if (!Number.isInteger(value))
    return [`degree() takes whole numbers; "${atom}" is not one.`];
  const key = typeof chain.scale === "string" ? chain.scale : "C4:major";
  try {
    const midi = scaleNote(value, key);
    return [
      `Scale degree ${atom} of ${key}: ${noteName(midi)} (MIDI ${midi}). 0 is the root; ${parseScale(key).steps.length} is an octave up.`,
    ];
  } catch {
    return [`Scale degree ${atom}, counted from 0, the root of the scale.`];
  }
}

const FALSE = /^(0|false|f)$/;

/** Uses whose strings are on/off steps. */
const BOOLEAN_USES = new Set(["struct", "mask"]);

function booleanLines(atom: string, use: string): string[] {
  const on = !FALSE.test(atom);
  if (use === "mask")
    return [
      on
        ? `${atom}: the notes that start in this step play.`
        : `${atom}: the notes that start in this step are left out.`,
    ];
  return [
    on
      ? `${atom}: a note starts here, playing what the part holds at this moment.`
      : `${atom}: nothing starts here.`,
  ];
}

function duringLines(atom: string): string[] {
  const m = /^(\d+(?:\.\d+)?|\.\d+)-(\d+(?:\.\d+)?|\.\d+)$/.exec(atom);
  if (!m)
    return [`during() windows are start-end in bars, such as "0-8 16-24".`];
  const from = Number(m[1]),
    to = Number(m[2]);
  return [
    `Bars ${from}–${to}: the track plays from the start of bar ${from + 1} to the end of bar ${to} of the song (counted from 0 in the code, end excluded). Drag the clip in the timeline to change it.`,
  ];
}

/* ---------- Strings: tokens and values ---------- */

/** Literal arguments of the calls on the string's chain: `scale`, `bank`, `anchor`, … */
export type ChainInfo = Record<string, unknown>;

export interface StringUse {
  /** The function or method the string is an argument of; "" when unknown. */
  use: string;
  /** Which argument it is (0 for the first). */
  arg?: number;
  /** Literal arguments of the other calls on the same chain, by name. */
  chain?: ChainInfo;
  /** Opt-in packs the document loads (`documentOptIns`). */
  optIns?: ReadonlySet<GatedPack>;
}

/** What a string is, from the call it is written in. */
function kindOf(use: string): string {
  if (use === "add" || use === "transpose") return "semitones";
  return use;
}

/** The score parameter and help of argument `arg` of a sound method. */
function parameter(use: string, arg = 0) {
  const help = controlHelp(use);
  const keys = SOUND_METHODS.get(use);
  if (!help || !keys) return;
  return { help, key: keys[Math.min(arg, keys.length - 1)]!, first: arg === 0 };
}

/** What one value (atom) of a notation string means where it is used. */
export function valueLines(atom: string, context: StringUse): string[] {
  const chain = context.chain ?? {};
  const kind = kindOf(context.use);
  switch (kind) {
    case "sound":
      return soundLines(atom, chain, context.optIns ?? new Set());
    case "note":
      return noteLines(atom);
    case "anchor":
      return noteLines(atom).map(
        (l) => `Anchor: voicings stay next to this note. ${l}`,
      );
    case "degree":
      return degreeLines(atom, chain);
    case "chord":
      return chordLines(atom, chain);
    case "scale":
      return scaleLines(atom);
    case "semitones": {
      const midi = midiOf(atom);
      return [
        /^-?[\d.]+$/.test(atom)
          ? context.use === "transpose"
            ? `${atom}: moves the finished pitch by this many semitones.`
            : `${atom}: added to the written values (semitones, or scale degrees for degree()).`
          : midi === undefined
            ? `"${atom}" is neither a number nor a note.`
            : `${atom}: adds the note's MIDI number, ${midi}.`,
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
    case "mode": {
      const modes: Record<string, string> = {
        below: "the top note at or below the anchor (the default)",
        above: "the bottom note at or above the anchor",
        root: "the chord's root (or slash bass) at or above the anchor, the rest over it in root position",
      };
      return modes[atom]
        ? [`Voicing mode ${atom}: ${modes[atom]}.`]
        : [`Voicing modes are below, above and root.`];
    }
    case "voicing":
      return VOICINGS[atom]
        ? [
            `Voicing ${atom}: ${VOICINGS[atom]}.`,
            atom === "close"
              ? "It sits right under (or over) the anchor, whatever came before."
              : "The notes are chosen by Tonal's voicing rules, within two octaves of the anchor and as near the chord before as they go.",
          ]
        : [`Voicings are ${VOICING_NAMES.join(", ")}.`];
    case "inversion":
      return [
        /^-?\d+$/.test(atom)
          ? `Inversion ${atom}: every note of the chord moves ${Math.abs(Number(atom))} of its own notes ${Number(atom) < 0 ? "down" : "up"} (1 turns c e g into e g c).`
          : `"${atom}" is not a whole number of chord notes.`,
      ];
    case "arp":
      return [
        `Note ${atom} of the ones sounding together: counted from 0, the first as written, wrapping round.`,
      ];
    case "vowel":
      return [
        `Vowel ${atom}: the formant filter makes the sound say "${atom}".`,
      ];
    case "during":
      return duringLines(atom);
  }
  if (BOOLEAN_USES.has(kind)) return booleanLines(atom, kind);
  const control = parameter(kind, context.arg);
  if (control) {
    const unit =
      control.first && /^[-\d.]+$/.test(atom)
        ? ({ Hz: " Hz", seconds: " s", semitones: " semitones", bars: " bars" }[
            control.help.value
          ] ?? "")
        : "";
    return [
      control.first
        ? `${kind} ${atom}${unit}: ${control.help.info}`
        : `${atom}: sets ${control.key} (${kind}(${control.help.args})).`,
    ];
  }
  const f = functionHelp(kind, true) ?? functionHelp(kind);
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
    return [`${atom}: ${label}, read at the moment each note starts.`];
  }
  const number = Number(atom);
  if (atom !== "" && Number.isFinite(number)) return [`The number ${atom}.`];
  return [`The value "${atom}".`];
}

/** Whether `at` lies inside `<…>` (weights there count bars). */
function insideAlternation(tokens: MiniToken[], at: number) {
  const stack: string[] = [];
  for (const t of tokens) {
    if (t.from >= at) break;
    if (t.type === "open") stack.push(t.text);
    else if (t.type === "close") stack.pop();
  }
  return stack.at(-1) === "<";
}

function rhythmLine(text: string) {
  const [pulses = "", steps = "", turn] = text
    .slice(1, -1)
    .split(/,(?![^<]*>)/)
    .map((a) => a.trim());
  return `${text}  Rhythm: ${pulses} hit${pulses === "1" ? "" : "s"} spread as evenly as possible over ${steps} steps${turn ? `, turned ${turn} steps later` : ""}. A number may alternate by bar ("<3 5>").`;
}

/** Explains the token at `offset` of a notation string. */
export function tokenLines(
  body: string,
  offset: number,
  context: StringUse,
): string[] {
  const tokens = miniTokens(body);
  const token = tokens.find((t) => offset >= t.from && offset < t.to);
  if (!token) return [];
  const n = token.text.slice(1);
  switch (token.type) {
    case "open":
    case "close":
      return "[]".includes(token.text)
        ? [
            "[ … ]  Group: the steps inside share one step of the sequence around them.",
          ]
        : [
            '< … >  Alternate: one step per bar, taking turns: "<a b>" plays a in one bar and b in the next.',
          ];
    case "layer":
      return [",  Together: the parts on either side play at the same time."];
    case "choice":
      return [
        "|  Random choice: each bar one of the alternatives plays (fixed by the song's seed).",
      ];
    case "hold":
      return ["_  Holds the step before it for one more step."];
    case "rest":
      return [`${token.text}  Rest: silence for one step.`];
    case "replicate":
      return [
        n
          ? `!${n}  Repeats the step ${n} times in all, each copy its own step.`
          : "!  Repeats the step before it once more, as its own step.",
      ];
    case "weight":
      return [
        `@${n || "?"}  Weight: this step lasts ${n || "that many"} units instead of 1${insideAlternation(tokens, token.from) ? ` (inside < > that is ${n} bars)` : ""}.`,
      ];
    case "maybe":
      return [
        n
          ? `?${n}  Leaves the step out at random, with probability ${n} (fixed by the song's seed).`
          : "?  Leaves the step out at random, half of the time (fixed by the song's seed).",
      ];
    case "fast":
      return [`*${n}  Faster: plays ${n} times within its step.`];
    case "slow":
      return [
        `/${n}  Slower: one pass takes ${n} steps (inside < >, ${n} bars).`,
      ];
    case "steps":
      return [
        `%${n}  Steps through the group before it, ${n} steps to the bar: a group of another length carries on where it stopped, so it drifts against the bar.`,
      ];
    case "rhythm":
      return [rhythmLine(token.text)];
    case "atom": {
      const range = /^(-?\d+)\.\.(-?\d+)$/.exec(token.text);
      if (range)
        return [
          `${token.text}  Range: every whole number from ${range[1]} to ${range[2]}, each its own step.`,
        ];
      return valueLines(token.text, context);
    }
  }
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
  /** First round shown in the row, and how many rounds it spans. */
  start: number;
  span: number;
  lanes: GridCell[][];
}
export interface Grid {
  rows: GridRow[];
  period?: number;
  /** A note under the grid ("Degrees shown as notes in C4:minor."). */
  note?: string;
}

const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;

/** How a value is shown in the grid where the string is used. */
function display(text: string, context: StringUse): string {
  const kind = kindOf(context.use);
  const chain = context.chain ?? {};
  try {
    if ((kind === "note" || kind === "anchor") && /^-?\d+(\.\d+)?$/.test(text))
      return noteName(Number(text));
    if (kind === "degree" && typeof chain.scale === "string")
      return noteName(scaleNote(Number(text), chain.scale));
  } catch {
    // Shown as written.
  }
  return text;
}

/**
 * What a notation string plays, laid out by the reader that plays it: one row per round
 * (at most 8), or, when steps last longer than a round or the string repeats after more
 * than 8 rounds, one timeline row over the whole repeat. Random steps (`?`, `|`) are
 * shown for seed 0. Throws the reader's error for invalid strings.
 */
export function notationGrid(
  text: string,
  context: StringUse = { use: "" },
): Grid {
  const tree = parseNotation(text);
  const kind = kindOf(context.use);
  const query = (from: number, to: number) =>
    stepsBetween(tree, from, to).map((step) => ({
      start: step.start,
      end: step.start + step.length,
      value: step.value,
    }));
  const sample = 64,
    signatures: string[] = [];
  let long = false;
  for (let k = 0; k < sample; k++) {
    const steps = query(k, k + 1);
    long ||= steps.some((s) => s.end - s.start > 1 + 1e-9);
    signatures.push(
      steps
        .map(
          (s) => `${round(s.start - k)}:${round(s.end - s.start)}:${s.value}`,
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
    // A step that began before the row is drawn from the row's start, as held.
    const steps = [
      ...query(Math.max(0, start - 64), start).filter(
        (s) => s.end > start + 1e-9,
      ),
      ...query(start, start + span),
    ];
    for (const step of steps) {
      const from = (Math.max(step.start, start) - start) / span,
        to = (Math.min(step.end, start + span) - start) / span;
      if (to - from < 1e-9) continue;
      const cell: GridCell = {
        label: display(step.value, context),
        value: step.value,
        off: BOOLEAN_USES.has(kind) && FALSE.test(step.value),
        from,
        to,
        continued: step.start < start - 1e-9,
      };
      const lane = lanes.find((l) => l.at(-1)!.to <= from + 1e-9);
      if (lane) lane.push(cell);
      else if (lanes.length < 6) lanes.push([cell]);
    }
    rows.push({ start, span, lanes });
  }
  const chain = context.chain ?? {};
  const note =
    kind === "degree" && typeof chain.scale === "string"
      ? `Degrees shown as notes in ${chain.scale}.`
      : kind === "note" && /(^|[\s<[,])-?\d/.test(text)
        ? "MIDI numbers shown as note names."
        : undefined;
  return { rows, period, ...(note ? { note } : {}) };
}

/** Whether a string's use plays a step grid (bar windows and names do not). */
export function hasGrid(context: StringUse): boolean {
  const kind = kindOf(context.use);
  return ![
    "during",
    "scale",
    "bank",
    "mode",
    "voicing",
    "samples",
    "duck",
  ].includes(kind);
}

/* ---------- Completions ---------- */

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
  modes: Completion[];
  voicings: Completion[];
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

/** Everything the editor completes, built once from the help tables and the catalog. */
export function completions(): Completions {
  if (built) return built;
  const globals: Completion[] = [],
    methods: Completion[] = [];
  const seen = new Set<string>();
  for (const f of FUNCTIONS) {
    const member = f.form === "method";
    if (seen.has(`${f.name}:${member}`)) continue;
    seen.add(`${f.name}:${member}`);
    (member ? methods : globals).push({
      label: f.name,
      type: f.form === "value" ? "variable" : member ? "method" : "function",
      detail: f.args,
      info: f.info,
      apply: applyText(f.name, f.args),
    });
  }
  for (const c of CONTROL_HELP) {
    if (seen.has(`${c.name}:true`)) continue;
    methods.push({
      label: c.name,
      type: "property",
      detail: `(${c.args})`,
      info: c.info,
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
  const scales = SCALE_NAMES.map((label): Completion => ({
    label,
    type: "enum",
    detail: "scale",
  }));
  const chords = Object.keys(CHORDS)
    .filter((label) => label !== "")
    .map((label): Completion => ({
      label,
      type: "enum",
      detail: QUALITY[label] ? `chord · ${QUALITY[label]}` : "chord",
    }));
  const modes = ["below", "above", "root"].map((label): Completion => ({
    label,
    type: "enum",
    detail: "voicing mode",
  }));
  const voicings = VOICING_NAMES.map((label): Completion => ({
    label,
    type: "enum",
    detail: "voicing",
    info: `${VOICINGS[label]}.`,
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
    modes,
    voicings,
    vowels,
  };
  return built;
}
