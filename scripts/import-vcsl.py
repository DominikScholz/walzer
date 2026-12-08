#!/usr/bin/env python3
"""Import recorded instruments from the Versilian Community Sample Library (CC0).
Offline tooling only, standard library only. Run from the repository root.
Downloads are pinned to a VCSL revision; each recording keeps its first seconds, both channels.
"""
import array, hashlib, json, math, sys, urllib.request, wave
from pathlib import Path
from urllib.parse import quote

REVISION = "c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e"
BASE = f"https://raw.githubusercontent.com/sgossner/VCSL/{REVISION}/"
EVIDENCE = f"https://github.com/sgossner/VCSL/blob/{REVISION}/LICENSE"
LEAD_IN = 0.004
OUT = Path("public/audio")
CACHE = Path(".cache/vcsl") / REVISION
CACHE.mkdir(parents=True, exist_ok=True)
NAMES = "C Cs D Ds E F Fs G Gs A As B".split()

# Each instrument is a list of (file, pitch) recordings. A note plays the nearest one at or
# below it, or with `nearest` the nearest one either way, for recordings unevenly spaced.
# Pitches are MIDI numbers (C4 = 60) and carry the measured tuning where it is more than four
# cents off. The library itself writes middle C as C3.
#   seconds, fade: how much of each recording is kept, and the fade over its end
INSTRUMENTS = {
    # One medium-loud recording per whole tone from C3 to E5, and per minor third beyond
    # that, from F#1 to A6.
    "grand": dict(
        name="Kawai grand piano", prefix="grand", seconds=6, fade=2,
        folder="Chordophones/Zithers/Grand Piano, Kawai/Sustains",
        notes=[(f"GPiano_sus_{name}_v3_rr1_Player.wav", pitch) for name, pitch in [
            ("F#0", 29.88), ("A0", 32.94), ("C1", 35.83), ("D#1", 38.9),
            ("F#1", 42), ("A1", 45), ("C2", 48.09), ("D2", 50), ("E2", 52), ("F#2", 54.05),
            ("G#2", 56), ("A#2", 58), ("C3", 60), ("D3", 62), ("E3", 64), ("F#3", 65.95),
            ("G#3", 68), ("A#3", 70), ("C4", 72), ("D4", 74.05), ("E4", 76.04), ("F#4", 78),
            ("G#4", 80), ("A#4", 82), ("C5", 84), ("D#5", 87), ("F#5", 90), ("A5", 93)]]),
    # Loud strikes, a whole tone apart from C4 to E5. The pitch is the strike tone: an octave
    # below the fourth partial, which is where a tubular bell is heard.
    "tubularBells": dict(
        name="Tubular bells", prefix="bells", seconds=6, fade=2,
        folder="Idiophones/Struck Idiophones/Tubular Bells 1",
        notes=[("chimes_C3_f_rr1.wav", 60), ("chimes_D3_ff_rr1.wav", 62),
               ("chimes_E3_ff_rr2.wav", 64), ("chimes_F#3_fff_rr1.wav", 66),
               ("chimes_G#3_ff_rr1.wav", 68.05), ("chimes_A#3_ff_rr1.wav", 70.08),
               ("chimes_C4_ff_rr2.wav", 72.06), ("chimes_D4_ff_rr2.wav", 74.07),
               ("chimes_E4_ff_rr2.wav", 76.11)]),
    # Five drums, loud single strokes. They are tuned between the notes, so each carries
    # the pitch of its lowest ringing mode.
    "timpani": dict(
        name="Timpani", prefix="timpani", seconds=3, fade=1, nearest=True,
        folder="Membranophones/Struck Membranophones/Timpani 1/Hit",
        notes=[("Timpani1_Hit_v4_rr1_Sum.wav", 41.53), ("Timpani2_Hit_v4_rr1_Sum.wav", 46.84),
               ("Timpani3_Hit_v4_rr1_Sum.wav", 49.54), ("Timpani4_Hit_v4_rr1_Sum.wav", 52.48),
               ("Timpani5_Hit_v4_rr1_Sum.wav", 54.62)]),
    # A loud roll on the middle drum, steady for eight seconds.
    "timpaniRoll": dict(
        name="Timpani roll", prefix="timpani-roll", seconds=8, fade=0.5,
        folder="Membranophones/Struck Membranophones/Timpani 1/Roll",
        notes=[("Timpani3_Roll_v5_rr1_Sum.wav", 49.54)]),
    # Unpitched: one recording, played as it is at C4.
    "gong": dict(
        name="Gong", prefix="gong", seconds=9, fade=3,
        folder="Idiophones/Struck Idiophones/Gong 1", notes=[("gong_fff.wav", 60)]),
    # A roll that swells for 7.4 seconds to its loudest point, then rings.
    "cymbalSwell": dict(
        name="Suspended cymbal", prefix="cymbal-swell", seconds=12, fade=3,
        folder="Idiophones/Struck Idiophones/Suspended Cymbal 1",
        notes=[("susCymb1_cresc_7.5s.wav", 60)]),
    "bassDrum": dict(
        name="Concert bass drum", prefix="bass-drum", seconds=4, fade=1.5,
        folder="Membranophones/Struck Membranophones/Bass Drum 2",
        notes=[("bassdrum_hit_ff.wav", 60)]),
    # Tuned percussion and plucked strings for the example songs, under VCSL's own names so the
    # same code plays in the reference. Every recording VCSL has for the vibraphone and the marimba,
    # every third or fourth string of the harp and kalimba; each note plays the nearest one.
    # The pitches are measured: the harp's files are named with middle C as C4, not C3, and
    # the kalimba's keys sit up to half a semitone from the notes they are named after.
    "vibraphone": dict(
        name="Vibraphone, hard mallets", prefix="vibes", seconds=3.2, fade=1.2, nearest=True,
        folder="Idiophones/Struck Idiophones/Vibraphone/Hard Mallets",
        notes=[(f"Vibes_hard_{name}_v2_rr1_Main.wav", pitch) for name, pitch in [
            ("F2", 52.93), ("A2", 56.85), ("C3", 60.08), ("E3", 64), ("G3", 67), ("B3", 71),
            ("D4", 74), ("F4", 77), ("A4", 81), ("C5", 84), ("E5", 88)]]),
    "harp": dict(
        name="Concert harp", prefix="harp", seconds=3, fade=1, nearest=True,
        folder="Chordophones/Composite Chordophones/Concert Harp",
        notes=[(f"KSHarp_{name}.wav", pitch) for name, pitch in [
            ("G1_f1", 30.81), ("B1_f1", 34.92), ("F2_f1", 40.98), ("A2_f1", 45.02),
            ("E3_f1", 52.01), ("G3_f1", 54.97), ("D4_f1", 61.88), ("F4_f1", 65),
            ("C5_f1", 71.92), ("E5_f1", 75.88), ("B5_f1", 82.87)]]),
    "marimba": dict(
        name="Marimba", prefix="marimba", seconds=1.6, fade=0.6, nearest=True,
        folder="Idiophones/Struck Idiophones/Marimba",
        notes=[(f"Marimba_hit_Outrigger_{name}_med_01.wav", pitch) for name, pitch in [
            ("F1", 41), ("C2", 48), ("G2", 55), ("B2", 59), ("F3", 65), ("C4", 72),
            ("G4", 79), ("B4", 83), ("F5", 89), ("C6", 96)]]),
    "kalimba_tanzania": dict(
        name="Kalimba, Tanzania", prefix="kalimba-tz", seconds=2, fade=0.8, nearest=True,
        folder="Idiophones/Plucked Idiophones/Kalimba, Tanzania",
        notes=[(f"MBira3_pluck_Main_{name}_50_100_rr2.wav", pitch) for name, pitch in [
            ("F2_k9alt", 53.42), ("A#2_k8", 58.55), ("C#3_k16", 60.55), ("F3_k17", 65.44),
            ("A#3_k18", 70.33), ("D4_k19", 73.97), ("F4_k21", 77.35), ("A#4_k2", 82.36),
            ("C#5_k24", 85.37), ("F#5_k1", 89.96)]]),
}

def read(path, seconds):
    """The start of a stereo PCM WAV as (rate, left, right) floats."""
    with wave.open(str(path), "rb") as w:
        rate, width, channels = w.getframerate(), w.getsampwidth(), w.getnchannels()
        if channels != 2 or width not in (2, 3):
            raise ValueError(f"Unsupported source format: {path.name}")
        raw = w.readframes(int(rate * (seconds + 8)))
    if width == 3:  # widen to 32 bits so array can read it
        raw = b"".join(b"\0" + raw[i:i + 3] for i in range(0, len(raw), 3))
    ints = array.array("i" if width == 3 else "h", raw)
    if sys.byteorder != "little": ints.byteswap()
    scale = 1 / (2 ** 31 if width == 3 else 2 ** 15)
    return rate, [v * scale for v in ints[0::2]], [v * scale for v in ints[1::2]]

zones, manifest = {}, []
for instrument, spec in INSTRUMENTS.items():
    seconds, fade_seconds, notes = spec["seconds"], spec["fade"], spec["notes"]
    cut = []
    for file, pitch in notes:
        url = BASE + quote(f"{spec['folder']}/{file}")
        source = CACHE / file
        if not source.exists():
            source.write_bytes(urllib.request.urlopen(url).read())
        rate, left, right = read(source, seconds)
        peak = max(max(map(abs, left)), max(map(abs, right)))
        # The sound starts where either channel first rises to 1% of its peak.
        start = next(i for i in range(len(left)) if max(abs(left[i]), abs(right[i])) > peak * 0.01)
        start = max(0, start - int(LEAD_IN * rate))
        # High notes were recorded for less time than this: keep what there is.
        frames = min(int(seconds * rate), len(left) - start)
        fade = min(int(fade_seconds * rate), frames // 3)
        shape = [1.0] * (frames - fade) + [0.5 + 0.5 * math.cos(math.pi * i / fade) for i in range(fade)]
        left = [left[start + i] * shape[i] for i in range(frames)]
        right = [right[start + i] * shape[i] for i in range(frames)]
        # The recordings differ by several decibels from one to the next: level them by the
        # energy of their first half second.
        head = int(0.5 * rate)
        level = math.sqrt(sum(left[i] ** 2 + right[i] ** 2 for i in range(head)) / head)
        # Some notes reached the two microphones in opposite phase. Left like that they sound
        # hollow and all but vanish in mono, so the right channel is turned over.
        across = sum(a * b for a, b in zip(left, right))
        flipped = across < -0.2 * math.sqrt(sum(a * a for a in left) * sum(b * b for b in right))
        side = -1 / level if flipped else 1 / level
        cut.append((pitch, url, source, rate, [v / level for v in left], [v * side for v in right], flipped))

    gain = 0.9 / max(max(max(map(abs, l)), max(map(abs, r))) for *_, l, r, _ in cut)
    zones[instrument] = []
    for index, (pitch, url, source, rate, left, right, flipped) in enumerate(cut):
        midi = round(pitch)
        asset = spec["prefix"] + (f"-{NAMES[midi % 12]}{midi // 12 - 1}" if len(cut) > 1 else "")
        pcm = array.array("h", [0]) * (2 * len(left))
        pcm[0::2] = array.array("h", (round(v * gain * 32767) for v in left))
        pcm[1::2] = array.array("h", (round(v * gain * 32767) for v in right))
        if sys.byteorder != "little": pcm.byteswap()
        dest = OUT / f"{asset}.wav"
        with wave.open(str(dest), "wb") as w:
            w.setnchannels(2); w.setsampwidth(2); w.setframerate(rate); w.writeframes(pcm.tobytes())
        # The compiler takes the first zone with low <= note <= high + 1.
        if spec.get("nearest"):
            low = (notes[index - 1][1] + pitch) / 2 if index else 0
            high = (pitch + notes[index + 1][1]) / 2 - 1 if index + 1 < len(notes) else 127
        else:
            low = midi - 0.5 if index else 0
            high = round(notes[index + 1][1]) - 1.5 if index + 1 < len(notes) else 127
        zones[instrument].append({
            "sample": asset, "low": round(low, 3), "high": round(high, 3),
            "root": pitch, "loopStart": 0, "loopEnd": 0})
        manifest.append({
            "id": instrument, "name": spec["name"], "zone": index, "asset": dest.name,
            "assetSha256": hashlib.sha256(dest.read_bytes()).hexdigest(),
            "source": url, "sourceSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
            "sourceRevision": REVISION, "license": "CC0-1.0", "licenseEvidence": EVIDENCE,
            "sampleRate": rate, "channels": 2, "frames": len(left),
            "conversion": f"First {len(left) / rate:.3g} s from the sound's start, faded over the last "
                          f"{min(fade_seconds, len(left) / rate / 3):.3g} s; PCM16 at the original rate; levelled to the "
                          f"instrument's other recordings by its first half second."
                          + (" Right channel inverted." if flipped else "")})
        print(asset, f"{rate} Hz")
Path("scripts/data/vcsl-zones.json").write_text(json.dumps(zones, indent=2) + "\n")
(OUT / "VCSL-SOURCES.json").write_text(json.dumps(manifest, indent=2) + "\n")
