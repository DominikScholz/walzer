// A structural check of Score v2 JSON against src/score/types.ts: types, ranges,
// references and limits. Returns the problems found (empty when the score is valid).
// Assets loaded at runtime may lack `sampleRate`/`frames` here; the player fills them in.

import { VOICE_CONTROLS, WORD_CONTROLS } from "./controls.ts";
import { barSeconds, LIMITS } from "./types.ts";

const WAVES = new Set([
  "sine",
  "triangle",
  "sawtooth",
  "square",
  "pulse",
  "supersaw",
  "user",
  "white",
  "pink",
  "brown",
  "crackle",
  "z_sine",
  "z_sawtooth",
  "z_square",
  "z_tan",
  "z_noise",
  "bytebeat",
  "kick",
  "snare",
  "hat",
  "clap",
  "zzfx",
]);

const BUS_FIELDS: Record<string, [number, number] | "string" | "int"> = {
  delaytime: [0.001, 4],
  delayfeedback: [0, 0.98],
  roomsize: [0.1, 10],
  roomfade: [0, 5],
  roomlp: [30, 20000],
  roomdim: [30, 20000],
  roompredelay: [0, 1],
  roomseed: "int",
  roomtype: "string",
  ir: "string",
  irbegin: [0, 1],
  irspeed: [-4, 4],
};

export interface ValidateOptions {
  /** Require `sampleRate` and `frames` on every asset (as the engine does). */
  requirePcm?: boolean;
}

export function validateScore(
  score: unknown,
  options: ValidateOptions = {},
): string[] {
  const errors: string[] = [];
  const fail = (path: string, message: string) => {
    if (errors.length < 50) errors.push(`${path}: ${message}`);
  };
  const isNum = (v: unknown): v is number =>
    typeof v === "number" && Number.isFinite(v);
  const range = (
    path: string,
    v: unknown,
    min: number,
    max: number,
    required = true,
  ) => {
    if (v === undefined) {
      if (required) fail(path, "missing");
      return;
    }
    if (!isNum(v)) fail(path, `not a finite number (${JSON.stringify(v)})`);
    else if (v < min || v > max) fail(path, `${v} outside ${min}–${max}`);
  };
  const str = (path: string, v: unknown, required = false) => {
    if (v === undefined) {
      if (required) fail(path, "missing");
      return;
    }
    if (typeof v !== "string") fail(path, "not a string");
    else if (v.length > LIMITS.string)
      fail(path, `longer than ${LIMITS.string} characters`);
  };

  if (!score || typeof score !== "object" || Array.isArray(score))
    return ["score: not an object"];
  const s = score as Record<string, unknown>;
  if (s.version !== 2) fail("version", "must be 2");
  str("title", s.title);
  range("bpm", s.bpm, 0.6, 19200);
  range("bars", s.bars, 1 / 16, LIMITS.bars);
  range("beatsPerBar", s.beatsPerBar, 1, 32, false);
  range("seconds", s.seconds, 0, LIMITS.seconds);
  if (isNum(s.bpm) && isNum(s.bars) && isNum(s.seconds)) {
    const beats = isNum(s.beatsPerBar) ? s.beatsPerBar : 4;
    const bar = barSeconds({ bpm: s.bpm, beatsPerBar: beats });
    if (!(bar >= 0.1 && bar <= 100))
      fail("bpm", "a bar must last between 0.1 and 100 s");
    else if (Math.abs(s.bars * bar - s.seconds) > 1e-6)
      fail("seconds", "must equal the length of `bars` bars");
  }
  if (s.loop !== undefined && typeof s.loop !== "boolean")
    fail("loop", "not a boolean");
  range("tail", s.tail, 0, LIMITS.tail, false);
  if (
    s.seed !== undefined &&
    !(
      Number.isInteger(s.seed) &&
      (s.seed as number) >= 0 &&
      (s.seed as number) < 2 ** 32
    )
  )
    fail("seed", "must be an integer 0–2^32−1");
  if (
    s.maxPolyphony !== undefined &&
    !(
      Number.isInteger(s.maxPolyphony) &&
      (s.maxPolyphony as number) >= 1 &&
      (s.maxPolyphony as number) <= 256
    )
  )
    fail("maxPolyphony", "must be an integer 1–256");
  if (s.master !== undefined) {
    const m = s.master as Record<string, unknown>;
    range("master.gain", m.gain, 0, 4);
    range("master.dc", m.dc, 0, 100);
    range("master.ceiling", m.ceiling, -24, 0);
    if (!["soft", "hard", "none"].includes(String(m.limiter)))
      fail("master.limiter", "unknown");
  }

  const tracks = s.tracks;
  if (
    !Array.isArray(tracks) ||
    tracks.length < 1 ||
    tracks.length > LIMITS.tracks
  )
    fail("tracks", `needs 1–${LIMITS.tracks} entries`);
  const names = new Set<string>();
  (Array.isArray(tracks) ? tracks : []).forEach((t, i) => {
    const track = t as Record<string, unknown>;
    if (typeof track.name !== "string" || !track.name || track.name.length > 60)
      fail(`tracks[${i}].name`, "needs 1–60 characters");
    else if (names.has(track.name)) fail(`tracks[${i}].name`, "not unique");
    else names.add(track.name);
    range(`tracks[${i}].intensity`, track.intensity, 0, 1, false);
    range(`tracks[${i}].gain`, track.gain, 0, 2, false);
  });

  const assets = (s.assets ?? {}) as Record<string, Record<string, unknown>>;
  if (typeof assets !== "object" || Array.isArray(assets))
    fail("assets", "not an object");
  const assetIds = Object.keys(assets);
  if (assetIds.length > LIMITS.assets)
    fail("assets", `more than ${LIMITS.assets}`);
  for (const id of assetIds) {
    const a = assets[id]!;
    str(`assets.${id}`, id);
    range(
      `assets.${id}.sampleRate`,
      a.sampleRate,
      8000,
      192000,
      !!options.requirePcm,
    );
    range(`assets.${id}.frames`, a.frames, 2, 1_440_000, !!options.requirePcm);
    if (a.channels !== undefined && a.channels !== 1 && a.channels !== 2)
      fail(`assets.${id}.channels`, "must be 1 or 2");
    str(`assets.${id}.name`, a.name);
    str(`assets.${id}.license`, a.license);
  }

  const buses = s.buses;
  if (!Array.isArray(buses) || buses.length < 1 || buses.length > LIMITS.buses)
    fail("buses", `needs 1–${LIMITS.buses} entries`);
  const seconds = isNum(s.seconds) ? s.seconds : Infinity;
  const busField = (path: string, key: string, v: unknown) => {
    const spec = BUS_FIELDS[key];
    if (!spec) return fail(path, `unknown bus field "${key}"`);
    if (spec === "string") {
      str(path, v, true);
      if (key === "ir" && typeof v === "string" && !(v in assets))
        fail(path, `unknown asset "${v}"`);
      if (key === "roomtype" && v !== "generated" && v !== "algorithmic")
        fail(path, "unknown room type");
    } else if (spec === "int") {
      if (!Number.isInteger(v)) fail(path, "not an integer");
    } else range(path, v, spec[0], spec[1]);
  };
  (Array.isArray(buses) ? buses : []).forEach((o, i) => {
    const bus = o as Record<string, unknown>;
    for (const [key, v] of Object.entries(bus)) {
      if (key === "label") {
        if (typeof v !== "number" && typeof v !== "string")
          fail(`buses[${i}].label`, "number or string");
        continue;
      }
      if (key === "changes") continue;
      busField(`buses[${i}].${key}`, key, v);
    }
    const changes = bus.changes;
    if (changes === undefined) return;
    if (!Array.isArray(changes) || changes.length > LIMITS.busChanges)
      return fail(
        `buses[${i}].changes`,
        `needs at most ${LIMITS.busChanges} entries`,
      );
    let last = -Infinity;
    changes.forEach((c, j) => {
      const change = c as Record<string, unknown>;
      const path = `buses[${i}].changes[${j}]`;
      if (!isNum(change.t) || change.t < 0 || change.t >= seconds)
        fail(`${path}.t`, `must be in [0, ${seconds})`);
      if (isNum(change.t)) {
        if (change.t < last) fail(`${path}.t`, "not sorted");
        last = change.t;
      }
      if (Object.keys(change).length < 2) fail(path, "changes nothing");
      for (const [key, v] of Object.entries(change))
        if (key !== "t") busField(`${path}.${key}`, key, v);
    });
  });
  const busCount = Array.isArray(buses) ? buses.length : 0;

  const events = s.events;
  if (!Array.isArray(events)) return [...errors, "events: not an array"];
  if (events.length > LIMITS.events)
    fail("events", `more than ${LIMITS.events}`);
  let lastT = -Infinity;
  events.forEach((e, i) => {
    const event = e as Record<string, unknown>;
    const path = `events[${i}]`;
    if (!isNum(event.t) || event.t < 0 || event.t >= seconds)
      fail(`${path}.t`, `must be in [0, ${seconds})`);
    else {
      if (event.t < lastT) fail(`${path}.t`, "events not sorted by t");
      lastT = event.t;
    }
    if (!isNum(event.d) || event.d <= 0 || event.d > LIMITS.gate)
      fail(`${path}.d`, "must be > 0 and ≤ 2048");
    if (
      !Number.isInteger(event.track) ||
      (event.track as number) < 0 ||
      (event.track as number) >= (Array.isArray(tracks) ? tracks.length : 0)
    )
      fail(`${path}.track`, "not a track index");
    if (
      event.bus !== undefined &&
      !(
        Number.isInteger(event.bus) &&
        (event.bus as number) >= 0 &&
        (event.bus as number) < busCount
      )
    )
      fail(`${path}.bus`, "not a bus index");
    range(`${path}.note`, event.note, 0, 127, false);
    const src = event.src as Record<string, unknown> | undefined;
    if (!src || typeof src !== "object") fail(`${path}.src`, "missing");
    else if ("wave" in src) {
      if (!WAVES.has(String(src.wave)))
        fail(`${path}.src.wave`, `unknown wave "${src.wave}"`);
    } else if ("sample" in src) {
      if (typeof src.sample !== "string" || !(src.sample in assets))
        fail(`${path}.src.sample`, `unknown asset "${src.sample}"`);
      range(`${path}.src.root`, src.root, -24, 151, false);
      if (src.gated !== undefined && typeof src.gated !== "boolean")
        fail(`${path}.src.gated`, "not a boolean");
      if (src.loop !== undefined) {
        const loop = src.loop as unknown[];
        if (
          !Array.isArray(loop) ||
          loop.length !== 2 ||
          !loop.every(isNum) ||
          (loop[0] as number) > (loop[1] as number)
        )
          fail(`${path}.src.loop`, "must be [start, end] in seconds");
      }
    } else if ("wavetable" in src) {
      if (typeof src.wavetable !== "string" || !(src.wavetable in assets))
        fail(`${path}.src.wavetable`, "unknown asset");
      if (!Number.isInteger(src.frame) || (src.frame as number) < 2)
        fail(`${path}.src.frame`, "must be an integer ≥ 2");
    } else fail(`${path}.src`, "needs wave, sample or wavetable");
    const p = event.p as Record<string, unknown> | undefined;
    if (p === undefined) return;
    if (typeof p !== "object" || Array.isArray(p))
      return fail(`${path}.p`, "not an object");
    const keys = Object.keys(p);
    if (keys.length > LIMITS.paramKeys)
      fail(`${path}.p`, `more than ${LIMITS.paramKeys} keys`);
    for (const key of keys) {
      const v = p[key];
      if (Array.isArray(v)) {
        if (v.length > LIMITS.arrayLength || !v.every(isNum))
          fail(`${path}.p.${key}`, "array of at most 64 numbers");
        if (
          key === "duckbus" &&
          !v.every((x) => Number.isInteger(x) && x >= 0 && x < busCount)
        )
          fail(`${path}.p.duckbus`, "not bus indices");
      } else if (typeof v === "string") {
        if (v.length > LIMITS.string)
          fail(`${path}.p.${key}`, "string too long");
        if (VOICE_CONTROLS.has(key) && !WORD_CONTROLS.has(key))
          fail(`${path}.p.${key}`, `not a number (${JSON.stringify(v)})`);
      } else if (!isNum(v))
        fail(`${path}.p.${key}`, `malformed value ${JSON.stringify(v)}`);
    }
  });
  return errors;
}
