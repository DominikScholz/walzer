# Sound design

How Walzer's example songs are built and mixed. Use this as a starting point when writing new tracks, by hand or with an agent.

## Mixing and arrangement principles

- **Pair recordings with shaped synths.** Acoustic parts use bundled CC0 recordings (VCSL grand piano, marimba, vibraphone, concert harp, Tanzanian kalimba, orchestral percussion, vocal chops), while basses, leads, arps and pads use shaped oscillators (`sawtooth`, `supersaw`, `pulse`, `triangle`, `sine`) with filter envelopes (`lpenv`, `lpdecay`), ladder filter drive (`ftype("ladder").drive(...)`), FM (`fm`, `fmh`), pulse-width modulation (`pw`, `pwsweep`, `pwrate`), `chorus`, `triode` and `tremolo`.
- **Layer and shape drums.** Bundled `uzu-drumkit` hits (`bd`, `sd`, `hh`, `oh`, `cp`, `rim`, `sh`, `tb`) and Sonic Pi recordings (`kick`, `kick808`, `kickSoft`, `snareElectronic`, `snareSoft`) play their natural tails unless gated with `gate`/`release`, and can be shaped with `transient`, `shape`, `hpf`/`lpf` and `cut` groups (closed hats choking open hats).
- **Humanize timing and dynamics.** Example songs use small `swing` grooves, subtle seeded timing and level jitter (`nudge(rand...)`, `accent(rand...)`, `humanize(...)`), and velocity accents so repeating bars breathe instead of sounding grid-locked.
- **Separate registers and voice chords cleanly.** Keep bass below ~130 Hz, chords around 200–600 Hz, and melodies above, with track high-pass filters (`hpf`) keeping pads and keys out of the low end. Hand-spelled 3- or 4-note voicings give tight voice leading; `chord().voicing()` is faster to sketch with.
- **Make space with ducking and buses.** Use `.duck(amount, release)` on basses, pads or arps so they pump under the kick. Share one filtered reverb (`roomsize`, `roomlp`, `roomdim`, `roompredelay`) and tempo-synced delay (`delaysync`, `delayfeedback`) per bus, or isolate a track on its own `.bus(2)`.
- **Subtractive arrangement and headroom.** Reuse parts across the loop with `.during("start-end")` windows, breaks and fills, and tie layers to the intensity groups of `song()`. Level stems with gentle master compression (`master: { ceiling: -1, compressor: { ... } }`) targeting roughly −18 to −16 dBFS RMS and peaks under −1 dBFS.

## Example songs

Each example in [`examples/`](../examples/) comes in three versions written from the same brief: **Fable**, **Neon**, and **Astra**. All loop seamlessly except Servus, which plays once and rings out.

- **Kanal:** dark 80s analog synth score built on interlocking arpeggios, a pulsing sub and a cold pad, with one slow filter sweep across the loop and half-time drums later. It opens the editor.
- **Melange:** progressive house, full from bar 0: four-on-the-floor drums, a rolling bass, pumping supersaw stabs and a folky hook building into a drop.
- **Wolkerl:** future bass with pitched vocal chops leaping by fifths and octaves over shimmering supersaw chords, bells and half-time drums.
- **Krampus:** hardstyle at 150 bpm whose distorted FM kick drops in pitch onto the chord roots so the kick carries the bass, under an anthemic supersaw lead.
- **Dahoam:** warm hometown theme for marimba, a soft flute-like synth, concert harp, bouncy bass and light percussion.
- **Servus:** console boot ident: a dark swell from silence, a deep boom, then glass, bells and choir blooming in a large hall onto a held major chord.

## Practical notes

- **Sample panning:** Some notes of the bundled grand piano and vibraphone recordings are panned unevenly (the vibraphone shifts noticeably above F#5). Keep single-line melodies in the even range (vibraphone D#4–F#5) or use marimba, harp and kalimba.
- **Saturation:** Native distortion and waveshaping are not oversampled, so watch for aliasing when pushing extreme drive levels at high pitches.
