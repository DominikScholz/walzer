#!/usr/bin/env python3
"""Import a small CC0 drum/transition palette. Offline tooling only: Python + libsndfile.
The application ships PCM16 WAVs and does not depend on libsndfile or FLAC codecs.
Run from the repository root. Downloads are pinned to a Sonic Pi source revision.
"""
import array
import ctypes as C
import ctypes.util
import hashlib
import json
from pathlib import Path
import re
import sys
import urllib.request
from urllib.parse import unquote
import wave

REVISION = "df6f17e4625b0451fa2af8accf2e1e641c7ad458"
BASE = f"https://raw.githubusercontent.com/sonic-pi-net/sonic-pi/{REVISION}"
NAMES = ["bd_haus", "bd_808", "bd_jazz", "sn_dolf", "sn_generic",
         "drum_snare_soft", "drum_cymbal_closed", "drum_cymbal_open",
         "drum_splash_soft", "drum_tom_mid_hard", "perc_snap2", "ambi_swoosh"]
OUT = Path("public/audio")
CACHE = Path(".cache/sonic-pi-samples") / REVISION
OUT.mkdir(parents=True, exist_ok=True)
CACHE.mkdir(parents=True, exist_ok=True)
manifest = OUT / "CC0-SOURCES.json"
expected = {e["upstreamName"]: e["sourceSha256"] for e in json.loads(manifest.read_text())} if manifest.exists() else {}

class Info(C.Structure):
    _fields_ = [("frames", C.c_longlong), ("samplerate", C.c_int), ("channels", C.c_int),
                ("format", C.c_int), ("sections", C.c_int), ("seekable", C.c_int)]

library = ctypes.util.find_library("sndfile")
if not library:
    raise SystemExit("Install libsndfile to regenerate imported samples. Bundled WAVs need no decoder dependency.")
sf = C.CDLL(library)
sf.sf_open.argtypes = [C.c_char_p, C.c_int, C.POINTER(Info)]
sf.sf_open.restype = C.c_void_p
sf.sf_readf_float.argtypes = [C.c_void_p, C.POINTER(C.c_float), C.c_longlong]
sf.sf_readf_float.restype = C.c_longlong
sf.sf_close.argtypes = [C.c_void_p]

sources = urllib.request.urlopen(f"{BASE}/etc/samples/README.md").read().decode()
entries = []
for name in NAMES:
    url = f"{BASE}/etc/samples/{name}.flac"
    downloaded = CACHE / f"{name}.flac"
    if not downloaded.exists():
        downloaded.write_bytes(urllib.request.urlopen(url).read())
    source_hash = hashlib.sha256(downloaded.read_bytes()).hexdigest()
    if name in expected and expected[name] != source_hash:
        raise RuntimeError(f"Source checksum mismatch: {name}")
    info = Info()
    handle = sf.sf_open(str(downloaded).encode(), 0x10, C.byref(info))
    if not handle or info.channels not in (1, 2) or not 0 < info.frames <= info.samplerate * 30:
        raise RuntimeError(f"Unsupported source: {name}")
    samples = (C.c_float * (info.frames * info.channels))()
    try:
        if sf.sf_readf_float(handle, samples, info.frames) != info.frames:
            raise RuntimeError(f"Truncated source: {name}")
    finally:
        sf.sf_close(handle)
    # Preserve rate, channels, duration and dynamics. Only the file encoding changes.
    pcm = array.array('h', (round(max(-1, min(1, x)) * 32767) for x in samples))
    if sys.byteorder != 'little':
        pcm.byteswap()
    asset = OUT / f"sp-{name.replace('_', '-')}.wav"
    with wave.open(str(asset), 'wb') as wav:
        wav.setnchannels(info.channels)
        wav.setsampwidth(2)
        wav.setframerate(info.samplerate)
        wav.writeframes(pcm.tobytes())
    match = re.search(rf"^.*`:?{re.escape(name)}`.*?(https?://\S+)", sources, re.MULTILINE)
    origin = match.group(1).rstrip('/').replace('http://', 'https://') if match else None
    author = unquote(origin.split('/people/')[1].split('/')[0]) if origin and '/people/' in origin else None
    entries.append({"id":asset.stem,"file":asset.name,"upstreamName":name,"author":author,
        "originalSource":origin,"source":url,"sourceRevision":REVISION,"license":"CC0-1.0",
        "licenseEvidence":f"https://github.com/sonic-pi-net/sonic-pi/blob/{REVISION}/LICENSE.md#samples","licenseUrl":"https://creativecommons.org/publicdomain/zero/1.0/",
        "sourceSha256":source_hash,
        "sha256":hashlib.sha256(asset.read_bytes()).hexdigest(),"sampleRate":info.samplerate,
        "channels":info.channels,"frames":info.frames,
        "conversion":"FLAC to PCM16 WAV; original sample rate, channels and duration; no normalization, EQ or dynamics processing."})
    print(f"{asset.name}: {info.frames/info.samplerate:.3f}s, {info.samplerate}Hz, {info.channels}ch")
(OUT / "CC0-SOURCES.json").write_text(json.dumps(entries,indent=2)+'\n')
(OUT / "LICENSE-CC0.txt").write_bytes(urllib.request.urlopen('https://raw.githubusercontent.com/spdx/license-list-data/v3.27.0/text/CC0-1.0.txt').read())
