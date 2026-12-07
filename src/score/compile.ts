// Program (src/pattern/evaluate.ts) → Score v2 (src/score/types.ts).
//
// 1. Loop length: `song({ bars })` wins; otherwise the period of every track is found by
//    querying 64 cycles with randomness frozen to one value (so `?`, `sometimes`, `rand`
//    do not hide the structure), and the loop is their least common multiple,
//    at most 64 cycles. A track with no period within 64 cycles is warned about.
// 2. Each track is queried over the loop. Haps that start inside it become events, after
//    `.during()` windows; times turn into seconds with `cps`.
// 3. Each event's sound is resolved by the sample registry (src/score/samples.ts), its
//    pitch into a MIDI `note`, and its controls into `p` (voice controls only, defaults
//    left out, envelopes completed) and orbit state.
// 4. Orbits are made dense, ducked tracks get their own orbit and the kick events that
//    duck them, and every orbit's delay and reverb settings become a timed list of changes.
//
// The compiler is pure: the same program always gives the same score.

import {
  CONTROLS,
  Hap,
  MiniNotationError,
  applyDuring,
  canonicalControl,
  fraction,
  isControlMap,
  isNoteName,
  noteToMidi,
  withFrozenRandom,
  type Location,
  type Pattern,
} from "../pattern/index.ts";
import {
  DEFAULT_MASTER,
  lineColumn,
  withFetchedSounds,
  type Program,
} from "../pattern/evaluate.ts";
import {
  ARRAY_CONTROLS,
  CONSUMED,
  DELAY_STATE,
  IGNORED_QUIET,
  IGNORED_WARN,
  ORBIT_DEFAULTS,
  REVERB_STATE,
  SYNC_RATES,
  VOICE_DEFAULTS,
} from "./controls.ts";
import {
  GATED_PACKS,
  SampleRegistry,
  gatedMessage,
  isKickSound,
  type AssetSource,
  type GatedPack,
  type Resolved,
} from "./samples.ts";
import { sampleMaps, type PackName } from "./packs.ts";
import {
  LIMITS,
  type AssetV2,
  type EventV2,
  type OrbitChange,
  type OrbitV2,
  type ParamValue,
  type ScoreV2,
  type SourceV2,
  type TrackV2,
} from "./types.ts";

export interface CompileOptions {
  /** Longest loop the period detection may choose, in cycles (default 64). */
  maxCycles?: number;
  /** Overrides the loop length in cycles. */
  cycles?: number;
}

/** An event whose playback rate or loop needs the length of an asset loaded at runtime. */
export interface DeferredEvent {
  event: number;
  asset: string;
  /** `unit("c")`: the player sets `p.speed` = speed × the asset's length in seconds. */
  speed?: number;
  /** `loopBegin`/`loopEnd` as fractions; the player sets `src.loop` in seconds. */
  loop?: [number, number];
}

export interface CompileResult {
  score: ScoreV2;
  /** Where the player fetches each asset (url, license, root, loop). */
  sources: Record<string, AssetSource>;
  /** Source locations of each event's haps, by event index (for editor highlighting). */
  locations: (Location[] | undefined)[];
  deferred: DeferredEvent[];
  warnings: string[];
  /**
   * Sample-pack indexes the song needed that have not loaded (src/score/packs.ts): sounds
   * they hold played as unknown. Load them (`loadSamplePacks`) and compile again.
   */
  needs?: PackName[];
  /**
   * Sample maps by address whose sounds replace Walzer's own but have not arrived: until
   * then they only fill gaps. Fetch them (`loadSampleMaps`) and compile again.
   */
  needsMaps?: string[];
  /**
   * Opt-in packs (Dirt-Samples, the drum machines pack) that hold sounds or banks the program
   * names without loading the pack: `samples('github:…')` would make them play. The editor adds that line to pasted code.
   */
  needsOptIn?: GatedPack[];
}

/** Error with a message meant for the editor. */
export class CompileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CompileError";
  }
}

const KNOWN = new Set<string>([
  ...CONTROLS.keys(),
  "during",
  "duckedby",
  "value",
]);
const AMP_ENV = ["attack", "decay", "sustain", "release"] as const;
const FILTER_ENVS = ["lp", "hp", "bp"] as const;
const SYNTH_NOTE = 36;
const SAMPLE_ROOT = 36;
const ENGINE_ROOT = 48;

// ---------------------------------------------------------------------------------------
// Loop length

/**
 * The number of cycles after which a pattern repeats, if it does within `cap` cycles.
 * Each cycle's onsets and values are compared with those one period earlier; a period
 * longer than half the cap is confirmed over a second stretch of `cap` cycles.
 */
export function detectPeriod(pattern: Pattern, cap = 64): number | undefined {
  return withFrozenRandom(() => {
    const signatures = (from: number, to: number) => {
      const cycles: string[][] = Array.from({ length: to - from }, () => []);
      for (const hap of pattern.queryArc(from, to)) {
        if (!hap.hasOnset()) continue;
        const begin = hap.whole!.begin;
        const c = begin.floor().valueOf();
        if (c < from || c >= to) continue;
        cycles[c - from]!.push(
          `${begin.sub(c).toString()}|${hap.whole!.end.sub(c).toString()}|${stableJson(hap.value)}`,
        );
      }
      return cycles.map((list) => list.sort().join(";"));
    };
    let sigs = signatures(0, cap);
    const repeats = (p: number) => {
      for (let c = p; c < sigs.length; c++)
        if (sigs[c] !== sigs[c - p]) return false;
      return true;
    };
    for (let p = 1; p <= cap; p++) {
      if (p > cap / 2 && sigs.length === cap)
        sigs = [...sigs, ...signatures(cap, 2 * cap)];
      if (repeats(p)) return p;
    }
    return undefined;
  });
}

/** JSON with sorted keys and numbers rounded to 9 significant digits (signal noise). */
function stableJson(value: unknown): string {
  if (typeof value === "number")
    return Number.isFinite(value)
      ? String(Number(value.toPrecision(9)))
      : String(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isControlMap(value))
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${k}:${stableJson(value[k])}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? String(value);
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

/** Loop length in cycles for a program (see the header). */
export function loopCycles(
  program: Program,
  options: CompileOptions = {},
  warnings: string[] = [],
): number {
  if (options.cycles !== undefined) return options.cycles;
  if (program.cycles !== undefined) return program.cycles;
  const cap = options.maxCycles ?? 64;
  let loop = 1;
  let capped = false;
  let longestDuring = 0;
  for (const track of program.tracks) {
    const period = detectPeriod(track.pattern, cap);
    if (period === undefined) {
      warnings.push(
        `Track "${track.name}" does not repeat within ${cap} cycles; the loop is cut at ${cap}.`,
      );
      capped = true;
      continue;
    }
    loop = (loop * period) / gcd(loop, period);
    if (loop > cap) capped = true;
    longestDuring = Math.max(longestDuring, duringEnd(track.pattern, cap));
  }
  if (capped) {
    if (loop > cap && !warnings.some((w) => w.includes("does not repeat")))
      warnings.push(
        `The tracks only line up after ${loop} cycles; the loop is cut at ${cap}.`,
      );
    return cap;
  }
  // `.during()` windows reach past the pattern period: extend to a multiple that holds them.
  if (longestDuring > loop)
    loop = Math.min(cap, Math.ceil(longestDuring / loop) * loop);
  return Math.max(1, loop);
}

/** The end of the latest `.during()` window of a pattern's first cycle. */
function duringEnd(pattern: Pattern, cap: number): number {
  let end = 0;
  for (const hap of pattern.queryArc(0, 1)) {
    const during = isControlMap(hap.value) ? hap.value.during : undefined;
    if (Array.isArray(during))
      for (const window of during as [number, number][])
        end = Math.max(end, window[1]);
  }
  return Math.min(end, cap);
}

// ---------------------------------------------------------------------------------------
// Values

function num(value: unknown): number | undefined {
  if (typeof value === "number")
    return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

const round = (x: number, digits = 6) => {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
};

/** A MIDI number from a note value: numbers are MIDI, names use the reference's octaves. */
export function toMidi(value: unknown): number | undefined {
  if (typeof value === "number")
    return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") {
    if (isNoteName(value)) return noteToMidi(value);
    return num(value);
  }
  return undefined;
}

export const freqToMidi = (hz: number) => 69 + 12 * Math.log2(hz / 440);

// ---------------------------------------------------------------------------------------
// Compiler

interface Draft {
  t: number;
  d: number;
  track: number;
  order: number;
  orbitLabel: number | string;
  src: SourceV2;
  note?: number;
  p: Record<string, ParamValue>;
  /** Orbit-layer controls of this event, and whether it sends to delay / reverb. */
  bus: Record<string, number | string>;
  sendsDelay: boolean;
  sendsReverb: boolean;
  duckTargets?: number[];
  locations?: Location[];
  deferred?: Omit<DeferredEvent, "event">;
  sound?: string;
  /** Display name of the sample (`bd:3`). */
  label?: string;
}

class Compiler {
  readonly warnings: string[];
  private readonly warned = new Set<string>();
  readonly registry: SampleRegistry;
  /** Opt-in packs that hold sounds the program names without loading them. */
  readonly optIns = new Set<GatedPack>();
  readonly cps: number;
  readonly cycles: number;
  readonly seconds: number;
  private order = 0;

  constructor(
    readonly program: Program,
    options: CompileOptions,
  ) {
    this.warnings = [...program.warnings];
    this.registry = new SampleRegistry({
      ...program,
      samples: program.samples.map(withFetchedSounds),
    });
    for (const url of this.registry.needsMaps)
      if (sampleMaps()[url] === null)
        this.warnings.push(
          `The sample map ${url} could not be loaded, so its sounds only fill gaps: Walzer's own sounds of the same names play instead.`,
        );
    if (!(program.cps >= 0.01 && program.cps <= 10))
      throw new CompileError(
        `The tempo must be between 0.01 and 10 cycles per second.`,
      );
    this.cps = program.cps;
    this.cycles = loopCycles(program, options, this.warnings);
    if (!(this.cycles > 0 && this.cycles <= LIMITS.cycles))
      throw new CompileError(
        `The loop must be between 1 and ${LIMITS.cycles} cycles.`,
      );
    this.seconds = this.cycles / this.cps;
    if (this.seconds > LIMITS.seconds)
      throw new CompileError(
        `The loop lasts ${Math.round(this.seconds)} s; at most ${LIMITS.seconds} s are allowed.`,
      );
  }

  warn(key: string, message: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.warnings.push(message);
  }

  /** The haps of a track that start inside the loop, after `.during()`. */
  haps(pattern: Pattern, name: string): Hap[] {
    const cycles = fraction(this.cycles);
    const query = (pat: Pattern) =>
      applyDuring(pat, this.cycles)
        .queryArc(0, cycles)
        .filter(
          (h) =>
            h.hasOnset() && h.whole!.begin.lt(cycles) && h.whole!.begin.gte(0),
        );
    try {
      const haps = query(pattern);
      // Walzer's old `chord()` builder: chord symbols without notes get voiced.
      const unvoiced = (h: Hap) =>
        isControlMap(h.value) &&
        h.value.chord !== undefined &&
        h.value.note === undefined;
      const voicing = (pattern as unknown as { voicing?: () => Pattern })
        .voicing;
      if (typeof voicing === "function" && haps.some(unvoiced))
        return query(voicing.call(pattern));
      return haps;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const source = this.program.source;
      const line =
        error instanceof MiniNotationError && source !== undefined
          ? `Line ${lineColumn(source, error.position).line}: `
          : "";
      throw new CompileError(`${line}Track "${name}": ${message}`);
    }
  }

  private readonly resolved = new Map<string, Resolved>();

  /** Sound resolution, cached per name, variant, bank and note. */
  private resolve(
    sound: string,
    n: number | undefined,
    note: number | undefined,
    bank: string | undefined,
  ): Resolved {
    const key = `${sound}\u0000${n}\u0000${note}\u0000${bank}`;
    let hit = this.resolved.get(key);
    if (!hit) {
      hit = this.registry.resolve(sound, { n, note, bank });
      this.resolved.set(key, hit);
    }
    return hit;
  }

  /** One hap → one event draft (or none, for rests and missing bank sounds). */
  event(hap: Hap, track: number, trackName: string): Draft | undefined {
    let value: Record<string, unknown>;
    if (isControlMap(hap.value)) value = { ...hap.value };
    else if (typeof hap.value === "number") value = { note: hap.value };
    else if (typeof hap.value === "string")
      value = isNoteName(hap.value) ? { note: hap.value } : { s: hap.value };
    else return undefined;
    if ("value" in value && Object.keys(value).length > 1) {
      // `"a b".lpf(300)` keeps plain values under `value`; read them like a bare pattern.
      const v = value.value;
      if (typeof v === "number" && value.note === undefined) value.note = v;
      else if (
        typeof v === "string" &&
        value.s === undefined &&
        value.note === undefined
      )
        if (isNoteName(v)) value.note = v;
        else value.s = v;
    }
    // Aliases, if a raw key reached here.
    for (const key in value) {
      if (CONTROLS.has(key)) continue;
      const canonical = key === "size" ? "roomsize" : canonicalControl(key);
      if (canonical && canonical !== key) {
        value[canonical] ??= value[key];
        delete value[key];
      }
    }

    const sound = value.s === undefined ? undefined : String(firstOf(value.s));
    if (sound === "~" || sound === "-" || sound === "_" || sound === "")
      return undefined;

    // Pitch.
    let note: number | undefined;
    const freq = num(firstOf(value.freq));
    if (freq !== undefined && freq > 0) note = freqToMidi(freq);
    else if (value.note !== undefined) note = toMidi(firstOf(value.note));
    else if (value.midinote !== undefined) note = num(firstOf(value.midinote));
    if (note !== undefined && value.up !== undefined)
      note += num(value.up) ?? 0;

    const n = num(firstOf(value.n));
    const bank =
      value.bank === undefined ? undefined : String(firstOf(value.bank));
    const found: Resolved =
      sound === undefined
        ? { kind: "synth", wave: "triangle", params: {} }
        : this.resolve(sound, n, note, bank);
    if (found.kind === "missing") {
      if (found.optIn) {
        this.optIns.add(found.optIn);
        this.warn(
          `missing:${found.name}`,
          `${gatedMessage(`bank "${bank}" (${found.name})`, found.optIn)} Until then its events are dropped.`,
        );
      } else
        this.warn(
          `missing:${found.name}`,
          `The bank has no sound "${found.name}"; its events are dropped.`,
        );
      return undefined;
    }
    if (found.kind === "sample" && found.optIn) {
      this.optIns.add(found.optIn);
      this.warn(
        `optin:${bank ? `${bank}_${sound}` : sound}`,
        `${gatedMessage(bank ? `bank "${bank}" (${bank}_${sound})` : `"${sound}"`, found.optIn)} Until then it is looked up only in the sample maps the program loads.`,
      );
    }
    if (found.kind === "unknown") {
      if (found.optIn) {
        this.optIns.add(found.optIn);
        this.warn(
          `unknown:${sound}`,
          `${gatedMessage(`"${sound}"`, found.optIn)} Until then it plays as a sine.`,
        );
      } else
        this.warn(
          `unknown:${sound}`,
          `Unknown sound "${sound}"; it plays as a sine.`,
        );
    }
    const resolved: Exclude<Resolved, { kind: "missing" | "unknown" }> =
      found.kind === "unknown"
        ? { kind: "synth", wave: "sine", params: {} }
        : found;

    // Timing.
    const whole = hap.whole!;
    const begin = whole.begin.valueOf();
    const length = whole.duration.valueOf();
    const duration = num(value.duration);
    const clip = num(value.clip);
    let d = ((duration ?? length) * (clip ?? 1)) / this.cps;
    if (!(d > 0)) return undefined;
    d = Math.min(d, LIMITS.gate);
    let t = begin / this.cps;
    const nudge = num(value.nudge);
    if (nudge) t = (((t + nudge) % this.seconds) + this.seconds) % this.seconds;

    // Controls.
    const p: Record<string, ParamValue> = {};
    const bus: Record<string, number | string> = {};
    const synth = resolved.kind === "synth";
    if (synth) Object.assign(p, resolved.params);
    for (const [key, raw] of Object.entries(value)) {
      if (CONSUMED.has(key)) continue;
      if (IGNORED_QUIET.has(key)) continue;
      if (IGNORED_WARN.has(key)) {
        this.warn(
          `ignored:${key}`,
          `The control "${key}" has no effect in Walzer and is ignored.`,
        );
        continue;
      }
      if (key === "lfo" && !(synth && resolved.wave.startsWith("z_"))) continue;
      if (!KNOWN.has(key)) {
        this.warn(
          `unknown-control:${key}`,
          `Unknown control "${key}" is ignored.`,
        );
        continue;
      }
      const sync = SYNC_RATES[key];
      if (sync) {
        const rate = num(firstOf(raw));
        if (rate !== undefined) p[sync] = rate * this.cps;
        continue;
      }
      if (key === "tremolorate") {
        const rate = num(firstOf(raw));
        if (rate !== undefined) p.tremolo = rate;
        continue;
      }
      const v = this.paramValue(key, raw);
      if (v !== undefined) p[key] = v;
    }
    const gainCurve = this.program.gainCurve;
    if (gainCurve) {
      const g =
        typeof p.gain === "number" ? p.gain : (VOICE_DEFAULTS.gain as number);
      const curved = Number(gainCurve(g));
      if (Number.isFinite(curved)) p.gain = curved;
    }

    if (resolved.kind === "sample" && resolved.level !== undefined)
      p.gain =
        (typeof p.gain === "number"
          ? p.gain
          : (VOICE_DEFAULTS.gain as number)) * resolved.level;

    // Orbit state carried by this event.
    for (const key of [...DELAY_STATE, ...REVERB_STATE]) {
      const raw = value[key];
      if (raw === undefined) continue;
      if (key === "ir") {
        const ir = this.impulse(raw, value.i);
        if (ir) bus.ir = ir;
        continue;
      }
      const v =
        typeof raw === "string" && num(raw) === undefined
          ? raw
          : num(firstOf(raw));
      if (v !== undefined) bus[key] = v;
    }
    const delaysync = num(firstOf(value.delaysync));
    if (delaysync !== undefined) bus.delaytime = delaysync / this.cps;
    if (num(value.lock) === 1 && typeof bus.delaytime === "number")
      bus.delaytime = bus.delaytime / this.cps;
    if (typeof bus.delayfeedback === "number")
      bus.delayfeedback = Math.min(0.98, bus.delayfeedback);
    const sendsDelay = (num(firstOf(value.delay)) ?? 0) > 0;
    const sendsReverb = (num(firstOf(value.room)) ?? 0) > 0;

    // Source.
    let src: SourceV2;
    let deferred: Draft["deferred"];
    const loopFlag = (num(value.loop) ?? 0) > 0;
    if (resolved.kind === "synth") {
      src = { wave: resolved.wave };
      if (note === undefined) note = SYNTH_NOTE;
    } else {
      const gated =
        resolved.gated ||
        clip !== undefined ||
        loopFlag ||
        value.release !== undefined;
      let loop = resolved.loop;
      if (loopFlag) {
        const lb = num(value.loopBegin) ?? 0;
        const le = num(value.loopEnd) ?? 1;
        if (resolved.seconds !== undefined)
          loop = [round(lb * resolved.seconds), round(le * resolved.seconds)];
        else deferred = { asset: resolved.asset, loop: [lb, le] };
      }
      const root =
        resolved.root ?? (note === undefined ? undefined : SAMPLE_ROOT);
      src = {
        sample: resolved.asset,
        ...(root !== undefined && root !== ENGINE_ROOT
          ? { root: round(root, 4) }
          : {}),
        ...(gated ? { gated: true } : {}),
        ...(loop ? { loop } : {}),
      };
      if (value.unit === "c") {
        const speed = typeof p.speed === "number" ? p.speed : 1;
        if (resolved.seconds !== undefined) p.speed = speed * resolved.seconds;
        else deferred = { ...deferred, asset: resolved.asset, speed };
      }
      delete p.loop;
      delete p.loopBegin;
      delete p.loopEnd;
    }
    this.completeEnvelopes(p);
    for (const [key, def] of Object.entries(VOICE_DEFAULTS))
      if (p[key] === def) delete p[key];
    if (Object.keys(p).length > LIMITS.paramKeys)
      throw new CompileError(
        `An event of track "${trackName}" has more than ${LIMITS.paramKeys} controls.`,
      );

    const orbitRaw = firstOf(value.orbit);
    const orbitLabel = num(orbitRaw) ?? 1;

    return {
      t,
      d,
      track,
      order: this.order++,
      orbitLabel,
      src,
      ...(note === undefined ? {} : { note: round(note, 4) }),
      p,
      bus,
      sendsDelay,
      sendsReverb,
      ...(hap.context.locations ? { locations: hap.context.locations } : {}),
      ...(deferred ? { deferred } : {}),
      sound:
        resolved.kind === "sample"
          ? bank
            ? `${bank}_${sound}`
            : sound
          : sound,
      ...(resolved.kind === "sample" ? { label: resolved.label } : {}),
    };
  }

  private impulse(raw: unknown, variant: unknown): string | undefined {
    const name = String(firstOf(raw));
    const resolved = this.registry.resolve(name, { n: num(variant) });
    const optIn =
      resolved.kind === "sample" || resolved.kind === "unknown"
        ? resolved.optIn
        : undefined;
    if (optIn) {
      this.optIns.add(optIn);
      this.warn(
        `ir:${name}`,
        `${gatedMessage(`impulse response "${name}"`, optIn)} ${resolved.kind === "sample" ? "Until then it is looked up only in the sample maps the program loads." : "Until then the generated reverb is used."}`,
      );
    }
    if (resolved.kind === "sample") return resolved.asset;
    if (!optIn)
      this.warn(
        `ir:${name}`,
        `Unknown impulse response "${name}"; the generated reverb is used.`,
      );
    return undefined;
  }

  /** A control value for `p`: numbers, short strings, number arrays. */
  private paramValue(key: string, raw: unknown): ParamValue | undefined {
    if (Array.isArray(raw)) {
      if (ARRAY_CONTROLS.has(key)) {
        const list = raw
          .map((x) => num(x))
          .filter((x): x is number => x !== undefined);
        if (list.length > LIMITS.arrayLength)
          throw new CompileError(
            `"${key}" holds more than ${LIMITS.arrayLength} values.`,
          );
        return list;
      }
      this.warn(
        `composite:${key}`,
        `"${key}" was given several values ("a:b"); the first one is used.`,
      );
      return this.paramValue(key, raw[0]);
    }
    if (typeof raw === "number") return Number.isFinite(raw) ? raw : undefined;
    if (typeof raw === "boolean") return raw ? 1 : 0;
    if (typeof raw === "string") {
      const n = num(raw);
      if (n !== undefined) return n;
      if (raw.length > LIMITS.string) return raw.slice(0, LIMITS.string);
      return raw;
    }
    return undefined;
  }

  /**
   * Envelopes: when any control of an envelope is set, all of its controls are written,
   * filled in by the engine's default rules, so the
   * engine never has to apply them.
   */
  private completeEnvelopes(p: Record<string, ParamValue>): void {
    const has = (k: string) => typeof p[k] === "number";
    if (AMP_ENV.some(has)) {
      p.attack ??= 0.001;
      const decaySet = has("decay");
      p.decay ??= 0.001;
      p.sustain ??= decaySet ? 0 : 1;
      p.release ??= 0.01;
    }
    for (const f of FILTER_ENVS) {
      const keys = ["attack", "decay", "sustain", "release"].map(
        (k) => `${f}${k}`,
      );
      const times = keys.some(has);
      if (!times && !has(`${f}env`)) continue;
      p[`${f}env`] ??= 1;
      if (!times) {
        p[`${f}attack`] = 0.005;
        p[`${f}decay`] = 0.14;
        p[`${f}sustain`] = 0;
        p[`${f}release`] = 0.01;
      } else {
        const decaySet = has(`${f}decay`);
        p[`${f}attack`] ??= 0.001;
        p[`${f}decay`] ??= 0.001;
        p[`${f}sustain`] ??= decaySet ? 0 : 1;
        p[`${f}release`] ??= 0.01;
      }
    }
    if (has("penv")) {
      const times = ["pattack", "pdecay", "psustain", "prelease"].some(has);
      if (!times) {
        p.pattack = 0.2;
        p.pdecay = 0.001;
        p.psustain = 1;
        p.prelease = 0;
      } else {
        const decaySet = has("pdecay");
        p.pattack ??= 0.001;
        p.pdecay ??= 0.001;
        p.psustain ??= decaySet ? 0 : 1;
        p.prelease ??= 0;
      }
      p.panchor ??= p.psustain!;
    }
    if (["fmattack", "fmdecay", "fmsustain", "fmrelease"].some(has)) {
      const decaySet = has("fmdecay");
      p.fmattack ??= 0.001;
      p.fmdecay ??= 0.001;
      p.fmsustain ??= decaySet ? 0 : 1;
      p.fmrelease ??= 0;
    }
  }

  compile(): CompileResult {
    const program = this.program;
    if (program.tracks.length > LIMITS.tracks)
      throw new CompileError(
        `A score has at most ${LIMITS.tracks} tracks; this one has ${program.tracks.length}.`,
      );
    const tracks: TrackV2[] = [];
    const drafts: Draft[] = [];
    const ducked = new Map<
      number,
      { by: string; depth: number; attack: number; onset?: number }
    >();
    const names = new Set<string>();
    program.tracks.forEach((track, index) => {
      let name = track.name.trim().slice(0, 60) || `track${index + 1}`;
      while (names.has(name)) name = `${name}'`.slice(-60);
      names.add(name);
      let intensity = track.intensity;
      const haps = this.haps(track.pattern, name);
      for (const hap of haps) {
        const value = hap.value;
        if (isControlMap(value)) {
          if (intensity === undefined && typeof value.intensity === "number")
            intensity = value.intensity;
          if (typeof value.duckedby === "string" && !ducked.has(index))
            ducked.set(index, {
              by: value.duckedby,
              depth: num(firstOf(value.duckdepth)) ?? 0.4,
              attack: num(firstOf(value.duckattack)) ?? 0.18,
              ...(num(firstOf(value.duckonset)) === undefined
                ? {}
                : { onset: num(firstOf(value.duckonset)) }),
            });
        }
        const draft = this.event(hap, index, name);
        if (!draft) continue;
        if (ducked.has(index)) {
          // The ducked track's own duck values describe how it ducks, not what it triggers.
          delete draft.p.duckdepth;
          delete draft.p.duckattack;
          delete draft.p.duckonset;
        }
        drafts.push(draft);
      }
      tracks.push({
        name,
        ...(intensity
          ? { intensity: Math.max(0, Math.min(1, intensity)) }
          : {}),
      });
    });
    if (drafts.length > LIMITS.events)
      throw new CompileError(
        `The loop has ${drafts.length} events; at most ${LIMITS.events} are allowed.`,
      );

    // Dense orbits: the program's orbit numbers in ascending order, then one
    // orbit per ducked track.
    const labels = [...new Set(drafts.map((d) => d.orbitLabel))].sort((a, b) =>
      typeof a === "number" && typeof b === "number"
        ? a - b
        : String(a).localeCompare(String(b)),
    );
    if (!labels.length) labels.push(1);
    const orbitOf = new Map<number | string, number>(
      labels.map((l, i) => [l, i]),
    );
    const orbitLabels: (number | string)[] = [...labels];
    const duckOrbit = new Map<number, number>();
    // By track name, so that lane order (which intensity groups change) leaves orbits alone.
    const byName = [...ducked.keys()].sort((a, b) =>
      tracks[a]!.name < tracks[b]!.name ? -1 : 1,
    );
    for (const trackIndex of byName) {
      const sample = drafts.find((d) => d.track === trackIndex);
      const base = sample?.orbitLabel ?? labels[0]!;
      duckOrbit.set(trackIndex, orbitLabels.length);
      orbitLabels.push(`${base}:${tracks[trackIndex]!.name}`);
    }
    if (orbitLabels.length > LIMITS.orbits)
      throw new CompileError(
        `A score has at most ${LIMITS.orbits} orbits; this one needs ${orbitLabels.length}.`,
      );
    const dense = (d: Draft) =>
      duckOrbit.get(d.track) ?? orbitOf.get(d.orbitLabel)!;

    // Duck triggers: Walzer's `.duck()` (kick events, or the events of the named track)
    // and the reference's own `duckorbit`.
    const trackNames = tracks.map((t) => t.name);
    for (const d of drafts) {
      const targets: number[] = [];
      const depth: number[] = [];
      const attack: number[] = [];
      const onset: number[] = [];
      const explicit = d.p.duckorbit;
      if (explicit !== undefined) {
        const list = Array.isArray(explicit) ? explicit : [explicit];
        const at = (key: string, i: number, fallback: number) => {
          const v = d.p[key];
          if (Array.isArray(v)) return v[i] ?? v[v.length - 1] ?? fallback;
          return typeof v === "number" ? v : fallback;
        };
        list.forEach((label, i) => {
          const target = orbitOf.get(
            typeof label === "number" ? label : Number(label),
          );
          if (target === undefined) return;
          targets.push(target);
          depth.push(at("duckdepth", i, 1));
          attack.push(at("duckattack", i, 0.1));
          onset.push(at("duckonset", i, 0.003));
        });
      }
      for (const trackIndex of byName) {
        const duck = ducked.get(trackIndex)!;
        if (trackIndex === d.track) continue;
        const trigger =
          duck.by === "kick"
            ? isKickSound(d.sound) || trackNames[d.track] === "kick"
            : trackNames[d.track] === duck.by;
        if (!trigger) continue;
        targets.push(duckOrbit.get(trackIndex)!);
        depth.push(duck.depth);
        attack.push(duck.attack);
        onset.push(duck.onset ?? 0.001);
      }
      delete d.p.duckorbit;
      delete d.p.duckdepth;
      delete d.p.duckattack;
      delete d.p.duckonset;
      if (targets.length) {
        d.p.duckorbit = targets;
        d.p.duckdepth = depth;
        d.p.duckattack = attack;
        d.p.duckonset = onset;
      }
    }

    // Order: by onset; ties keep track order, then compiler order.
    drafts.sort((a, b) => a.t - b.t || a.track - b.track || a.order - b.order);

    const orbits: OrbitV2[] = orbitLabels.map((label) => ({ label }));
    this.orbitStates(drafts, orbits, dense);

    // Assets.
    const sources: Record<string, AssetSource> = {};
    const assets: Record<string, AssetV2> = {};
    for (const d of drafts) {
      const id = "sample" in d.src ? d.src.sample : undefined;
      for (const asset of [
        id,
        typeof d.bus.ir === "string" ? d.bus.ir : undefined,
      ])
        if (asset && !sources[asset]) {
          const source = this.registry.sources.get(asset)!;
          sources[asset] = source;
          assets[asset] = {
            ...(source.sampleRate ? { sampleRate: source.sampleRate } : {}),
            ...(source.frames ? { frames: source.frames } : {}),
            ...(source.channels ? { channels: source.channels } : {}),
            name: (asset === id ? labelOf(asset) : asset).slice(
              0,
              LIMITS.string,
            ),
            license: source.license.slice(0, LIMITS.string),
          };
        }
    }
    if (Object.keys(assets).length > LIMITS.assets)
      throw new CompileError(
        `The score uses ${Object.keys(assets).length} samples; at most ${LIMITS.assets} are allowed.`,
      );

    const events: EventV2[] = [];
    const locations: (Location[] | undefined)[] = [];
    const deferred: DeferredEvent[] = [];
    for (const d of drafts) {
      const orbit = dense(d);
      const t = Math.min(round(d.t), round(this.seconds - 1e-6));
      const event: EventV2 = {
        t,
        d: Math.max(round(d.d), 1e-6),
        track: d.track,
        ...(orbit ? { orbit } : {}),
        src: d.src,
        ...(d.note === undefined ? {} : { note: d.note }),
        ...(Object.keys(d.p).length ? { p: d.p } : {}),
      };
      if (d.deferred) deferred.push({ event: events.length, ...d.deferred });
      events.push(event);
      locations.push(d.locations);
    }

    const score: ScoreV2 = {
      version: 2,
      ...(program.title
        ? { title: program.title.slice(0, LIMITS.string) }
        : {}),
      cps: this.cps,
      cycles: this.cycles,
      seconds: this.seconds,
      ...(program.loop ? {} : { loop: false, tail: program.tail }),
      seed: program.seed >>> 0,
      ...(program.maxPolyphony ? { maxPolyphony: program.maxPolyphony } : {}),
      master: program.master ?? { ...DEFAULT_MASTER },
      tracks,
      orbits,
      assets,
      events,
    };
    const needs = [...this.registry.needs];
    const needsMaps = [...this.registry.needsMaps];
    const needsOptIn = GATED_PACKS.filter((pack) => this.optIns.has(pack));
    return {
      score,
      sources,
      locations,
      deferred,
      warnings: this.warnings,
      ...(needs.length ? { needs } : {}),
      ...(needsMaps.length ? { needsMaps } : {}),
      ...(needsOptIn.length ? { needsOptIn } : {}),
    };

    function labelOf(asset: string): string {
      const d = drafts.find((x) => "sample" in x.src && x.src.sample === asset);
      return d?.label ?? asset;
    }
  }

  /**
   * Orbit delay and reverb state: events that send to an effect set its
   * bus settings at their onset; a looping score starts in the state it ends in.
   */
  private orbitStates(
    drafts: Draft[],
    orbits: OrbitV2[],
    dense: (d: Draft) => number,
  ): void {
    const reverbs = new Set<string>();
    let reverbSeconds = 0;
    const seed = this.program.seed >>> 0;
    orbits.forEach((orbit, index) => {
      const defaults: Record<string, number | string | undefined> = {
        ...ORBIT_DEFAULTS,
        roomseed: seed,
      };
      // A looping score starts in the state it ends in: one pass finds that state, a
      // second pass from it records the changes.
      const first: Record<string, number | string> = {};
      const end: Record<string, number | string | undefined> = { ...defaults };
      for (const d of drafts) {
        if (dense(d) !== index) continue;
        for (const key of [
          ...(d.sendsDelay ? DELAY_STATE : []),
          ...(d.sendsReverb ? REVERB_STATE : []),
        ]) {
          const v = d.bus[key];
          if (v === undefined) continue;
          if (!(key in first)) first[key] = v;
          end[key] = v;
        }
      }
      const initial = this.program.loop ? end : { ...defaults, ...first };
      const state: Record<string, number | string | undefined> = { ...initial };
      const changes: OrbitChange[] = [];
      for (const d of drafts) {
        if (dense(d) !== index) continue;
        const keys = [
          ...(d.sendsDelay ? DELAY_STATE : []),
          ...(d.sendsReverb ? REVERB_STATE : []),
        ].filter((k) => d.bus[k] !== undefined);
        if (!keys.length) continue;
        const change: Record<string, number | string> = {};
        for (const key of keys) {
          const v = d.bus[key]!;
          if (state[key] !== v) {
            change[key] = v;
            state[key] = v;
          }
        }
        if (!Object.keys(change).length) continue;
        const last = changes[changes.length - 1];
        if (last && d.t - last.t < 0.01) Object.assign(last, change);
        else changes.push({ t: round(d.t), ...change });
      }
      for (const [key, v] of Object.entries(initial))
        if (v !== undefined && v !== defaults[key])
          (orbit as Record<string, unknown>)[key] = v;
      // Merged changes (10 ms apart or less) may end up changing nothing.
      const kept = changes.filter((c) => Object.keys(c).length > 1);
      // Reverb budget across the score.
      const sends = drafts.some((d) => dense(d) === index && d.sendsReverb);
      if (sends) {
        const config = (s: Record<string, unknown>) =>
          REVERB_STATE.map((k) => String(s[k] ?? defaults[k] ?? "")).join("|");
        const walk: Record<string, unknown> = { ...defaults, ...orbit };
        const configs = [config(walk)];
        for (const c of kept) {
          Object.assign(walk, c);
          configs.push(config(walk));
        }
        for (const c of configs)
          if (!reverbs.has(c)) {
            reverbs.add(c);
            reverbSeconds += Number(c.split("|")[0]) || 0;
          }
        if (
          reverbs.size > LIMITS.reverbs ||
          reverbSeconds > LIMITS.reverbSeconds
        )
          throw new CompileError(
            `The score needs ${reverbs.size} different reverbs (${round(reverbSeconds, 1)} s of room size); at most ${LIMITS.reverbs} and ${LIMITS.reverbSeconds} s are allowed.`,
          );
      }
      if (kept.length > LIMITS.orbitChanges) {
        this.warn(
          `changes:${index}`,
          `Orbit ${orbit.label} changes its effects more than ${LIMITS.orbitChanges} times; later changes are dropped.`,
        );
        kept.length = LIMITS.orbitChanges;
      }
      if (kept.length) orbit.changes = kept;
    });
  }
}

function firstOf(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

/** Compiles an evaluated program into a Score v2 plus the data the player and editor need. */
export function compileProgram(
  program: Program,
  options: CompileOptions = {},
): CompileResult {
  try {
    return new Compiler(program, options).compile();
  } catch (error) {
    // Mini-notation is parsed lazily, so its errors can surface anywhere a track is
    // queried (the loop length too); name their line wherever they come from.
    if (error instanceof MiniNotationError && program.source !== undefined)
      throw new CompileError(
        `Line ${lineColumn(program.source, error.position).line}: ${error.message}`,
      );
    throw error;
  }
}
