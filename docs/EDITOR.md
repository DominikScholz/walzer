# The editor

## Layout and playback

The code pane sits on the left. Beside it, the tape-deck transport and an isometric pitch/spectrum display share the top row, with the track timeline below them (on medium screens, code and tracks sit side by side above the transport; phones stack them).

- **Compositions and reference:** Open the modal from the top bar (or press **O**). Each example song is listed once with version buttons (**Fable**, **Neon**, **Astra**); clicking the song title picks a version at random. Arrow keys move across versions and songs. The modal also lists the sounds used by the current song and their tracks.
- **Transport and intensity:** The reels turn with playback, the clock shows the position in the loop, and the counter tracks passes. The intensity slider marks where `.intensity()` layers enter, responds to arrow keys / Page Up / Page Down / Home / End, and resets to 70% on double-click.
- **Shortcuts:** **Ctrl/Cmd+Enter** plays or restarts, **Ctrl/Cmd+.** stops, **Space** pauses/resumes outside the code pane, **Left/Right** jumps by a bar, and **Home** returns to bar 0.
- **Seeking:** Click the ruler or empty space in the timeline to move the playhead. Held notes at the target (including notes ringing across the loop wrap) are picked up partway through, and echoes/reverb from earlier notes are warmed up in the background.
- **Live edits:** Working edits take over at the next cycle boundary without stopping playback (or on the next jump while paused). Broken code keeps the last working version playing and reports the error with its line number after typing pauses for 350 ms. Compiler warnings and sample-loading progress appear in the status line.
- **Exports:** **Share** encodes the composition into a `#z=` URL hash and copies the link. **JSON** downloads the score with its samples packed in. **WAV** renders one pass plus its ring-out tail as 48 kHz stereo PCM16 audio locally.
- **Share links:** The editor accepts `#z=` (deflate-raw base64url) and `#code=` (percent-encoded source) hashes, always compiled inside the sandbox.
- **Sandbox:** Every compile runs in a fresh worker inside a sandboxed iframe with an opaque origin, a Content Security Policy blocking network access, and a 4-second timeout. Returned scores, URLs and highlight spans are validated on the page. Node.js scripts (`npm run render`, `npm run examples`) are unsandboxed; use them only with trusted code.

## Track timeline

Each track gets one hue shared across its lane header, waveform clips and code (its `name:` line or `song()` entry and any `const` only it uses). Shared code stays near-gray. Sounding mini-notation tokens light up in their lane color during playback.

- **Fast visual preview:** The timeline renders isolated stems through the Rust/WASM engine at 2 kHz (drawing loops from their second pass so wrap-around tails appear at bar 0) in up to four background workers. Unchanged lanes stay cached across edits, so valid keystrokes refresh the timeline in roughly 40–60 ms while audio waits for the next bar.
- **Clips and tails:** Clip regions mark occupied bars; sample releases, echoes and reverb tails stay faintly visible outside the clips.

## Editing from the timeline

Tracks named by a label (`kick: …`), `.p("kick")` or a `song()` key can be edited directly on the timeline:

- **Move or trim clips:** Drag a clip to move it by whole bars, or drag its edge to trim/extend it. This rewrites or appends `.during("…")`. Because patterns loop against song bars, moving a clip changes the window where it plays without shifting `<…>` alternations.
- **Gain sliders:** Each lane header has a gain slider (arrow keys step by 0.01, Shift+arrow by 0.1). It writes `.gain()`, or `.postgain()` when `.gain()` is a pattern (a pattern starting at 0 cannot be scaled).
- **Safe rewrites:** Shared constants are not altered for other tracks; the edited track gets its own literal or `song()` override. Anonymous `$:` tracks, `main`, and computed values are locked with a status-bar explanation. Every timeline edit is a normal undoable change (**Ctrl/Cmd+Z**).

## Labels or a module

The **Labels / Module** switch above the code converts between label style and a plain JavaScript module that imports `walzerjs` and exports the song ([Labels or a module](API.md#labels-or-a-module)). Each switch is one undo step. Unconvertible code stays unchanged with a reason in the status bar.

## Hover help and completion

Hover or click any built-in name, control value, or mini-notation token for inline help. Clicking opens it immediately without losing keyboard focus in the editor, and it closes when you type, move the cursor, press Escape, or click elsewhere.

- **Names:** One-line docs for every function, control (with aliases), Walzer extra (`during`, `intensity`, `duck`, `song`), and ignored call. Names outside Walzer's core are marked `"Experimental: kept for pasted code, no guarantee."` User-declared variables are not shadowed.
- **Mini-notation & values:** Explains syntax tokens and context-aware values: sound source and licence in `s()`, MIDI/frequency in `note()`, scale degrees and chord notes in `n()`, voicings in `chord()`, bar windows in `during()`, and colon-separated controls. A live step grid below shows what each cycle plays with a moving playhead.
- **Interactive control widgets:** Hovering a sound control (envelopes, filters, distortions, `pw`, `fm`, `vib`, `tremolo`, `phaserrate`, `delay`, `room`/`size`, `duck`, `pan`, synth waves) draws the engine's curve and lets you drag handles, sliders, or wave choices to edit the code live (one drag = one undo step).
- **Completion:** Typing or **Ctrl+Space** offers functions, controls, methods, your own constants/tracks, `song()` options, and context-aware string completions (sounds, scales, chords, voicing dicts/modes, vowels). Help data loads on first use.

## Pasting code and opt-in packs

When you paste code that uses sounds or `.bank()` machines only found in Dirt-Samples or the drum machines pack, the editor inserts the opt-in `samples(...)` line (with a licence comment) at the top of the file as one undoable edit. Exports of songs using unverified audio display a warning. See [LICENSING.md](LICENSING.md#sounds-loaded-on-demand) for the full opt-in and caching rules.
