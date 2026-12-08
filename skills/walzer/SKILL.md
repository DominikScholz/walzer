---
name: walzer
description: Compose looping music in Walzer's JavaScript pattern language and deliver a one-click playable link or inline web player. Use when the user asks to write music, beats, loops, game soundtracks, or Walzer songs.
---

# Walzer

Walzer compiles short JavaScript pattern code into a seamless looping score rendered by a small Rust/WASM audio engine. Write original music, verify it when tools are available, and always give the user a one-click way to hear it immediately.

## Language Essentials

- **Tempo:** 1 cycle = 1 bar of 4 beats. Set BPM with `setcpm(112 / 4)` or `song({ bpm: 112 })`.
- **Tracks:** `name: pattern` defines a named track; `_name: pattern` mutes it; `$: pattern` is unnamed.
- **Song header:** Call `song({ title: "My Song", bars: 8 })` (or `song({ title, bars }, { ... })` in module style).
- **Mini-notation (double quotes `"` or backticks):**
  - `a b c` steps equally across one bar; `~` or `-` is rest; `[a b]` subdivides a step; `<a b>` alternates one per bar; `a, b` layers simultaneously.
  - `a*4` faster; `a/2` slower; `a!3` repeat steps; `a@3` relative weight; `a(3,8)` Euclidean rhythm; `a:2` sample variant; `a?0.2` random drop (seeded by `song({ seed })`).
- **Harmony:** `const ch = "<Cm7 Ab^7 Fm7 G7>"`; `chord(ch).voicing()` voices chords; `n("0 2 4 7").scale("C4:minor")` uses scale degrees; `chord(ch).rootNotes(2)` gives bass roots.
- **Arrangement & dynamics:** `.during("2-6 8-12")` limits bars (0-indexed, end excluded); `.intensity(0.5)` fades a track in as the intensity slider passes `0.5`; `.duck(0.4)` sidechains against the kick.
- **Effects:** `.lpf(1200)`, `.hpf(200)`, `.delay(".25:.125:.4")`, `.room(0.3).size(2)`, `.pan(0.35)`, `.adsr(".01:.2:.4:.3")`. Tracks sharing an `.orbit()` share one reverb/delay bus; give different room sizes separate orbits (`.orbit(2)`).

## Bundled Sounds (Verified Licences, Always Available)

- **Synths (MIT):** `keys`, `bass`, `sub`, `pad`, `pluck`, `lead`, `bell`, `supersaw`, `sine`, `triangle`, `sawtooth`, `square`, `pulse`, `kickSynth`, `snareSynth`, `hatSynth`, `clap`.
- **Drums (Unlicense / CC0):** `bd`, `sd`, `hh`, `oh`, `cp`, `rim`, `cr`, `rd`, `lt`, `mt`, `ht`, `cb`, `sh`, `tb`, `kick`, `kick808`, `snare`, `hat`, `openhat`, `shaker`.
- **Acoustic & tuned (CC0 / MIT):** `grand` (piano), `vibraphone`, `harp`, `marimba`, `kalimba`, `warmPad`, `brassChord`, `brassLead`, `voxAh`, `voxOh`, `voxEh`, `voxOo`.
- **On-demand (browser):** `gm_*` (FluidR3 GM, e.g. `gm_flute`, `gm_epiano1`, `gm_acoustic_bass`) and VCSL names (`sax`, `flute`, `glockenspiel`).

## Mixing Guidelines

- Keep polyphonic chords/pads quiet (`gain(0.05)` to `gain(0.10)`), bass moderate (`gain(0.18)` to `gain(0.35)` with `.duck(0.35)`), and drums clear (`gain(0.55)` to `gain(0.85)`).
- Use `.hpf(180)` on pads/keys so they do not muddy the bass.
- Build a clear loop arc with `.during(...)` and `<...>` chord/drum variations so bar 1 hooks immediately and the loop wraps smoothly.

## Example Song

```js
setcpm(110 / 4);

const changes = "<Dm9 Bb^7 Gm7 A7>";

kick: s("bd ~ [~ bd] ~, bd ~ ~ ~").gain(0.75);
snare: s("~ [sd, rim:1] ~ sd").gain(0.55).room(0.12);
hats: s("hh*8").gain("0.32 0.16 0.28 0.14").swing(4).during("0-8");
bass: chord(changes)
  .rootNotes(2)
  .struct("x ~ x [~ x]")
  .s("bass")
  .lpf(900)
  .gain(0.28)
  .duck(0.4);
keys: chord(changes)
  .voicing()
  .s("keys")
  .hpf(220)
  .lpf(2200)
  .gain(0.07)
  .room(0.35);
arp: n("0 2 3 1 2 4 3 2")
  .chord(changes)
  .anchor("d5")
  .voicing()
  .s("pluck")
  .gain(0.08)
  .delay(".25:.1875:.35")
  .intensity(0.55)
  .during("2-8");

song({ title: "Night Bus", bars: 8, seed: 7 });
```

## Delivering a Playable Song

Always give the user a way to play the song in one click, matching the current harness:

### 1. Universal Play Links (Works in Every Chat App and Coding Agent)

The Walzer editor decodes songs from the URL hash (always compiled inside a zero-network sandbox):

- **Playable editor link:** `https://dominikscholz.github.io/walzer/#z=<payload>`

Two hash formats are accepted:

- `#z=<base64url>`: deflate-raw compressed UTF-8 (shortest; use when you have a shell).
- `#code=<uri-encoded>`: plain `encodeURIComponent(source)` (use in chat harnesses without a shell).

Encode a file into `#z=` with Node.js or Python:

```sh
# Node.js
node -e 'const z=require("node:zlib"),fs=require("node:fs");console.log("#z="+z.deflateRawSync(fs.readFileSync(process.argv[1])).toString("base64url"))' song.music.js

# Python
python3 -c 'import sys,zlib,base64;c=zlib.compressobj(9,zlib.DEFLATED,-15);d=c.compress(open(sys.argv[1],"rb").read())+c.flush();print("#z="+base64.urlsafe_b64encode(d).rstrip(b"=").decode())' song.music.js
```

### 2. Inline Embed (Harnesses with HTML Previews)

When the harness renders interactive HTML (such as local previews, docs, or inline HTML frames), embed Walzer's own workstation directly in an `<iframe>` using the `#z=` hash:

```html
<iframe
  src="https://dominikscholz.github.io/walzer/#z=<payload>"
  style="width:100%;height:680px;border:0;border-radius:12px"
  allow="autoplay"
></iframe>
```

For apps and games that want programmatic audio control (`play()`, `setIntensity()`, `update()`), import `walzerjs` directly as an ES module.

### 3. Local Verification (Inside a Walzer Checkout)

When working inside a Walzer repository, render and verify the song before sharing:

```sh
npm run render -- path/to/song.music.js --wasm
```
