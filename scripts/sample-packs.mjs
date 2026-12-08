// Regenerates the sample-pack indexes in src/score/packs/: which sound names a pack
// provides, how many variants each has, and the file each variant plays. The indexes hold
// file lists and zone metadata only, never audio. Pinned to upstream revisions; run with
// `node scripts/sample-packs.mjs` (needs network access; set GITHUB_TOKEN to avoid the
// GitHub API rate limit).
//
// Dirt-Samples (no collection-wide licence; some folders carry their own terms) and
// the drum machines pack (no licence published) are opt-in: their names resolve only in a
// program that loads the pack with samples('github:…'), and the player then fetches a file
// from its GitHub URL at runtime; Walzer never bundles their audio, does not write it to the
// sample cache and requests it with `no-store`. VCSL is CC0
// and the FluidR3 soundfont data (WebAudioFont) is MIT; both are fetched on demand.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const PACKS = {
  dirt: {
    repo: "tidalcycles/Dirt-Samples",
    revision: "c74fc80f8db8038f6a33648ffef5ac00a07ad402",
  },
  machines: {
    repo: "geikha/tidal-drum-machines",
    revision: "6577395a4d05031728ced2ec3e5637fa89d8be48",
  },
  vcsl: {
    repo: "sgossner/VCSL",
    revision: "c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e",
  },
  fonts: {
    repo: "felixroos/webaudiofontdata",
    revision: "23ca907d4370a04fd89ca483a92915e4d6159ab9",
  },
};
const OUT = "src/score/packs";
const raw = ({ repo, revision }) =>
  `https://raw.githubusercontent.com/${repo}/${revision}/`;

async function get(url, json = true) {
  const headers = { "user-agent": "walzer-sample-packs" };
  if (process.env.GITHUB_TOKEN && url.startsWith("https://api.github.com"))
    headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { headers });
    if (response.ok) return json ? response.json() : response.text();
    if (attempt >= 3) throw new Error(`${response.status} ${url}`);
    await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
  }
}

async function tree({ repo, revision }) {
  const data = await get(
    `https://api.github.com/repos/${repo}/git/trees/${revision}?recursive=1`,
  );
  if (data.truncated) throw new Error(`Tree of ${repo} is truncated.`);
  return data.tree.filter((e) => e.type === "blob").map((e) => e.path);
}

const isAudio = (path) => /\.(wav|flac|ogg|mp3|aiff?)$/i.test(path);
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ---- Dirt-Samples: one folder per sound, files in name order --------------------------

async function dirt() {
  const files = (await tree(PACKS.dirt)).filter(
    (p) => isAudio(p) && p.split("/").length === 2,
  );
  const sounds = {};
  for (const path of files.sort(byName)) {
    const [name, file] = path.split("/");
    (sounds[name] ??= []).push(file);
  }
  return {
    ...PACKS.dirt,
    base: raw(PACKS.dirt),
    license:
      "mixed/unverified: no collection-wide licence, some folders carry their own terms (fetched at runtime)",
    sounds,
  };
}

// ---- drum machines pack: machines/<Machine>/<machine>-<sound>/<file> → Machine_sound --

async function machines() {
  const files = (await tree(PACKS.machines)).filter(
    (p) => isAudio(p) && p.startsWith("machines/"),
  );
  const sounds = {};
  for (const path of files.sort(byName)) {
    const [, machine, folder, file] = path.split("/");
    if (!file) continue;
    const sound = folder.slice(folder.indexOf("-") + 1);
    const name = `${machine}_${sound}`;
    (sounds[name] ??= {
      dir: `machines/${machine}/${folder}/`,
      files: [],
    }).files.push(file);
  }
  return {
    ...PACKS.machines,
    base: raw(PACKS.machines),
    license: "none published (fetched at runtime)",
    sounds,
  };
}

// ---- VCSL: Walzer's names for its instruments -----------------------------------------
// [name, folder (prefix match), file filter, pitched]. Pitched instruments map each
// recorded note to one file (a middle dynamic); the sampler plays the nearest one. VCSL
// writes middle C as C3, so a file marked C3 is MIDI 60.

const VCSL = [
  ["piano1", "Electrophones/TX81Z/Piano 1/", null, true],
  ["fmpiano", "Electrophones/TX81Z/FM Piano/", null, true],
  ["clavisynth", "Electrophones/TX81Z/Clavisynth/", null, true],
  ["steinway", "Chordophones/Zithers/Grand Piano, Steinway B/Sus/", null, true],
  ["uprightpiano", "Chordophones/Zithers/Upright Piano, Knight/", null, true],
  ["harpsichord", "Chordophones/Zithers/Harpsichord, English/", null, true],
  ["harp", "Chordophones/Composite Chordophones/Concert Harp/", null, true],
  ["folkharp", "Chordophones/Composite Chordophones/Folk Harp/", null, true],
  ["strumstick", "Chordophones/Composite Chordophones/Strumstick/", null, true],
  ["dantranh", "Chordophones/Zithers/Dan Tranh/", null, true],
  ["psaltery", "Chordophones/Zithers/Psaltery, Bowed and Plucked/", null, true],
  ["glockenspiel", "Idiophones/Struck Idiophones/Glockenspiel/", null, true],
  ["marimba", "Idiophones/Struck Idiophones/Marimba/", null, true],
  [
    "vibraphone",
    "Idiophones/Struck Idiophones/Vibraphone/Hard Mallets/",
    null,
    true,
  ],
  [
    "vibraphone_bowed",
    "Idiophones/Struck Idiophones/Vibraphone/Bowed/",
    null,
    true,
  ],
  [
    "xylophone",
    "Idiophones/Struck Idiophones/Xylophone/Hard Mallets/",
    null,
    true,
  ],
  [
    "xylophone_soft",
    "Idiophones/Struck Idiophones/Xylophone/Soft Mallets/",
    null,
    true,
  ],
  ["balafon", "Idiophones/Struck Idiophones/Balafon/", null, true],
  [
    "tubularglock",
    "Idiophones/Struck Idiophones/Tubular Glockenspiel/",
    null,
    true,
  ],
  [
    "handbells",
    "Idiophones/Struck Idiophones/Hand Bells, Nepalese/",
    null,
    false,
  ],
  ["handchimes", "Idiophones/Struck Idiophones/Hand Chimes/", null, true],
  ["wineglass", "Idiophones/Friction Idiophones/Wine Glasses/", null, true],
  [
    "kalimba_kenya",
    "Idiophones/Plucked Idiophones/Kalimba, Kenya/",
    null,
    true,
  ],
  [
    "kalimba_tanzania",
    "Idiophones/Plucked Idiophones/Kalimba, Tanzania/",
    null,
    true,
  ],
  ["mbira", "Idiophones/Plucked Idiophones/Mbira dzaVadzimu", null, true],
  [
    "recorder_alto",
    "Aerophones/Edge-blown Aerophones/Baroque Alto Recorder/",
    null,
    true,
  ],
  [
    "recorder_bass",
    "Aerophones/Edge-blown Aerophones/Baroque Bass Recorder/",
    null,
    true,
  ],
  [
    "recorder_soprano",
    "Aerophones/Edge-blown Aerophones/Baroque Soprano Recorder/",
    null,
    true,
  ],
  [
    "recorder_tenor",
    "Aerophones/Edge-blown Aerophones/Baroque Tenor Recorder/",
    null,
    true,
  ],
  ["ocarina", "Aerophones/Edge-blown Aerophones/Ocarina, Typical/", null, true],
  [
    "ocarina_small",
    "Aerophones/Edge-blown Aerophones/Ocarina, Small/",
    null,
    true,
  ],
  ["pipeorgan", "Aerophones/Edge-blown Aerophones/Pipe Organ/", null, true],
  [
    "organ_renaissance",
    "Aerophones/Edge-blown Aerophones/Renaissance Organ/",
    null,
    true,
  ],
  [
    "harmonica",
    "Aerophones/Free Aerophones/Harmonica-Hohner-Special20-C/",
    null,
    true,
  ],
  ["sax", "Aerophones/Reed Aerophones/Tenor Saxophone/", null, true],
  ["saxello", "Aerophones/Reed Aerophones/Saxello/", null, true],
  ["didgeridoo", "Aerophones/Lip Aerophones/Didgeridoo/", null, false],
  ["siren", "Aerophones/Free Aerophones/Siren/", null, false],
  [
    "trainwhistle",
    "Aerophones/Edge-blown Aerophones/Train Whistle, Toy/",
    null,
    false,
  ],
  [
    "ballwhistle",
    "Aerophones/Edge-blown Aerophones/Ball Whistle/",
    null,
    false,
  ],
  ["agogo", "Idiophones/Struck Idiophones/Agogo Bells/", null, false],
  ["anvil", "Idiophones/Struck Idiophones/Anvil/", null, false],
  ["belltree", "Idiophones/Struck Idiophones/Bell Tree/", null, false],
  ["brakedrum", "Idiophones/Struck Idiophones/Brake Drum/", null, false],
  ["cabasa", "Idiophones/Struck Idiophones/Cabasa/", null, false],
  ["cajon", "Idiophones/Struck Idiophones/Cajon/", null, false],
  ["claves", "Idiophones/Struck Idiophones/Claves/", null, false],
  ["cowbell", "Idiophones/Struck Idiophones/Cowbells/", null, false],
  ["flexatone", "Idiophones/Struck Idiophones/Flexatone/", null, false],
  ["guiro", "Idiophones/Struck Idiophones/Guiro/", null, false],
  ["ratchet", "Idiophones/Struck Idiophones/Ratchet/", null, false],
  ["shaker_large", "Idiophones/Struck Idiophones/Shaker, Large/", null, false],
  ["shaker_small", "Idiophones/Struck Idiophones/Shaker, Small/", null, false],
  ["slapstick", "Idiophones/Struck Idiophones/Slapstick/", null, false],
  ["sleighbells", "Idiophones/Struck Idiophones/Sleigh Bells/", null, false],
  ["slitdrum", "Idiophones/Struck Idiophones/Slit Drum/", null, false],
  ["tambourine", "Idiophones/Struck Idiophones/Tambourine 1/", null, false],
  ["vibraslap", "Idiophones/Struck Idiophones/Vibraslap/", null, false],
  ["woodblock", "Idiophones/Struck Idiophones/Woodblock/", null, false],
  ["fingercymbal", "Idiophones/Struck Idiophones/Finger Cymbals/", null, false],
  ["marktrees", "Idiophones/Struck Idiophones/Mark Trees/", null, false],
  ["clash", "Idiophones/Struck Idiophones/Clash Cymbals 1/", null, false],
  ["handclap", "Idiophones/Struck Idiophones/Claps/", null, false],
  ["bongo", "Membranophones/Struck Membranophones/Bongos/", null, false],
  ["conga", "Membranophones/Struck Membranophones/Conga/", null, false],
  ["darbuka", "Membranophones/Struck Membranophones/Darbuka/", null, false],
  [
    "framedrum",
    "Membranophones/Struck Membranophones/Frame Drum/",
    null,
    false,
  ],
  ["oceandrum", "Membranophones/Other Membranophones/Ocean Drum/", null, false],
  [
    "snare_modern",
    "Membranophones/Struck Membranophones/Snare Drum, Modern 1/",
    null,
    false,
  ],
  [
    "snare_rope",
    "Membranophones/Struck Membranophones/Snare Drum, Rope Tension/",
    null,
    false,
  ],
  ["tom_vcsl", "Membranophones/Struck Membranophones/Tom 1/", null, false],
  [
    "bassdrum1",
    "Membranophones/Struck Membranophones/Bass Drum 1/",
    null,
    false,
  ],
  [
    "bassdrum2",
    "Membranophones/Struck Membranophones/Bass Drum 2/",
    null,
    false,
  ],
];

const PITCH_CLASSES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** The MIDI note a VCSL file name is marked with (middle C written C3), if any. */
function vcslPitch(file) {
  const m = /(?:^|[_ -])([A-G])(#|b|s)?(-?\d)(?=[_ .-]|$)/.exec(
    file.replace(/\.wav$/i, ""),
  );
  if (!m) return undefined;
  const accidental = m[2] === "#" || m[2] === "s" ? 1 : m[2] === "b" ? -1 : 0;
  return (Number(m[3]) + 2) * 12 + PITCH_CLASSES[m[1]] + accidental;
}

async function vcsl() {
  const files = (await tree(PACKS.vcsl)).filter(isAudio).sort(byName);
  const sounds = {};
  for (const [name, folder, filter, pitched] of VCSL) {
    const matches = files.filter(
      (p) => p.startsWith(folder) && (!filter || filter.test(p)),
    );
    if (!matches.length)
      throw new Error(`VCSL: no files for ${name} in ${folder}`);
    const rel = (path) => path.slice(folder.length);
    if (!pitched) {
      sounds[name] = { dir: folder, files: matches.map(rel) };
      continue;
    }
    const byPitch = new Map();
    for (const path of matches) {
      const pitch = vcslPitch(path.slice(path.lastIndexOf("/") + 1));
      if (pitch === undefined) continue;
      byPitch.set(pitch, [...(byPitch.get(pitch) ?? []), path]);
    }
    if (!byPitch.size) throw new Error(`VCSL: no pitched files for ${name}`);
    const notes = [...byPitch.keys()].sort((a, b) => a - b);
    // One file per recorded pitch: the middle one of its dynamics and round robins.
    sounds[name] = {
      dir: folder,
      notes: notes.map((pitch) => {
        const group = byPitch.get(pitch);
        return [pitch, rel(group[Math.floor((group.length - 1) / 2)])];
      }),
    };
  }
  return { ...PACKS.vcsl, base: raw(PACKS.vcsl), license: "CC0-1.0", sounds };
}

// ---- FluidR3 soundfonts (WebAudioFont data): zone metadata per program and variant -----

// General MIDI Level 1 program names, as `gm_` sound names.
const GM =
  `acoustic_grand_piano bright_acoustic_piano electric_grand_piano honkytonk_piano epiano1
epiano2 harpsichord clavinet celesta glockenspiel music_box vibraphone marimba xylophone
tubular_bells dulcimer drawbar_organ percussive_organ rock_organ church_organ reed_organ
accordion harmonica bandoneon acoustic_guitar_nylon acoustic_guitar_steel electric_guitar_jazz
electric_guitar_clean electric_guitar_muted overdriven_guitar distortion_guitar
guitar_harmonics acoustic_bass electric_bass_finger electric_bass_pick fretless_bass
slap_bass_1 slap_bass_2 synth_bass_1 synth_bass_2 violin viola cello contrabass
tremolo_strings pizzicato_strings orchestral_harp timpani string_ensemble_1
string_ensemble_2 synth_strings_1 synth_strings_2 choir_aahs voice_oohs synth_choir
orchestra_hit trumpet trombone tuba muted_trumpet french_horn brass_section synth_brass_1
synth_brass_2 soprano_sax alto_sax tenor_sax baritone_sax oboe english_horn bassoon clarinet
piccolo flute recorder pan_flute blown_bottle shakuhachi whistle ocarina lead_1_square
lead_2_sawtooth lead_3_calliope lead_4_chiff lead_5_charang lead_6_voice lead_7_fifths
lead_8_bass_lead pad_new_age pad_warm pad_poly pad_choir pad_bowed pad_metallic pad_halo
pad_sweep fx_rain fx_soundtrack fx_crystal fx_atmosphere fx_brightness fx_goblins fx_echoes
fx_sci_fi sitar banjo shamisen koto kalimba bagpipe fiddle shanai tinkle_bell agogo
steel_drums woodblock taiko_drum melodic_tom synth_drum reverse_cymbal guitar_fret_noise
breath_noise seashore bird_tweet telephone_ring helicopter applause gunshot`.split(
    /\s+/,
  );
if (GM.length !== 128) throw new Error(`GM list has ${GM.length} names`);

const FIELDS = [
  "midi",
  "originalPitch",
  "keyRangeLow",
  "keyRangeHigh",
  "loopStart",
  "loopEnd",
  "coarseTune",
  "fineTune",
  "sampleRate",
];

/** The zones of one WebAudioFont file, without their audio. */
function fontZones(text) {
  const zones = [];
  // Each zone lists its numbers before its base64 `file`.
  for (const chunk of text.split(/\bfile\s*:/).slice(0, -1)) {
    const start = chunk.lastIndexOf("{");
    const body = chunk.slice(start);
    const zone = {};
    for (const key of FIELDS) {
      const m = new RegExp(`\\b${key}\\s*:\\s*(-?[\\d.]+)`).exec(body);
      if (m) zone[key] = Number(m[1]);
    }
    zones.push(zone);
  }
  return zones;
}

async function fonts() {
  const files = (await tree(PACKS.fonts))
    .filter((p) => /^sound\/\d{4}_FluidR3_GM_sf2_file\.js$/.test(p))
    .map((p) => p.slice("sound/".length))
    .sort(byName);
  const programs = {};
  let done = 0;
  const queue = [...files];
  async function worker() {
    for (let file; (file = queue.shift());) {
      const text = await get(`${raw(PACKS.fonts)}sound/${file}`, false);
      const program = Number(file.slice(0, 3));
      const variant = Number(file[3]);
      const zones = fontZones(text).map((z) => {
        const root =
          (z.originalPitch - 100 * (z.coarseTune ?? 0) - (z.fineTune ?? 0)) /
          100;
        const loop =
          z.loopEnd > z.loopStart + 1
            ? [
                round(z.loopStart / z.sampleRate),
                round(z.loopEnd / z.sampleRate),
              ]
            : undefined;
        return {
          low: z.keyRangeLow,
          high: z.keyRangeHigh,
          root: round(root),
          ...(loop ? { loop } : {}),
        };
      });
      (programs[GM[program]] ??= [])[variant] = { file, zones };
      if (++done % 20 === 0) console.log(`fonts: ${done}/${files.length}`);
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  for (const name of Object.keys(programs))
    programs[name] = programs[name].filter(Boolean);
  return {
    ...PACKS.fonts,
    base: `${raw(PACKS.fonts)}sound/`,
    license: "MIT (WebAudioFont data); MIT (FluidR3)",
    programs,
  };
}

const round = (x) => Math.round(x * 1e5) / 1e5;

// ---- Bundled sounds (offline): asset metadata and zone tables from public/audio ---------

const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));

/** The rate, frame count and channels of a PCM16 WAV or a FLAC file in public/audio. */
async function wavInfo(file) {
  const data = await readFile(`public/audio/${file}`);
  if (data.toString("latin1", 0, 4) === "fLaC") {
    // STREAMINFO: 20 bits rate, 3 bits channels - 1, 5 bits depth - 1, 36 bits frames.
    const at = 8 + 10;
    const sampleRate =
      (data[at] << 12) | (data[at + 1] << 4) | (data[at + 2] >> 4);
    const channels = ((data[at + 2] >> 1) & 7) + 1;
    const frames = (data[at + 3] & 15) * 2 ** 32 + data.readUInt32BE(at + 4);
    return { channels, sampleRate, frames };
  }
  let at = 12;
  let info;
  while (at + 8 <= data.length) {
    const kind = data.toString("latin1", at, at + 4);
    const size = data.readUInt32LE(at + 4);
    if (kind === "fmt ")
      info = {
        channels: data.readUInt16LE(at + 10),
        sampleRate: data.readUInt32LE(at + 12),
      };
    if (kind === "data") return { ...info, frames: size / (2 * info.channels) };
    at += 8 + size + (size % 2);
  }
  throw new Error(`No data in ${file}`);
}

/** The bundled file of `stem`: FLAC once scripts/flac.ts has encoded it, else WAV. */
const audioFile = (stem) =>
  existsSync(`public/audio/${stem}.flac`) ? `${stem}.flac` : `${stem}.wav`;
const stemOf = (file) => file.replace(/\.(wav|flac)$/, "");

async function bundled() {
  const assets = {};
  const add = async (id, file, license) => {
    const hash = createHash("sha256")
      .update(await readFile(`public/audio/${file}`))
      .digest("hex")
      .slice(0, 12);
    assets[id] = { file, ...(await wavInfo(file)), license, hash };
  };
  for (const e of await readJson("public/audio/CC0-SOURCES.json"))
    await add(e.id, audioFile(stemOf(e.file)), "CC0-1.0");
  for (const e of await readJson("public/audio/VCSL-SOURCES.json"))
    await add(stemOf(e.asset), audioFile(stemOf(e.asset)), "CC0-1.0");
  for (const e of await readJson("public/audio/VOX-SOURCES.json"))
    await add(e.id, audioFile(stemOf(e.file)), "CC0-1.0");
  for (const e of await readJson("public/audio/SOUNDFONT-SOURCES.json"))
    await add(stemOf(e.asset), audioFile(stemOf(e.asset)), e.license);
  for (const id of ["kalimba", "glass", "rim", "shaker"])
    await add(id, audioFile(id), "MIT");
  const uzu = await readJson("src/score/packs/uzu.json");
  const kit = {};
  for (const [sound, files] of Object.entries(uzu.sounds)) {
    kit[sound] = [];
    for (const [n, f] of files.entries()) {
      const id = `uzu/${sound}/${n}`;
      await add(id, audioFile(f.asset), "Unlicense");
      kit[sound].push(id);
    }
  }
  // Zone tables of the recorded instruments (pitch ranges, roots, loops in seconds).
  const zones = (list) =>
    list.map((z) => ({
      asset: z.sample,
      low: z.low,
      high: z.high,
      root: z.root,
      ...(z.loopEnd > z.loopStart
        ? { loop: [round(z.loopStart), round(z.loopEnd)] }
        : {}),
    }));
  const instruments = {};
  for (const [name, list] of Object.entries(
    await readJson("scripts/data/vcsl-zones.json"),
  ))
    instruments[name] = zones(list);
  for (const [name, list] of Object.entries(
    await readJson("scripts/data/soundfont-zones.json"),
  ))
    instruments[name] = zones(list);
  const vox = {};
  for (const [id, chop] of Object.entries(
    await readJson("scripts/data/vox-chops.json"),
  ))
    vox[id] = {
      root: chop.root,
      ...(chop.loopEnd > chop.loopStart
        ? { loop: [round(chop.loopStart), round(chop.loopEnd)] }
        : {}),
    };
  return { assets, uzu: kit, instruments, vox };
}

await mkdir(OUT, { recursive: true });
const only = process.argv.slice(2);
for (const [file, make] of [
  ["dirt-samples.json", dirt],
  ["drum-machines.json", machines],
  ["vcsl.json", vcsl],
  ["fluidr3.json", fonts],
  ["bundled.json", bundled],
]) {
  if (only.length && !only.some((o) => file.startsWith(o))) continue;
  const data = await make();
  await writeFile(`${OUT}/${file}`, JSON.stringify(data) + "\n");
  console.log(
    `${file}: ${Object.keys(data.sounds ?? data.programs ?? data.assets).length} names`,
  );
}
