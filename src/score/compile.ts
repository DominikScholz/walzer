// Program (src/core/song.ts) → Score v2 (src/score/types.ts).
//
// 1. Each track's part is expanded into its notes over the song's bars (src/core/part.ts);
//    times turn into seconds with the tempo.
// 2. Each note's sound is resolved by the sample registry (src/score/samples.ts), and its
//    settings become the event's `p` (voice parameters only, defaults left out, envelopes
//    completed) and the state of the bus it plays into.
// 3. Buses are made dense, ducked tracks get their own bus and the events that
//    duck them, and every bus's delay and reverb settings become a timed list of changes.
//
// The compiler is pure: the same program always gives the same score.

import { SOUND_METHODS } from "../core/controls.ts";
import { expand, type PartNote } from "../core/part.ts";
import { NotationError } from "../core/notation.ts";
import { lineColumn } from "../core/run.ts";
import { withFetchedSounds } from "../core/samples.ts";
import { DEFAULT_MASTER, type Program } from "../core/song.ts";
import { midiOf } from "../core/theory.ts";
import {
  ARRAY_CONTROLS,
  CONSUMED,
  DELAY_STATE,
  KNOWN_CONTROLS,
  BUS_DEFAULTS,
  REVERB_STATE,
  SYNC_RATES,
  WORD_CONTROLS,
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
  type BusChange,
  type BusV2,
  type ParamValue,
  type ScoreV2,
  type SourceV2,
  type TrackV2,
} from "./types.ts";

/** A range of the song's code, `[start, end)`. */
export interface Location {
  start: number;
  end: number;
}

export interface CompileOptions {
  /** Overrides the song's length in bars. */
  bars?: number;
}

/** An event whose playback rate or loop needs the length of an asset loaded at runtime. */
export interface DeferredEvent {
  event: number;
  asset: string;
  /** `.set({ unit: "c" })`: the player sets `p.speed` = speed × the asset's length in seconds. */
  speed?: number;
  /** `loopBegin`/`loopEnd` as fractions; the player sets `src.loop` in seconds. */
  loop?: [number, number];
}

export interface CompileResult {
  score: ScoreV2;
  /** Where the player fetches each asset (url, license, root, loop). */
  sources: Record<string, AssetSource>;
  /** Where each event's steps were written, by event index (for editor highlighting). */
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
   * names without loading the pack: `samples('github:…')` would make them play.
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

const AMP_ENV = ["attack", "decay", "sustain", "release"] as const;
const FILTER_ENVS = ["lp", "hp", "bp"] as const;
const SYNTH_NOTE = 36;
const SAMPLE_ROOT = 36;
const ENGINE_ROOT = 48;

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

/** A MIDI number from a note value: numbers are MIDI, names as in `note()`. */
export function toMidi(value: unknown): number | undefined {
  return typeof value === "number" || typeof value === "string"
    ? midiOf(value)
    : undefined;
}

export const freqToMidi = (hz: number) => 69 + 12 * Math.log2(hz / 440);

// ---------------------------------------------------------------------------------------
// Compiler

interface Draft {
  t: number;
  d: number;
  track: number;
  order: number;
  busLabel: number | string;
  src: SourceV2;
  note?: number;
  p: Record<string, ParamValue>;
  /** Bus-layer controls of this event, and whether it sends to delay / reverb. */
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
  readonly barsPerSecond: number;
  readonly bars: number;
  readonly seconds: number;
  private order = 0;

  constructor(
    readonly program: Program,
    options: CompileOptions,
  ) {
    this.warnings = [...program.warnings];
    this.registry = new SampleRegistry({
      samples: program.samples.map(withFetchedSounds),
    });
    for (const url of this.registry.needsMaps)
      if (sampleMaps()[url] === null)
        this.warnings.push(
          `The sample map ${url} could not be loaded, so its sounds only fill gaps: Walzer's own sounds of the same names play instead.`,
        );
    this.barsPerSecond = program.bpm / 240;
    if (!(this.barsPerSecond >= 0.01 && this.barsPerSecond <= 10))
      throw new CompileError(`The tempo must be between 2.4 and 2400 bpm.`);
    this.bars = options.bars ?? program.bars;
    if (!(this.bars > 0 && this.bars <= LIMITS.bars))
      throw new CompileError(
        `A song has more than 0 and at most ${LIMITS.bars} bars.`,
      );
    this.seconds = this.bars / this.barsPerSecond;
    if (this.seconds > LIMITS.seconds)
      throw new CompileError(
        `The song lasts ${Math.round(this.seconds)} s; at most ${LIMITS.seconds} s are allowed.`,
      );
  }

  warn(key: string, message: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.warnings.push(message);
  }

  /** The notes of a track over the song. */
  notes(track: Program["tracks"][number], name: string): PartNote[] {
    try {
      return expand(track.part, {
        bars: this.bars,
        seed: this.program.seed >>> 0,
        loop: this.program.loop,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // A step that could not be read knows where it is written in the song's code.
      const offset = error instanceof NotationError ? error.offset : undefined;
      const source = this.program.source;
      const line =
        offset === undefined || source === undefined
          ? ""
          : `Line ${source.slice(0, offset).split("\n").length}: `;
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

  /** The track whose note is being compiled, for error messages. */
  private trackName = "";

  /** A word where a setting takes a number is a mistake: it is said at once. */
  private refuse(key: string, raw: string): never {
    const method =
      [...SOUND_METHODS].find(([, keys]) => keys.includes(key))?.[0] ?? key;
    const several = raw.includes(":")
      ? " Write several values as separate arguments: .adsr(0.01, 0.2, 0.5, 0.3)."
      : "";
    throw new CompileError(
      `Track "${this.trackName}": .${method}() takes a number for "${key}", not "${raw}".${several}`,
    );
  }

  /** The number of a setting that takes only numbers; nothing when it is not set. */
  private number(key: string, value: unknown): number | undefined {
    const raw = firstOf(value);
    const n = num(raw);
    if (n === undefined && typeof raw === "string") this.refuse(key, raw);
    return n;
  }

  /** One note → one event draft (or none, for a bank that lacks the sound). */
  event(note_: PartNote, track: number, trackName: string): Draft | undefined {
    this.trackName = trackName;
    const value = note_.values;

    const sound =
      value.sound === undefined ? undefined : String(firstOf(value.sound));
    if (sound === "~" || sound === "-" || sound === "_" || sound === "")
      return undefined;

    // Pitch.
    let note: number | undefined;
    const freq = num(firstOf(value.freq));
    if (freq !== undefined && freq > 0) note = freqToMidi(freq);
    else if (value.note !== undefined) note = toMidi(firstOf(value.note));

    const n = this.number("variant", value.variant);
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
    const gate = this.number("gate", value.gate);
    let d = (note_.length * (gate ?? 1)) / this.barsPerSecond;
    if (!(d > 0)) return undefined;
    d = Math.min(d, LIMITS.gate);
    let t = note_.start / this.barsPerSecond;
    const nudge = num(value.nudge);
    if (nudge) {
      t += nudge;
      if (this.program.loop)
        t = ((t % this.seconds) + this.seconds) % this.seconds;
      else if (t < 0) t = 0;
      else if (t >= this.seconds) return undefined;
    }

    // Controls.
    const p: Record<string, ParamValue> = {};
    const bus: Record<string, number | string> = {};
    const synth = resolved.kind === "synth";
    if (synth) Object.assign(p, resolved.params);
    for (const [key, raw] of Object.entries(value)) {
      if (CONSUMED.has(key)) continue;
      if (!KNOWN_CONTROLS.has(key)) {
        this.warn(
          `unknown-control:${key}`,
          `"${key}" is not a parameter of the score; it is ignored.`,
        );
        continue;
      }
      const sync = SYNC_RATES[key];
      if (sync) {
        const rate = this.number(key, raw);
        if (rate !== undefined) p[sync] = rate * this.barsPerSecond;
        continue;
      }
      const v = this.paramValue(key, raw);
      if (v !== undefined) p[key] = v;
    }
    if (resolved.kind === "sample" && resolved.level !== undefined)
      p.gain =
        (typeof p.gain === "number"
          ? p.gain
          : (VOICE_DEFAULTS.gain as number)) * resolved.level;

    // Bus state carried by this event.
    for (const key of [...DELAY_STATE, ...REVERB_STATE]) {
      const raw = value[key];
      if (raw === undefined) continue;
      if (key === "ir") {
        const ir = this.impulse(raw, value.irvariant);
        if (ir) bus.ir = ir;
        continue;
      }
      const v =
        key === "roomtype" && typeof raw === "string" && num(raw) === undefined
          ? raw
          : this.number(key, raw);
      if (v !== undefined) bus[key] = v;
    }
    const delaysync = this.number("delaysync", value.delaysync);
    if (delaysync !== undefined) bus.delaytime = delaysync / this.barsPerSecond;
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
        gate !== undefined ||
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

    const busLabel = this.number("bus", value.bus) ?? 1;

    return {
      t,
      d,
      track,
      order: this.order++,
      busLabel,
      src,
      ...(note === undefined ? {} : { note: round(note, 4) }),
      p,
      bus,
      sendsDelay,
      sendsReverb,
      ...(note_.sites.length
        ? { locations: note_.sites.map(([start, end]) => ({ start, end })) }
        : {}),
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
        `list:${key}`,
        `"${key}" takes one value, not a list; the first one is used.`,
      );
      return this.paramValue(key, raw[0]);
    }
    if (typeof raw === "number") return Number.isFinite(raw) ? raw : undefined;
    if (typeof raw === "boolean") return raw ? 1 : 0;
    if (typeof raw === "string") {
      const n = num(raw);
      if (n !== undefined) return n;
      if (!WORD_CONTROLS.has(key)) this.refuse(key, raw);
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
      { by: string; depth: number; attack: number }
    >();
    const names = new Set<string>();
    program.tracks.forEach((track, index) => {
      let name = track.name.trim().slice(0, 60) || `track${index + 1}`;
      while (names.has(name)) name = `${name}'`.slice(-60);
      names.add(name);
      const intensity = track.intensity;
      for (const note of this.notes(track, name)) {
        const value = note.values;
        if (typeof value.duckedby === "string") {
          const by = value.duckedby;
          const depth = num(firstOf(value.duckdepth)) ?? 0.4;
          const attack = num(firstOf(value.duckattack)) ?? 0.18;
          const first = ducked.get(index);
          if (!first) {
            ducked.set(index, { by, depth, attack });
          } else if (
            by !== first.by ||
            Math.abs(depth - first.depth) > 1e-6 ||
            Math.abs(attack - first.attack) > 1e-6
          ) {
            this.warn(
              `duck-varies:${index}`,
              `.duck() on track "${name}" varies across notes; only the first note's settings (${first.depth}, ${first.attack}, "${first.by}") are used.`,
            );
          }
        }
        const draft = this.event(note, index, name);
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

    // Dense buses: the program's bus numbers in ascending order, then one
    // bus per ducked track.
    const labels = [...new Set(drafts.map((d) => d.busLabel))].sort((a, b) =>
      typeof a === "number" && typeof b === "number"
        ? a - b
        : String(a).localeCompare(String(b)),
    );
    if (!labels.length) labels.push(1);
    const busOf = new Map<number | string, number>(
      labels.map((l, i) => [l, i]),
    );
    const busLabels: (number | string)[] = [...labels];
    const duckBus = new Map<number, number>();
    // By track name, so that lane order (which intensity groups change) leaves buses alone.
    const byName = [...ducked.keys()].sort((a, b) =>
      tracks[a]!.name < tracks[b]!.name ? -1 : 1,
    );
    for (const trackIndex of byName) {
      const sample = drafts.find((d) => d.track === trackIndex);
      const base = sample?.busLabel ?? labels[0]!;
      duckBus.set(trackIndex, busLabels.length);
      busLabels.push(`${base}:${tracks[trackIndex]!.name}`);
    }
    if (busLabels.length > LIMITS.buses)
      throw new CompileError(
        `A score has at most ${LIMITS.buses} buses; this one needs ${busLabels.length}.`,
      );
    const dense = (d: Draft) => duckBus.get(d.track) ?? busOf.get(d.busLabel)!;

    // Duck triggers: `.duck()` (kick events, or the events of the named track) and an
    // event's own `duckbus` (the buses it ducks, by number).
    const trackNames = tracks.map((t) => t.name);
    for (const [index, duck] of ducked)
      if (duck.by !== "kick" && !trackNames.includes(duck.by))
        this.warn(
          `duck:${duck.by}`,
          `.duck() of "${trackNames[index]}" names the track "${duck.by}", which the song does not have; nothing ducks it.`,
        );
    for (const d of drafts) {
      const targets: number[] = [];
      const depth: number[] = [];
      const attack: number[] = [];
      const onset: number[] = [];
      const explicit = d.p.duckbus;
      if (explicit !== undefined) {
        const list = Array.isArray(explicit) ? explicit : [explicit];
        const at = (key: string, i: number, fallback: number) => {
          const v = d.p[key];
          if (Array.isArray(v)) return v[i] ?? v[v.length - 1] ?? fallback;
          return typeof v === "number" ? v : fallback;
        };
        list.forEach((label, i) => {
          const target = busOf.get(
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
        targets.push(duckBus.get(trackIndex)!);
        depth.push(duck.depth);
        attack.push(duck.attack);
        onset.push(0.001);
      }
      delete d.p.duckbus;
      delete d.p.duckdepth;
      delete d.p.duckattack;
      delete d.p.duckonset;
      if (targets.length) {
        d.p.duckbus = targets;
        d.p.duckdepth = depth;
        d.p.duckattack = attack;
        d.p.duckonset = onset;
      }
    }

    // Order: by onset; ties keep track order, then compiler order.
    drafts.sort((a, b) => a.t - b.t || a.track - b.track || a.order - b.order);

    const buses: BusV2[] = busLabels.map((label) => ({ label }));
    this.busStates(drafts, buses, dense, trackNames);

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
      const bus = dense(d);
      const t = Math.min(round(d.t), round(this.seconds - 1e-6));
      const event: EventV2 = {
        t,
        d: Math.max(round(d.d), 1e-6),
        track: d.track,
        ...(bus ? { bus } : {}),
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
      bpm: program.bpm,
      bars: this.bars,
      seconds: this.seconds,
      ...(program.loop ? {} : { loop: false, tail: program.tail }),
      seed: program.seed >>> 0,
      ...(program.maxPolyphony ? { maxPolyphony: program.maxPolyphony } : {}),
      master: program.master ?? { ...DEFAULT_MASTER },
      tracks,
      buses,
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
   * Bus delay and reverb state: events that send to an effect set its
   * bus settings at their onset; a looping score starts in the state it ends in.
   */
  private busStates(
    drafts: Draft[],
    buses: BusV2[],
    dense: (d: Draft) => number,
    trackNames: string[],
  ): void {
    const reverbs = new Set<string>();
    let reverbSeconds = 0;
    const seed = this.program.seed >>> 0;
    buses.forEach((bus, index) => {
      const defaults: Record<string, number | string | undefined> = {
        ...BUS_DEFAULTS,
        roomseed: seed,
      };
      // A looping score starts in the state it ends in: one pass finds that state, a
      // second pass from it records the changes.
      const first: Record<string, number | string> = {};
      const end: Record<string, number | string | undefined> = { ...defaults };
      const byTrack = new Map<string, Map<number, (number | string)[]>>();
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
          let tracksForKey = byTrack.get(key);
          if (!tracksForKey) byTrack.set(key, (tracksForKey = new Map()));
          let vals = tracksForKey.get(d.track);
          if (!vals) tracksForKey.set(d.track, (vals = []));
          if (!vals.some((prev) => sameBusValue(prev, v))) vals.push(v);
        }
      }
      for (const [key, tracksForKey] of byTrack) {
        if (tracksForKey.size < 2) continue;
        const entries = [...tracksForKey.entries()];
        const [firstTrack, firstVals] = entries[0]!;
        for (let i = 1; i < entries.length; i++) {
          const [otherTrack, otherVals] = entries[i]!;
          const mismatch = findBusMismatch(firstVals, otherVals);
          if (mismatch) {
            this.warn(
              `bus-conflict:${index}:${key}`,
              `Bus ${bus.label}: tracks "${trackNames[firstTrack]}" and "${trackNames[otherTrack]}" set different "${key}" values (${mismatch[0]} vs ${mismatch[1]}); match them or move one track to another .bus().`,
            );
            break;
          }
        }
      }
      const initial = this.program.loop ? end : { ...defaults, ...first };
      const state: Record<string, number | string | undefined> = { ...initial };
      const changes: BusChange[] = [];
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
        else
          changes.push({
            t: Math.min(round(d.t), round(this.seconds - 1e-6)),
            ...change,
          });
      }
      for (const [key, v] of Object.entries(initial))
        if (v !== undefined && v !== defaults[key])
          (bus as Record<string, unknown>)[key] = v;
      // Merged changes (10 ms apart or less) may end up changing nothing.
      const kept = changes.filter((c) => Object.keys(c).length > 1);
      // Reverb budget across the score.
      const sends = drafts.some((d) => dense(d) === index && d.sendsReverb);
      if (sends) {
        const config = (s: Record<string, unknown>) =>
          REVERB_STATE.map((k) => String(s[k] ?? defaults[k] ?? "")).join("|");
        const walk: Record<string, unknown> = { ...defaults, ...bus };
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
      if (kept.length > LIMITS.busChanges) {
        this.warn(
          `changes:${index}`,
          `Bus ${bus.label} changes its effects more than ${LIMITS.busChanges} times; later changes are dropped.`,
        );
        kept.length = LIMITS.busChanges;
      }
      if (kept.length) bus.changes = kept;
    });
  }
}

function firstOf(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

function sameBusValue(a: number | string, b: number | string): boolean {
  return typeof a === "number" && typeof b === "number"
    ? Math.abs(a - b) <= 1e-6
    : a === b;
}

function findBusMismatch(
  a: readonly (number | string)[],
  b: readonly (number | string)[],
): readonly [number | string, number | string] | undefined {
  const n = Math.max(a.length, b.length);
  for (let k = 0; k < n; k++) {
    const va = a[k] ?? a[a.length - 1]!;
    const vb = b[k] ?? b[b.length - 1]!;
    if (!sameBusValue(va, vb)) return [va, vb];
  }
  return undefined;
}

/** Compiles a program into a Score v2 plus the data the player and editor need. */
export function compileProgram(
  program: Program,
  options: CompileOptions = {},
): CompileResult {
  try {
    return new Compiler(program, options).compile();
  } catch (error) {
    if (
      error instanceof NotationError &&
      error.offset !== undefined &&
      program.source !== undefined
    )
      throw new CompileError(
        `Line ${lineColumn(program.source, error.offset).line}: ${error.message}`,
      );
    throw error;
  }
}
