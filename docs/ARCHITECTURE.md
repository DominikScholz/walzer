# Architecture

```mermaid
flowchart TD
  Source[A song: a JavaScript module] --> Language[Language: src/core]
  Language --> Program[Program: named tracks of parts, tempo, sample sources]
  Program --> Compiler[Score compiler: src/score]
  Compiler --> Score[Score v2: one loop of self-describing events, orbits, assets]
  Compiler --> Sources[Where each sample comes from]
  Sources --> Assets[Asset loader: bundled files, on-demand URLs, sample maps]
  Score --> Rust[Rust engine using FunDSP primitives]
  Assets --> Rust
  Rust --> Worklet[WASM in AudioWorklet]
  Rust --> Offline[Native or WASM WAV rendering]
  Rust --> Native[Rust API or C ABI in a game mixer]
  Rust --> Firewheel[Optional Firewheel graph node]
```

## Overview

Walzer separates composition from playback:

- **Language (`src/core/`):** A song's functions and methods build **parts**: plain data that holds a notation string, the changes to its rhythm and its settings. `notation.ts` parses a string into a small tree and lays it out over a range of bars; `part.ts` expands a part into the notes of the song, bar by bar, and reads every setting (a number, a notation string, a signal) at the moment each note starts. `run.ts` runs a song's code from text: it reads the module with `@lezer/javascript`, puts the language's names in scope and records where each string sits in the code, for live highlighting.
- **Score compiler (`src/score/`):** Expands each track over the song's bars, resolves sounds, banks, soundfont zones and buses, and emits a self-contained Score v2 JSON. The audio engine never evaluates JavaScript.
- **Single Rust engine (`native/`):** Renders the exact same audio natively (Rust API, C ABI, CLI, optional Firewheel node) and in the browser (WASM in an AudioWorklet). All voice state and convolution buffers are allocated at load; `process()` is allocation-free. Loops repeat seamlessly with held notes, echoes and reverb tails carried across the wrap.
- **Sample loading (`src/backends/assets.ts`, `src/score/samples.ts`):** Bundled samples are stored as lossless FLAC and decoded in TypeScript (`src/backends/flac.ts`) so PCM is identical in Node and every browser. On-demand VCSL, FluidR3 soundfont zones, and `samples()` sources load lazily; pack file-name lists (`src/score/packs/`) load on demand too so they stay out of the initial page load.

## Browser runtime

- **Sandboxed compilation (`web/sandbox.ts`, `web/compiler.worker.ts`):** Each compile runs in a fresh worker spawned from a hidden iframe (`sandbox="allow-scripts"`, no `allow-same-origin`) with CSP `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:` and a 4-second timeout. The page validates every returned score, URL and highlight span (`src/score/check.ts`). Node.js CLI scripts compile unsandboxed.
- **Live handover (`src/backends/wasm.ts`, `public/engine/worklet.js`):** Edits compile immediately (coalescing rapid keystrokes) and queue a replacement engine in the AudioWorklet (throttled to 150 ms). Existing samples and matching convolution rooms are reused; the handover happens sample-accurately at the next bar line via `music_cut`/`music_seek`, while up to two retired engines ring out.
- **Timeline and code editing (`web/waveform.worker.ts`, `src/ui/source-edit.ts`, `src/ui/pattern-help.ts`):** Up to four background workers stream 2 kHz pre-master stems into 2,048 peak bins per lane (cached per track within an 8 MiB budget). Clip drags, gain sliders, hover help, and interactive control widgets parse the Lezer syntax tree statically without running user code.

## Building and assets

```sh
npm run native:build                                # Rust native library and CLI
npm run render -- examples/melange-fable.music.js   # render WAV to artifacts/ (--wasm for WASM)
npm run examples                                    # compile all examples to artifacts/*.json
```

To rebuild the checked-in WASM and production site after Rust edits:

```sh
rustup target add wasm32-unknown-unknown
npm run wasm:build    # Cargo wasm profile: opt-level = 3, LTO, stripped
npm run build         # static site in dist/ (set WALZER_BASE=/subpath/ if needed)
```

Keep `public/engine/`, `public/THIRD_PARTY_NOTICES.txt` and (when built with `VITE_WALZER_AUDIO=local`) `public/audio/` alongside `dist/`. Original generated samples are rebuilt with `npm run samples`, pinned recordings are imported with `scripts/import-*.py`, encoded to FLAC with `npx tsx scripts/flac.ts`, and indexed with `node scripts/sample-packs.mjs bundled`.

## Current limits and next work

- **Platform validation:** Native builds are tested on Linux only; macOS, Windows, mobile browsers and game-console SDKs need validation.
- **Audio & engine:** In-place (single-engine) transitions, arbitrary DSP graphs, per-note automation beyond filter/pitch envelopes, time stretching, granular synthesis, oversampled native saturation, and MIDI input are not implemented.
- **Language:** The notation inside the strings and the function names are experimental and may change between versions; [CHANGELOG.md](../CHANGELOG.md) lists each change.
