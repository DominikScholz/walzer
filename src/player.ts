// Plays a song in a web page or game: the library's counterpart of the editor's transport.
//
//   import { play } from "walzerjs";
//   import song from "./melange-fable.music.js";
//
//   button.onclick = async () => {
//     const player = await play(song, { intensity: 0.3 });
//     player.setIntensity(0.9); // the fight starts: the upper layers fade in
//   };
//
// The song can be what `song()` returns, the code of a song (labels or module style), a
// compile result, or a score with its samples packed in (the editor's JSON export). It
// plays through the Rust engine in an AudioWorklet, looping seamlessly. Samples are fetched
// and decoded first; a sample that fails to load drops only its notes (see `missing`).

import { evaluate, type Program } from "./pattern/evaluate.ts";
import { compileProgram, type CompileResult } from "./score/compile.ts";
import { compileWithPacks } from "./score/load-packs.ts";
import type { AssetV2, ScoreV2 } from "./score/types.ts";
import {
  AssetLoader,
  decodeWithWebAudio,
  prepareScore,
  type LoadProgress,
  type SampleData,
} from "./backends/assets.ts";
import { WasmPlayer, type LiveUpdate, type Playable } from "./backends/wasm.ts";
import { AUDIO_URL } from "./backends/audio-url.ts";

/** What a Player plays. */
export type Song =
  | Program
  | string
  | Pick<CompileResult, "score" | "sources" | "deferred">
  | ScoreV2;

export interface PlayerOptions {
  /**
   * Where Walzer's public files are served: `engine/` (the WASM engine and its worklet;
   * samples come from `audio`). Default: the package's `public/` folder, next to
   * this module, which a dev server reaches; for a production build, copy that folder
   * into the app's static files and point `base` at it.
   */
  base?: string | URL;
  /**
   * Where the bundled samples are fetched (a folder URL). Default: Walzer's repository at
   * a pinned commit (`AUDIO_URL`), as the reference fetches its packs, so an app ships without
   * them; set it to `<base>audio/` to serve your own copy of `public/audio/`.
   */
  audio?: string | URL;
  /**
   * Cache Storage that keeps fetched samples across visits (default "walzer-samples");
   * `false` leaves caching to the browser's HTTP cache.
   */
  cache?: string | false;
  /** The context to play in; by default the player makes its own. */
  context?: AudioContext;
  /** Where the music goes; by default the context's speakers. */
  output?: AudioNode;
  /** Intensity from 0 to 1 (default 0.7): which `.intensity()` layers play. */
  intensity?: number;
  /** Progress of fetching and decoding samples. */
  onProgress?: (progress: LoadProgress) => void;
}

const PACKAGE_BASE = new URL(/* @vite-ignore */ "../public/", import.meta.url)
  .href;

export class Player {
  readonly context: AudioContext;
  /** Warnings from compiling the song (unknown sounds, …). */
  warnings: string[] = [];
  /** Sounds that could not be loaded; their notes are left out. */
  missing: string[] = [];
  private readonly engine: WasmPlayer;
  private readonly loader: AssetLoader;
  private readonly ownsContext: boolean;
  private readonly progress?: (progress: LoadProgress) => void;
  private loaded = false;
  private level: number;

  constructor(options: PlayerOptions = {}) {
    let base = String(options.base ?? PACKAGE_BASE);
    if (!base.endsWith("/")) base += "/";
    // Made at once, so a player made in a click handler may start sound.
    this.context =
      options.context ?? new AudioContext({ latencyHint: "interactive" });
    this.ownsContext = !options.context;
    this.engine = new WasmPlayer(this.context, {
      base,
      ...(options.output ? { output: options.output } : {}),
    });
    const cache = options.cache ?? "walzer-samples";
    this.loader = new AssetLoader({
      base,
      decode: decodeWithWebAudio,
      ...(cache ? { cache } : {}),
      audio: String(options.audio ?? AUDIO_URL),
    });
    this.progress = options.onProgress;
    this.level = clamp(options.intensity ?? 0.7);
    this.engine.setControl("intensity", this.level);
  }

  /** Compiles the song if needed, loads its samples and readies the engine. */
  async load(song: Song): Promise<void> {
    await this.engine.load(await this.prepare(song));
    this.loaded = true;
  }

  /** Starts (or restarts) the loaded song at `from` seconds within its loop. */
  async play(from = 0): Promise<void> {
    if (!this.loaded) throw new Error("Load a song first.");
    void this.context.resume();
    await this.engine.play(from);
  }

  pause(): Promise<void> {
    return this.engine.pause();
  }

  resume(): Promise<void> {
    return this.engine.resume();
  }

  /** Jumps to `seconds` within the loop; echoes and held notes there sound at once. */
  seek(seconds: number): Promise<void> {
    return this.engine.seek(seconds);
  }

  /**
   * Replaces the song at the next bar without stopping: what sounds rings on, and the new
   * song continues from the same place in the loop.
   */
  async update(song: Song): Promise<LiveUpdate> {
    if (!this.loaded) throw new Error("Load a song first.");
    return this.engine.update(await this.prepare(song));
  }

  /** Sets the intensity (0 to 1); layers fade in and out smoothly, in time. */
  setIntensity(value: number): void {
    this.level = clamp(value);
    this.engine.setControl("intensity", this.level);
  }

  get intensity(): number {
    return this.level;
  }

  /** Plays one track at `level` (1 as written, 0 silent); undefined restores it. */
  setTrackLevel(track: string, level: number | undefined): void {
    this.engine.setTrackLevel(track, level);
  }

  /** Seconds within the loop. */
  position(): number {
    return this.engine.position();
  }

  /** Completed passes through the loop. */
  loops(): number {
    return this.engine.loops();
  }

  /** True once a song that plays once (`loop: false`) has rung out. */
  ended(): boolean {
    return this.engine.ended();
  }

  /** The analyser the music passes through, for visuals. */
  analyser(): AnalyserNode | undefined {
    return this.engine.getAnalyser();
  }

  /** Stops the music and frees the engine; also closes the context the player made. */
  dispose(): void {
    this.loaded = false;
    this.engine.dispose(this.ownsContext);
  }

  private async prepare(song: Song): Promise<Playable> {
    if (isScore(song)) {
      this.warnings = [];
      this.missing = [];
      return unpack(song);
    }
    let compiled: Pick<CompileResult, "score" | "sources" | "deferred">;
    let warnings: string[] = [];
    if (typeof song === "string" || isProgram(song)) {
      // Most songs need no pack index; ones that use gm_*, VCSL or Dirt names load theirs.
      const { program, result } = await compileWithPacks(() => {
        const program = typeof song === "string" ? evaluate(song) : song;
        const result = compileProgram(program);
        return {
          program,
          result,
          needs: result.needs,
          needsMaps: result.needsMaps,
        };
      });
      compiled = result;
      warnings = [...program.warnings, ...result.warnings];
    } else compiled = song;
    const loaded = await this.loader.load(
      compiled.sources ?? {},
      undefined,
      this.progress,
    );
    const prepared = prepareScore(compiled, loaded);
    this.warnings = warnings;
    this.missing = prepared.missing;
    return { score: prepared.score, samples: prepared.samples };
  }
}

/**
 * Loads a song and starts it. Call it from a click or key handler: browsers only start
 * sound after the user has interacted with the page.
 */
export async function play(
  song: Song,
  options: PlayerOptions & { from?: number } = {},
): Promise<Player> {
  const player = new Player(options);
  void player.context.resume();
  try {
    await player.load(song);
    await player.play(options.from);
  } catch (error) {
    player.dispose();
    throw error;
  }
  return player;
}

const clamp = (value: number) =>
  Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.7;

function isProgram(song: Song): song is Program {
  return (
    typeof song === "object" &&
    Array.isArray((song as Program).tracks) &&
    "soundAliases" in song
  );
}

function isScore(song: Song): song is ScoreV2 {
  return (
    typeof song === "object" &&
    Array.isArray((song as ScoreV2).events) &&
    !("soundAliases" in song)
  );
}

type PackedAsset = AssetV2 & { data?: number[]; right?: number[] };

/** A score with its samples inline (packedScore) → the score and its PCM. */
export function unpack(packed: ScoreV2): Playable {
  const assets: Record<string, AssetV2> = {};
  const samples: Record<string, SampleData> = {};
  for (const [id, asset] of Object.entries(
    (packed.assets ?? {}) as Record<string, PackedAsset>,
  )) {
    const { data, right, ...rest } = asset;
    assets[id] = rest;
    if (!data)
      throw new Error(
        `Sample "${id}" is not in the score: export the song with its samples (the editor's JSON export) or pass the song itself.`,
      );
    samples[id] = {
      sampleRate: asset.sampleRate ?? 48000,
      data: Float32Array.from(data),
      ...(right ? { right: Float32Array.from(right) } : {}),
    };
  }
  return { score: { ...packed, assets }, samples };
}
