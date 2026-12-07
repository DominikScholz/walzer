// Sound names → sound sources. The score compiler asks the registry what `s` (with `bank`,
// `n` and the note) means, and gets back a synth wave or a concrete sample asset with its
// root pitch and loop. Every asset it hands out is also listed with the URL the player
// fetches it from, so the player never needs to know about banks, packs or zones.
//
// Where sounds come from, in lookup order:
//
// 1. Synth waveforms (`sawtooth`, `supersaw`, `white`, `z_sine`, …).
// 2. `samples()` sources with `overwrite` (the default, except for the opt-in packs), the
//    latest call first: the program's own `samples({...})` maps, and sample maps loaded by
//    address once the host has fetched them (`needsMaps`). Then Walzer's synth presets
//    (`bass`, `keys`, `pad`, `pluck`, … mapped onto a wave plus default controls).
// 3. Bundled sounds: uzu-drumkit (Unlicense) for `bd sd hh oh cp rim cr rd lt mt ht cb sh
//    tb misc`, Walzer's named sounds (`kick`, `snare`, `grand`, `piano`, `warmPad`, …).
// 4. On demand, fetched by the player only when a track names them: FluidR3 `gm_*`
//    soundfonts (MIT; the ones Walzer bundles resolve to the bundled files) and VCSL
//    instruments (CC0).
// 5. `samples()` sources with `overwrite: false`: they add the names Walzer does not have
//    itself. That is the default for the packs without a permissive licence, the opt-in
//    packs whose file lists ship with Walzer, which resolve only when the program loads
//    them with the `samples()` line in OPT_IN (src/score/opt-in.ts): Dirt-Samples and the
//    drum machines pack. A `.bank()` looks in the sources of step 2, then of step 5.
// 6. `samples()` sources whose sample map is not known at compile time: the player looks
//    the name up in their sample map. A source with `overwrite` waits here only until its
//    map arrives, or for good when it cannot be fetched (with a warning).
//
// Anything else is unknown: the compiler warns and plays a sine at the note's pitch. A
// name or bank that the two opt-in packs hold stays unknown (or missing), or is looked up
// only in the program's other manifests, until the program loads the pack; the result
// then names the pack (`optIn`) and the warning names the line that loads it. Their audio
// has no verified licence: Walzer fetches it at runtime, never bundles it, does not write
// it to its sample cache and requests it with `no-store`.

import bundled from "./packs/bundled.json";
import {
  samplePacks,
  type FluidPack,
  type MachinePack,
  type PackName,
  type SamplePacks,
} from "./packs.ts";
import type { ParamValue, WaveName } from "./types.ts";
import {
  DIRT_LICENSE,
  MACHINES_LICENSE,
  OPT_IN,
  OPT_IN_REPOS,
  gatedMessage,
  type GatedPack,
} from "./opt-in.ts";

export * from "./opt-in.ts";

/** Where the player gets an asset. */
export interface AssetSource {
  /** Absolute URL, or a path relative to the app's base URL for bundled files. */
  url?: string;
  /** `wav`/`flac`/`audio` files are decoded as they are; `webaudiofont` holds base64 zones. */
  format: "wav" | "flac" | "audio" | "webaudiofont";
  /** Zone index inside a WebAudioFont file. */
  zone?: number;
  /** Runtime lookup: sample maps (manifest URLs) to search for `name`, variant `n`. */
  manifests?: string[];
  name?: string;
  n?: number;
  license: string;
  /** True for files shipped with Walzer. */
  bundled?: boolean;
  /** Start of the bundled file's SHA-256: changes whenever its bytes do. */
  hash?: string;
  /** MIDI pitch at rate 1, when the source declares one. */
  root?: number;
  /** Sustain loop in seconds. */
  loop?: [number, number];
  /** PCM metadata, known for bundled files only (the player reads the rest on load). */
  sampleRate?: number;
  frames?: number;
  channels?: number;
}

export type Resolved =
  | {
      kind: "synth";
      wave: WaveName;
      /** Default controls of a Walzer preset; event controls override them. */
      params: Record<string, ParamValue>;
    }
  | {
      kind: "sample";
      asset: string;
      source: AssetSource;
      /** Display name, `bd:3`. */
      label: string;
      root?: number;
      loop?: [number, number];
      /** Soundfonts and looping samples are gated; plain samples ring to their end. */
      gated: boolean;
      /** Sample sets that declare pitches pick the file nearest to the note. */
      pitched: boolean;
      /** Output level before `gain` (the reference plays soundfonts at its synth level, 0.3). */
      level?: number;
      /** Length in seconds, when known at compile time. */
      seconds?: number;
      /**
       * Found only in a loaded manifest, while an opt-in pack the program does not load
       * also holds the name.
       */
      optIn?: GatedPack;
    }
  /**
   * The name exists in no source: warn and play a sine. `optIn`: an opt-in pack holds it,
   * but the program does not load that pack.
   */
  | { kind: "unknown"; optIn?: GatedPack }
  /** A bank lacks this sound: warn and drop the event. */
  | { kind: "missing"; name: string; optIn?: GatedPack };

export interface ResolveOptions {
  n?: number;
  note?: number;
  bank?: string;
}

/** The sample sources of a program that matter here. */
export interface RegistryInput {
  samples: readonly SampleSourceLike[];
  soundAliases?: Readonly<Record<string, string>>;
  bankAliases?: Readonly<Record<string, string>>;
}

type SampleFiles = Record<string, { url: string; note?: number }[]>;
type SampleSourceLike = (
  | {
      kind: "github";
      user: string;
      repo: string;
      manifest: string;
      sounds?: SampleFiles;
    }
  | { kind: "url"; manifest: string; sounds?: SampleFiles }
  | { kind: "map"; sounds: SampleFiles }
) & { overwrite?: boolean };

/** A source the lookup consults: a sample map (numbered in call order) or an opt-in pack. */
type Layer = { id: number; sounds: SampleFiles } | GatedPack;

// ---------------------------------------------------------------------------------------
// Synths

const WAVES: Record<string, WaveName> = {
  sine: "sine",
  sin: "sine",
  triangle: "triangle",
  tri: "triangle",
  sawtooth: "sawtooth",
  saw: "sawtooth",
  square: "square",
  sqr: "square",
  pulse: "pulse",
  supersaw: "supersaw",
  user: "user",
  white: "white",
  pink: "pink",
  brown: "brown",
  crackle: "crackle",
  z_sine: "z_sine",
  z_sawtooth: "z_sawtooth",
  z_square: "z_square",
  z_tan: "z_tan",
  z_noise: "z_noise",
  z_triangle: "z_sine",
  bytebeat: "bytebeat",
};

/**
 * Walzer's synth presets from the v1 instrument table, each a wave plus default controls
 * (complete envelopes, so the "one envelope control replaces the defaults" rule never
 * applies half-way). v1's FM preset becomes `sine` with `fmi`/`fmh`; `pad` becomes a
 * three-voice supersaw.
 */
export const SYNTH_PRESETS: Record<
  string,
  { wave: WaveName; params: Record<string, ParamValue> }
> = {
  keys: {
    wave: "sine",
    params: {
      fmi: 1.2,
      fmh: 2,
      attack: 0.004,
      decay: 0.6,
      sustain: 0.12,
      release: 0.45,
      cutoff: 9000,
    },
  },
  bell: {
    wave: "sine",
    params: {
      fmi: 2.5,
      fmh: 3.5,
      attack: 0.002,
      decay: 1.4,
      sustain: 0.03,
      release: 1.2,
      cutoff: 9000,
    },
  },
  bass: {
    wave: "sawtooth",
    params: {
      attack: 0.008,
      decay: 0.22,
      sustain: 0.25,
      release: 0.09,
      cutoff: 950,
    },
  },
  sub: {
    wave: "sine",
    params: {
      attack: 0.005,
      decay: 0.15,
      sustain: 0.65,
      release: 0.1,
      cutoff: 500,
    },
  },
  lead: {
    wave: "square",
    params: {
      attack: 0.008,
      decay: 0.14,
      sustain: 0.3,
      release: 0.18,
      cutoff: 2600,
    },
  },
  pluck: {
    wave: "triangle",
    params: {
      attack: 0.002,
      decay: 0.22,
      sustain: 0.06,
      release: 0.16,
      cutoff: 5000,
    },
  },
  pad: {
    wave: "supersaw",
    params: {
      attack: 0.45,
      decay: 0.7,
      sustain: 0.65,
      release: 1.8,
      cutoff: 1800,
      unison: 3,
      detune: 0.14,
      spread: 0.5,
    },
  },
  kickSynth: {
    wave: "kick",
    params: { attack: 0.001, decay: 0.35, sustain: 0, release: 0.02 },
  },
  snareSynth: {
    wave: "snare",
    params: { attack: 0.001, decay: 0.16, sustain: 0, release: 0.02 },
  },
  hatSynth: {
    wave: "hat",
    params: { attack: 0.001, decay: 0.045, sustain: 0, release: 0.005 },
  },
  clap: {
    wave: "clap",
    params: { attack: 0.001, decay: 0.13, sustain: 0, release: 0.02 },
  },
  zzfx: {
    wave: "zzfx",
    params: { attack: 0.001, decay: 0.001, sustain: 0.8, release: 0.1 },
  },
};

// ---------------------------------------------------------------------------------------
// Bundled sounds

type BundledAsset = {
  file: string;
  sampleRate: number;
  frames: number;
  channels: number;
  license: string;
  hash?: string;
};
type Zone = {
  asset: string;
  low: number;
  high: number;
  root: number;
  loop?: number[];
};

const ASSETS = bundled.assets as Record<string, BundledAsset>;
const INSTRUMENTS = bundled.instruments as Record<string, Zone[]>;
const VOX = bundled.vox as Record<string, { root: number; loop?: number[] }>;
const UZU = bundled.uzu as Record<string, string[]>;

/** Walzer's one-shot sample names (v1), each one bundled file. */
const WALZER_SAMPLES: Record<string, string> = {
  kick: "sp-bd-haus",
  kick808: "sp-bd-808",
  kickSoft: "sp-bd-jazz",
  snare: "sp-sn-dolf",
  snareSoft: "sp-drum-snare-soft",
  snareElectronic: "sp-sn-generic",
  hat: "sp-drum-cymbal-closed",
  openhat: "sp-drum-cymbal-open",
  crash: "sp-drum-splash-soft",
  tom: "sp-drum-tom-mid-hard",
  snap: "sp-perc-snap2",
  swoosh: "sp-ambi-swoosh",
  pulseKick: "pulse-kick",
  kalimba: "kalimba",
  glass: "glass",
  shaker: "shaker",
  // `rim` is uzu-drumkit's rim shot (the reference's name); Walzer's own click stays here.
  rimclick: "rim",
};

/** Walzer's recorded instruments with zones, and whether their notes are gated. */
const WALZER_ZONED: Record<string, { zones: string; gated: boolean }> = {
  grand: { zones: "grand", gated: false },
  // The reference's `piano` is a sampled grand; Walzer plays its CC0 Kawai recordings.
  piano: { zones: "grand", gated: false },
  tubularBells: { zones: "tubularBells", gated: false },
  tubularbells: { zones: "tubularBells", gated: false },
  timpani: { zones: "timpani", gated: false },
  timpaniRoll: { zones: "timpaniRoll", gated: true },
  gong: { zones: "gong", gated: false },
  cymbalSwell: { zones: "cymbalSwell", gated: false },
  bassDrum: { zones: "bassDrum", gated: false },
  warmPad: { zones: "warmPad", gated: true },
  brassChord: { zones: "brassChord", gated: true },
  brassLead: { zones: "brassLead", gated: true },
  // VCSL names: the same recordings the reference fetches, fewer of them, tuned as measured.
  vibraphone: { zones: "vibraphone", gated: false },
  harp: { zones: "harp", gated: false },
  marimba: { zones: "marimba", gated: false },
  kalimba_tanzania: { zones: "kalimba_tanzania", gated: false },
};

const VOX_NAMES: Record<string, string> = {
  voxAh: "vox-ah",
  voxOh: "vox-oh",
  voxEh: "vox-eh",
  voxOo: "vox-oo",
};

/** FluidR3 files whose zones ship with Walzer (same zones, converted to WAV). */
const BUNDLED_FONTS: Record<string, string> = {
  "0000_FluidR3_GM_sf2_file.js": "piano",
  "0891_FluidR3_GM_sf2_file.js": "warmPad",
  "0621_FluidR3_GM_sf2_file.js": "brassChord",
  "0631_FluidR3_GM_sf2_file.js": "brassLead",
};

// ---------------------------------------------------------------------------------------
// On-demand packs (./packs.ts: their indexes load when something needs them)

type FontVariant = FluidPack["programs"][string][number];
const EMPTY = { base: "", license: "", sounds: {}, programs: {} };
const FONT_ALIASES: Record<string, string> = {
  piano: "acoustic_grand_piano",
  epiano: "epiano1",
  electric_piano_1: "epiano1",
  electric_piano_2: "epiano2",
  organ: "drawbar_organ",
  guitar: "acoustic_guitar_nylon",
  bass: "acoustic_bass",
  strings: "string_ensemble_1",
  choir: "choir_aahs",
};

/** The packs that have arrived, with empty stand-ins for the rest (for the catalog). */
function loadedPacks(): Required<SamplePacks> {
  const packs = samplePacks();
  return {
    fluid: packs.fluid ?? EMPTY,
    vcsl: packs.vcsl ?? EMPTY,
    dirt: packs.dirt ?? EMPTY,
    machines: packs.machines ?? EMPTY,
  };
}

/** Case-insensitive bank names and their short forms (`tr909` → `RolandTR909`). */
const bankCache = new WeakMap<MachinePack, Map<string, string>>();
function banksOf(pack: MachinePack): Map<string, string> {
  let banks = bankCache.get(pack);
  if (banks) return banks;
  banks = new Map();
  for (const name of Object.keys(pack.sounds)) {
    const machine = name.slice(0, name.indexOf("_"));
    banks.set(machine.toLowerCase(), machine);
    const short = /^[A-Z][a-z]+([A-Z0-9].*)$/.exec(machine)?.[1];
    if (short && !banks.has(short.toLowerCase()))
      banks.set(short.toLowerCase(), machine);
  }
  bankCache.set(pack, banks);
  return banks;
}

/** The pack's key for `bank_sound`, with the bank in any case or short form. */
function machineKey(pack: MachinePack, name: string): string | undefined {
  if (pack.sounds[name]) return name;
  const cut = name.indexOf("_");
  const bank =
    cut > 0 ? banksOf(pack).get(name.slice(0, cut).toLowerCase()) : undefined;
  const key = bank && `${bank}${name.slice(cut)}`;
  return key && pack.sounds[key] ? key : undefined;
}

/** `a/b c/d#e` → `a/b%20c/d%23e`. */
const encodePath = (path: string) =>
  path.split("/").map(encodeURIComponent).join("/");

/** Variant index: wraps, counts from the end when negative, rounds to the nearest. */
export function variantIndex(n: number | undefined, count: number): number {
  const i = Math.round(Number.isFinite(n) ? (n as number) : 0);
  return ((i % count) + count) % count;
}

function nearest<T>(
  items: readonly T[],
  pitch: (item: T) => number,
  note: number,
): T {
  let best = items[0] as T;
  for (const item of items)
    if (Math.abs(pitch(item) - note) < Math.abs(pitch(best) - note))
      best = item;
  return best;
}

/** The zone that holds `note`: the first whose range includes it, else the nearest. */
function zoneFor<Z extends { low: number; high: number }>(
  zones: readonly Z[],
  note: number,
): number {
  const exact = zones.findIndex((z) => note >= z.low && note < z.high + 1);
  if (exact >= 0) return exact;
  let best = 0;
  const distance = (z: Z) => (note < z.low ? z.low - note : note - z.high);
  zones.forEach((z, i) => {
    if (distance(z) < distance(zones[best]!)) best = i;
  });
  return best;
}

/** Soundfonts play at the reference's synth level (measured: 10 dB below a sample at gain 1). */
const SOUNDFONT_LEVEL = 0.3;

/** Default pitch for choosing a file of a pitched set when the event has no note. */
const DEFAULT_PITCHED_NOTE = 48;

const KNOWN_GITHUB: Record<string, GatedPack | "uzu"> = {
  ...OPT_IN_REPOS,
  "tidalcycles/uzu-drumkit": "uzu",
};

// ---------------------------------------------------------------------------------------
// Registry

export class SampleRegistry {
  /** Sources with `overwrite`: before Walzer's own sounds, the latest call first. */
  private readonly before: Layer[] = [];
  /** Sources without it: after Walzer's own sounds, FluidR3 and VCSL. */
  private readonly after: Layer[] = [];
  private readonly packs = new Set<GatedPack>();
  private readonly manifests: string[] = [];
  private readonly soundAliases: Readonly<Record<string, string>>;
  private readonly bankAliases: Readonly<Record<string, string>>;
  /** Every asset handed out, by id. */
  readonly sources = new Map<string, AssetSource>();
  /**
   * Packs a lookup needed that have not loaded (./packs.ts). Names they hold resolved as
   * unknown; load them and compile again.
   */
  readonly needs = new Set<PackName>();
  /**
   * Sample maps by address (manifest URLs) whose sounds replace Walzer's own but whose list
   * has not arrived (src/score/packs.ts): until then they only fill gaps at runtime.
   */
  readonly needsMaps = new Set<string>();

  constructor(input: RegistryInput = { samples: [] }) {
    this.soundAliases = input.soundAliases ?? {};
    this.bankAliases = input.bankAliases ?? {};
    let maps = 0;
    for (const source of input.samples) {
      const known =
        source.kind === "github"
          ? KNOWN_GITHUB[`${source.user}/${source.repo}`.toLowerCase()]
          : undefined;
      if (known === "uzu") continue; // Walzer's own drums, bundled already.
      // Packs without a permissive licence add names only, unless the program says otherwise.
      const layers = (source.overwrite ?? !known) ? this.before : this.after;
      if (known) {
        this.packs.add(known);
        layers.unshift(known);
      } else if (source.kind === "map" || source.sounds)
        layers.unshift({ id: maps++, sounds: source.sounds! });
      else {
        this.manifests.unshift(source.manifest);
        if (layers === this.before) this.needsMaps.add(source.manifest);
      }
    }
  }

  /** A pack's index, or undefined (and noted in `needs`) when it has not loaded. */
  private pack<K extends PackName>(name: K): SamplePacks[K] | undefined {
    const pack = samplePacks()[name];
    if (!pack) this.needs.add(name);
    return pack;
  }

  /** True when `name` is a synth wave or preset. */
  isSynth(name: string): boolean {
    return name in WAVES || name in SYNTH_PRESETS;
  }

  /** Resolves a sound name (the `s` control) to a source. */
  resolve(rawName: string, options: ResolveOptions = {}): Resolved {
    const name = this.soundAliases[rawName] ?? rawName;
    if (options.bank) {
      const bank = this.bankAliases[options.bank] ?? options.bank;
      const full = `${bank}_${name}`;
      // The program's maps and loaded packs; Walzer has no banks of its own.
      const found = this.layered(
        [...this.before, ...this.after],
        full,
        options,
      );
      if (found) return found;
      const optIn = this.gatedPack(full);
      const runtime = this.runtime(full, options, optIn);
      if (runtime) return runtime;
      return { kind: "missing", name: full, ...(optIn ? { optIn } : {}) };
    }
    const wave = WAVES[name];
    if (wave) return { kind: "synth", wave, params: {} };
    const own = this.layered(this.before, name, options);
    if (own) return own;
    const preset = SYNTH_PRESETS[name];
    if (preset)
      return { kind: "synth", wave: preset.wave, params: preset.params };
    const bundledHit = this.bundledSound(name, options);
    if (bundledHit) return bundledHit;
    // `gm_*` names are soundfonts: wait for that index alone, not every other pack too.
    if (name.startsWith("gm_") && !this.pack("fluid"))
      return { kind: "unknown" };
    const found =
      this.font(name, options) ??
      this.vcsl(name, options) ??
      this.layered(this.after, name, options);
    if (found) return found;
    const optIn = this.gatedPack(name);
    const runtime = this.runtime(name, options, optIn);
    if (runtime) return runtime;
    return optIn ? { kind: "unknown", optIn } : { kind: "unknown" };
  }

  /** The opt-in pack that holds `name` when the program has not loaded it. */
  private gatedPack(name: string): GatedPack | undefined {
    if (!this.packs.has("dirt") && this.pack("dirt")?.sounds[name]?.length)
      return "dirt";
    if (!this.packs.has("machines")) {
      const machines = this.pack("machines");
      if (machines && machineKey(machines, name)) return "machines";
    }
    return undefined;
  }

  /** The first of `layers` that holds `name`. */
  private layered(
    layers: readonly Layer[],
    name: string,
    options: ResolveOptions,
  ): Resolved | undefined {
    for (const layer of layers) {
      const found =
        layer === "dirt"
          ? this.dirt(name, options)
          : layer === "machines"
            ? this.machine(name, options)
            : this.fromMap(layer, name, options);
      if (found) return found;
    }
    return undefined;
  }

  /** A sample map of the program's (`samples({...})`, or one fetched by address). */
  private fromMap(
    { id, sounds }: { id: number; sounds: SampleFiles },
    name: string,
    options: ResolveOptions,
  ): Resolved | undefined {
    const files = sounds[name];
    if (!files?.length) return undefined;
    const pitched = files.some((f) => f.note !== undefined);
    const index = pitched
      ? files.indexOf(
          nearest(
            files.filter((f) => f.note !== undefined),
            (f) => f.note!,
            options.note ?? DEFAULT_PITCHED_NOTE,
          ),
        )
      : variantIndex(options.n, files.length);
    const file = files[index]!;
    return this.sample(`smp${id}/${name}/${index}`, {
      source: {
        url: file.url,
        format: "audio",
        license: "unknown (loaded by samples())",
      },
      label: pitched ? name : `${name}:${index}`,
      root: file.note,
      pitched,
    });
  }

  private bundledSound(
    name: string,
    options: ResolveOptions,
  ): Resolved | undefined {
    const kit = UZU[name];
    if (kit) {
      const index = variantIndex(options.n, kit.length);
      return this.bundledAsset(kit[index]!, `${name}:${index}`);
    }
    const one = WALZER_SAMPLES[name];
    if (one) return this.bundledAsset(one, name);
    const vox = VOX_NAMES[name];
    if (vox) {
      const chop = VOX[vox]!;
      return this.bundledAsset(vox, name, {
        root: chop.root,
        loop: chop.loop as [number, number] | undefined,
        gated: chop.loop !== undefined,
      });
    }
    const zoned = WALZER_ZONED[name];
    if (zoned) {
      const zones = INSTRUMENTS[zoned.zones]!;
      const zone = zones[zoneFor(zones, options.note ?? DEFAULT_PITCHED_NOTE)]!;
      return this.bundledAsset(zone.asset, name, {
        root: zone.root,
        loop: zone.loop as [number, number] | undefined,
        gated: zoned.gated || zone.loop !== undefined,
        pitched: true,
      });
    }
    return undefined;
  }

  private bundledAsset(
    id: string,
    label: string,
    extra: {
      root?: number;
      loop?: [number, number];
      gated?: boolean;
      pitched?: boolean;
      level?: number;
    } = {},
  ): Resolved {
    const asset = ASSETS[id];
    if (!asset)
      throw new Error(`Bundled asset ${id} is missing from the index.`);
    return this.sample(id, {
      source: {
        url: `audio/${asset.file}`,
        format: asset.file.endsWith(".flac") ? "flac" : "wav",
        ...(asset.hash ? { hash: asset.hash } : {}),
        license: asset.license,
        bundled: true,
        sampleRate: asset.sampleRate,
        frames: asset.frames,
        channels: asset.channels,
      },
      label,
      ...extra,
      seconds: asset.frames / asset.sampleRate,
    });
  }

  /** `gm_*` General MIDI soundfonts (FluidR3). `n` picks one of the program's variants. */
  private font(name: string, options: ResolveOptions): Resolved | undefined {
    if (!name.startsWith("gm_")) return undefined;
    const fluid = this.pack("fluid");
    if (!fluid) return undefined;
    const key = name.slice(3);
    const variants = fluid.programs[FONT_ALIASES[key] ?? key];
    if (!variants?.length) return undefined;
    const index = variantIndex(options.n, variants.length);
    const variant = variants[index]!;
    const note = options.note ?? DEFAULT_PITCHED_NOTE;
    const z = zoneFor(variant.zones, note);
    const zone = variant.zones[z]!;
    const loop = zone.loop as [number, number] | undefined;
    const local = BUNDLED_FONTS[variant.file];
    if (local) {
      const bundledZone = INSTRUMENTS[local]![z];
      if (bundledZone)
        return this.bundledAsset(bundledZone.asset, `${name}:${index}`, {
          root: bundledZone.root,
          loop: bundledZone.loop as [number, number] | undefined,
          gated: true,
          pitched: true,
          level: SOUNDFONT_LEVEL,
        });
    }
    return this.sample(`gm/${key}/${index}/${z}`, {
      source: {
        url: fluid.base + variant.file,
        format: "webaudiofont",
        zone: z,
        license: fluid.license,
      },
      label: `${name}:${index}`,
      root: zone.root,
      loop,
      gated: true,
      pitched: true,
      level: SOUNDFONT_LEVEL,
    });
  }

  private vcsl(name: string, options: ResolveOptions): Resolved | undefined {
    const vcslPack = this.pack("vcsl");
    const entry = vcslPack?.sounds[name];
    if (!vcslPack || !entry) return undefined;
    const base = vcslPack.base + encodePath(entry.dir);
    if (entry.notes) {
      const note = options.note ?? DEFAULT_PITCHED_NOTE;
      const pick = nearest(entry.notes, ([pitch]) => pitch, note);
      const index = entry.notes.indexOf(pick);
      return this.sample(`vcsl/${name}/${index}`, {
        source: {
          url: base + encodePath(pick[1]),
          format: "wav",
          license: vcslPack.license,
        },
        label: name,
        root: pick[0],
        pitched: true,
      });
    }
    const files = entry.files!;
    const index = variantIndex(options.n, files.length);
    return this.sample(`vcsl/${name}/${index}`, {
      source: {
        url: base + encodePath(files[index]!),
        format: "wav",
        license: vcslPack.license,
      },
      label: `${name}:${index}`,
    });
  }

  private dirt(name: string, options: ResolveOptions): Resolved | undefined {
    const dirtPack = this.pack("dirt");
    const files = dirtPack?.sounds[name];
    if (!dirtPack || !files?.length) return undefined;
    const index = variantIndex(options.n, files.length);
    return this.sample(`dirt/${name}/${index}`, {
      source: {
        url: dirtPack.base + encodePath(`${name}/${files[index]}`),
        format: "audio",
        license: dirtPack.license,
      },
      label: `${name}:${index}`,
    });
  }

  private machine(name: string, options: ResolveOptions): Resolved | undefined {
    const machinePack = this.pack("machines");
    if (!machinePack) return undefined;
    const key = machineKey(machinePack, name);
    if (!key) return undefined;
    name = key;
    const entry = machinePack.sounds[key]!;
    const index = variantIndex(options.n, entry.files.length);
    return this.sample(`tdm/${name}/${index}`, {
      source: {
        url: machinePack.base + encodePath(entry.dir + entry.files[index]),
        format: "audio",
        license: machinePack.license,
      },
      label: `${name}:${index}`,
    });
  }

  /** Names left for the player to find in sample maps it fetches itself. */
  private runtime(
    name: string,
    options: ResolveOptions,
    optIn?: GatedPack,
  ): Resolved | undefined {
    if (!this.manifests.length) return undefined;
    const n = Math.round(options.n ?? 0);
    const found = this.sample(`ext/${name}/${n}`, {
      source: {
        format: "audio",
        manifests: [...this.manifests],
        name,
        n,
        license: "unknown (loaded by samples())",
      },
      label: `${name}:${n}`,
    });
    return optIn && found.kind === "sample" ? { ...found, optIn } : found;
  }

  private sample(
    id: string,
    s: {
      source: AssetSource;
      label: string;
      root?: number;
      loop?: [number, number];
      gated?: boolean;
      pitched?: boolean;
      level?: number;
      seconds?: number;
    },
  ): Resolved {
    const source: AssetSource = {
      ...s.source,
      ...(s.root === undefined ? {} : { root: s.root }),
      ...(s.loop ? { loop: s.loop } : {}),
    };
    this.sources.set(id, source);
    return {
      kind: "sample",
      asset: id,
      source,
      label: s.label,
      ...(s.root === undefined ? {} : { root: s.root }),
      ...(s.loop ? { loop: s.loop } : {}),
      gated: s.gated ?? false,
      pitched: s.pitched ?? false,
      ...(s.level === undefined ? {} : { level: s.level }),
      ...(s.seconds === undefined ? {} : { seconds: s.seconds }),
    };
  }
}

/** Counts of the names each source provides (for documentation and tests). */
export function registryCoverage() {
  const { fluid, vcsl, dirt, machines } = loadedPacks();
  const FONTS = fluid.programs,
    MACHINES = machines.sounds;
  return {
    waves: Object.keys(WAVES).length,
    presets: Object.keys(SYNTH_PRESETS).length,
    uzu: Object.keys(UZU).length,
    walzer:
      Object.keys(WALZER_SAMPLES).length +
      Object.keys(WALZER_ZONED).length +
      Object.keys(VOX_NAMES).length,
    bundledAssets: Object.keys(ASSETS).length,
    gm: Object.keys(FONTS).length,
    gmVariants: Object.values(FONTS).reduce((sum, v) => sum + v.length, 0),
    vcsl: Object.keys(vcsl.sounds).length,
    dirt: Object.keys(dirt.sounds).length,
    machines: Object.keys(MACHINES).length,
    banks: new Set(Object.keys(MACHINES).map((n) => n.slice(0, n.indexOf("_"))))
      .size,
  };
}

// ---------------------------------------------------------------------------------------
// The catalog: what each name is, for the editor's hovers and completions

/** Where a sound comes from, as the editor explains it. */
export type SoundAvailability =
  /** Generated as it plays: a synth wave or one of Walzer's presets. */
  | "synth"
  /** Shipped with Walzer: plays offline and in apps and games. */
  | "bundled"
  /** Fetched when a track names it (VCSL, FluidR3 soundfonts); licensed for reuse. */
  | "on-demand"
  /**
   * From an opt-in pack (Dirt-Samples, the drum machines pack): fetched from its repository
   * at runtime when the song loads the pack; no verified license, never shipped.
   */
  | "runtime";

export interface SoundEntry {
  name: string;
  availability: SoundAvailability;
  /** The collection it belongs to: "uzu-drumkit", "VCSL", "Dirt-Samples", … */
  from: string;
  license: string;
  /** Only with this pack loaded (`samples('github:…')`). */
  gated?: GatedPack;
}

const PRESET_NOTE = "Walzer preset";

/** Every sound name the registry knows without `samples()`, with its source and license. */
export function soundCatalog(): SoundEntry[] {
  const { fluid: fluidPack, vcsl: vcslPack, dirt } = loadedPacks();
  const FONTS = fluidPack.programs;
  const out: SoundEntry[] = [];
  const add = (
    names: Iterable<string>,
    availability: SoundAvailability,
    from: string,
    license: string,
  ) => {
    for (const name of names) out.push({ name, availability, from, license });
  };
  add(Object.keys(WAVES), "synth", "synth", "MIT");
  add(Object.keys(SYNTH_PRESETS), "synth", PRESET_NOTE, "MIT");
  add(Object.keys(UZU), "bundled", "uzu-drumkit", "Unlicense");
  for (const [name, id] of Object.entries(WALZER_SAMPLES))
    add([name], "bundled", "Walzer", ASSETS[id]?.license ?? "MIT");
  add(Object.keys(VOX_NAMES), "bundled", "Walzer vocal chops", "CC0-1.0");
  // Zoned instruments: the collection and licence of the files they play.
  for (const [name, { zones }] of Object.entries(WALZER_ZONED)) {
    const assets = INSTRUMENTS[zones]!.map((zone) => zone.asset);
    const licenses = [...new Set(assets.map((id) => ASSETS[id]!.license))];
    add(
      [name],
      "bundled",
      assets.some((id) => id.startsWith("font-"))
        ? "FluidR3 GM soundfont"
        : "VCSL",
      licenses.join("; "),
    );
  }
  for (const program of Object.keys(FONTS)) {
    const bundledFont = FONTS[program]!.some((v) => BUNDLED_FONTS[v.file]);
    add(
      [`gm_${program}`],
      bundledFont ? "bundled" : "on-demand",
      "FluidR3 GM soundfont",
      fluidPack.license,
    );
  }
  for (const alias of Object.keys(FONT_ALIASES))
    if (!FONTS[alias])
      add(
        [`gm_${alias}`],
        "on-demand",
        "FluidR3 GM soundfont",
        fluidPack.license,
      );
  const taken = new Set(out.map((e) => e.name));
  add(
    Object.keys(vcslPack.sounds).filter((n) => !taken.has(n)),
    "on-demand",
    "VCSL",
    vcslPack.license,
  );
  // A Dirt-Samples name is listed as such only where the registry would play it from
  // that pack: Walzer's own sounds keep their names after the opt-in too.
  const registry = new SampleRegistry();
  for (const name of Object.keys(dirt.sounds)) {
    const resolved = registry.resolve(name);
    if (resolved.kind === "unknown" && resolved.optIn === "dirt")
      out.push({
        name,
        availability: "runtime",
        from: "Dirt-Samples",
        license: DIRT_LICENSE,
        gated: "dirt",
      });
  }
  return out;
}

/**
 * The drum machine bank `.bank(name)` names, as the registry resolves it: any case, or the
 * short form without the maker (`tr909` → `RolandTR909`). Undefined when no bank matches.
 */
export function findBank(
  name: string,
): { name: string; sounds: string[] } | undefined {
  const machine = banksOf(loadedPacks().machines).get(name.toLowerCase());
  return machine ? bankNames().find((b) => b.name === machine) : undefined;
}

/** Drum machine banks for `.bank()`: their names and the sounds each has. */
export function bankNames(): { name: string; sounds: string[] }[] {
  const banks = new Map<string, string[]>();
  for (const key of Object.keys(loadedPacks().machines.sounds)) {
    const cut = key.indexOf("_");
    const bank = key.slice(0, cut);
    banks.set(bank, [...(banks.get(bank) ?? []), key.slice(cut + 1)]);
  }
  return [...banks].map(([name, sounds]) => ({ name, sounds }));
}

export interface SoundDescription {
  availability: SoundAvailability;
  /** Set when the name needs this pack, which the song does not load: `what` says how. */
  optIn?: GatedPack;
  /** What it is: "sawtooth synth", "sample bd:3 from uzu-drumkit". */
  what: string;
  license: string;
  /** Where the file is (a path under the app for bundled files, else a URL). */
  url?: string;
  seconds?: number;
}

/** A `samples('github:…')` source for an opt-in pack. */
function optInSource(pack: GatedPack): SampleSourceLike {
  const [user = "", repo = ""] = OPT_IN[pack].spec.slice(7).split("/");
  return { kind: "github", user, repo, manifest: "" };
}

/**
 * What a sound name stands for in a song with no `samples()` of its own (apart from the
 * opt-in packs in `optIns`): a synth, a bundled sample, or a file fetched on demand or at
 * runtime. A name only an opt-in pack holds is described with `optIn` set. Undefined for
 * unknown names.
 */
export function describeSound(
  name: string,
  options: ResolveOptions = {},
  optIns: Iterable<GatedPack> = [],
): SoundDescription | undefined {
  const registry = new SampleRegistry({
    samples: [...optIns].map(optInSource),
  });
  const resolved = registry.resolve(name, options);
  if (
    (resolved.kind === "unknown" || resolved.kind === "missing") &&
    resolved.optIn
  )
    return {
      availability: "runtime",
      optIn: resolved.optIn,
      what: gatedMessage(
        resolved.kind === "missing"
          ? `bank "${options.bank}" (${resolved.name})`
          : `"${name}"`,
        resolved.optIn,
      ),
      license: resolved.optIn === "dirt" ? DIRT_LICENSE : MACHINES_LICENSE,
    };
  if (resolved.kind === "unknown") return undefined;
  if (resolved.kind === "missing")
    return {
      availability: "runtime",
      what: `${options.bank} has no "${name}" (${resolved.name}); the event is left out`,
      license: "",
    };
  if (resolved.kind === "synth")
    return {
      availability: "synth",
      what: SYNTH_PRESETS[name]
        ? `${PRESET_NOTE}: a ${resolved.wave} synth with its own envelope and filter`
        : `${resolved.wave} synth`,
      license: "MIT",
    };
  const { source, asset, label } = resolved;
  const pack = asset.startsWith("uzu/")
    ? "uzu-drumkit"
    : asset.startsWith("gm/") ||
        asset.startsWith("font-") ||
        label.startsWith("gm_")
      ? "FluidR3 GM soundfont"
      : asset.startsWith("vcsl/")
        ? "VCSL"
        : asset.startsWith("dirt/")
          ? "Dirt-Samples"
          : asset.startsWith("tdm/")
            ? "the drum machines pack"
            : "Walzer";
  const availability: SoundAvailability = source.bundled
    ? "bundled"
    : pack === "Dirt-Samples" || pack === "the drum machines pack"
      ? "runtime"
      : "on-demand";
  const kind = resolved.pitched ? "sampled instrument" : "sample";
  return {
    availability,
    what: `${kind} ${label} from ${pack}`,
    license: source.license,
    ...(source.url ? { url: source.url } : {}),
    ...(resolved.seconds ? { seconds: resolved.seconds } : {}),
  };
}

/** Kick drums: the events that trigger Walzer's `.duck()` (duckedby: "kick"). */
export function isKickSound(name: string | undefined): boolean {
  if (!name) return false;
  return /^(bd|kick\w*|pulseKick|808bd|clubkick|hardkick|.+_bd)$/i.test(name);
}
