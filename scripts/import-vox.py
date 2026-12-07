#!/usr/bin/env python3
"""Cut pitched vocal chops out of one CC0 recording. Offline tooling only: Python and
libsndfile, which decodes the MP3. Run from the repository root. The download is the
recording's public preview, pinned by its hash; the original needs a Freesound login.
"""
import array, ctypes as C, ctypes.util, hashlib, json, math, sys, urllib.request, wave
from pathlib import Path

PAGE = "https://freesound.org/people/f-r-a-g-i-l-e/sounds/571242/"
URL = "https://cdn.freesound.org/previews/571/571242_8466114-hq.mp3"
SHA256 = "8f3e75fd82f1612653dde01dcd1b487aa8ca8af3c4ea0dc61a0b5fde8cb894be"
# Each chop is one syllable the singer holds on a single pitch (the take is tuned to
# exact semitones): name, start and end in seconds, MIDI pitch.
CHOPS = [("vox-ah", 2.595, 2.860, 55), ("vox-oh", 13.590, 14.000, 57),
         ("vox-eh", 0.400, 0.700, 62), ("vox-oo", 0.140, 0.360, 64)]
FADE = 0.004
# The two longest are steady enough to hold: they get a loop of whole periods inside
# the vowel, chosen where the wave leaving the loop best matches the wave entering it.
LOOPED = {"vox-ah", "vox-oh"}
OUT = Path("public/audio")
CACHE = Path(".cache/vox"); CACHE.mkdir(parents=True, exist_ok=True)

class Info(C.Structure):
    _fields_ = [("frames", C.c_longlong), ("samplerate", C.c_int), ("channels", C.c_int),
                ("format", C.c_int), ("sections", C.c_int), ("seekable", C.c_int)]
sf = C.CDLL(ctypes.util.find_library("sndfile"))
sf.sf_open.argtypes = [C.c_char_p, C.c_int, C.POINTER(Info)]; sf.sf_open.restype = C.c_void_p
sf.sf_readf_float.argtypes = [C.c_void_p, C.POINTER(C.c_float), C.c_longlong]
sf.sf_readf_float.restype = C.c_longlong
sf.sf_close.argtypes = [C.c_void_p]

source = CACHE / "571242-hq.mp3"
if not source.exists():
    request = urllib.request.Request(URL, headers={"User-Agent": "walzer-import"})
    source.write_bytes(urllib.request.urlopen(request).read())
if hashlib.sha256(source.read_bytes()).hexdigest() != SHA256:
    raise ValueError("Source hash mismatch")
info = Info(); handle = sf.sf_open(str(source).encode(), 0x10, C.byref(info))
if not handle: raise ValueError("Cannot decode the source")
values = (C.c_float * (info.frames * info.channels))()
try:
    if sf.sf_readf_float(handle, values, info.frames) != info.frames: raise ValueError("Truncated source")
finally:
    sf.sf_close(handle)
rate, channels = info.samplerate, info.channels
mono = [sum(values[i * channels + c] for c in range(channels)) / channels for i in range(info.frames)]

def loop_points(cut, midi):
    period = rate / (440 * 2 ** ((midi - 69) / 12))
    span = int(2 * period)
    best = None
    for first in range(int(0.07 * rate), int(0.14 * rate)):
        for periods in range(20, 80):
            last = first + round(periods * period)
            if last + span > len(cut) - int(0.012 * rate): break
            if (last - first) / rate < 0.11: continue
            error = sum((cut[first + i] - cut[last + i]) ** 2 for i in range(0, span, 3))
            energy = sum(cut[first + i] ** 2 for i in range(0, span, 3)) or 1e-9
            # Prefer a long loop a little, so the vowel does not buzz at the loop rate.
            score = error / energy - 0.02 * (last - first) / rate
            if best is None or score < best[0]: best = (score, first, last, error / energy)
    first, last = best[1], best[2]
    # The voice still changes a little across the loop. Blend the last stretch of the
    # loop into what comes just before its start, so the jump back is seamless.
    blend = min(int(0.05 * rate), first)
    for i in range(blend):
        weight = (i + 1) / blend
        at = last - blend + i
        cut[at] = cut[at] * (1 - weight) + cut[first - blend + i] * weight
    return first, last

manifest, chops = [], {}
for name, start, end, midi in CHOPS:
    cut = mono[int(start * rate):int(end * rate)]
    fade = int(FADE * rate)
    for i in range(fade):  # a few milliseconds in and out, so the cut does not click
        gain = 0.5 - 0.5 * math.cos(math.pi * i / fade)
        cut[i] *= gain; cut[-1 - i] *= gain
    loop = [0, 0]
    if name in LOOPED:
        first, last = loop_points(cut, midi)
        loop = [first / rate, last / rate]
        print(f"  loop {loop[0]:.4f}-{loop[1]:.4f} s")
    peak = max(map(abs, cut))
    pcm = array.array("h", (round(v / peak * 0.9 * 32767) for v in cut))
    if sys.byteorder != "little": pcm.byteswap()
    dest = OUT / f"{name}.wav"
    with wave.open(str(dest), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(pcm.tobytes())
    chops[name] = {"root": midi, "loopStart": loop[0], "loopEnd": loop[1]}
    manifest.append({"id": name, "file": dest.name, "root": midi, "start": start, "end": end,
                     "loopStart": loop[0], "loopEnd": loop[1],
                     "upstreamName": "Vocal Chops, Female Dry", "author": "f-r-a-g-i-l-e",
                     "originalSource": PAGE, "source": URL, "sourceSha256": SHA256,
                     "license": "CC0-1.0", "licenseEvidence": PAGE,
                     "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
                     "sha256": hashlib.sha256(dest.read_bytes()).hexdigest(),
                     "sampleRate": rate, "channels": 1, "frames": len(cut),
                     "conversion": "One held syllable cut from the MP3 preview, both channels summed, "
                                   "4 ms fades, peak set to 0.9; PCM16 at the original rate."
                                   + (" The end of the loop is blended into the 50 ms before its start." if name in LOOPED else "")})
    print(name, f"{len(cut) / rate:.3f} s")
(OUT / "VOX-SOURCES.json").write_text(json.dumps(manifest, indent=2) + "\n")
Path("scripts/data/vox-chops.json").write_text(json.dumps(chops, indent=2) + "\n")
