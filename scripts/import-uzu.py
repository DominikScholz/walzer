#!/usr/bin/env python3
"""Import uzu-drumkit (Unlicense), Walzer's default drum sounds `bd sd hh oh cp rim …`.
Offline tooling only, standard library only. Run from the repository root.
Downloads are pinned to an uzu-drumkit revision and checked against the SHA-256 recorded in
public/audio/UZU-SOURCES.json. The break under brk/ is skipped: it is a sample of a
commercial record, so the kit's licence cannot cover it.
Writes public/audio/uzu-<sound>-<n>.wav (PCM16 at the original rate and channel count),
public/audio/UZU-SOURCES.json (provenance) and src/score/packs/uzu.json (the index the
score compiler reads).
"""
import array, hashlib, json, sys, urllib.request, wave
from pathlib import Path
from urllib.parse import quote

REVISION = "2f3e05c70ab4d73ad053a1467adec89bd27377a0"
BASE = f"https://raw.githubusercontent.com/tidalcycles/uzu-drumkit/{REVISION}/"
EVIDENCE = f"https://github.com/tidalcycles/uzu-drumkit/blob/{REVISION}/LICENSE"
SKIP = {"brk"}
OUT = Path("public/audio")
PACK = Path("src/score/packs/uzu.json")
CACHE = Path(".cache/uzu-drumkit") / REVISION
CACHE.mkdir(parents=True, exist_ok=True)
manifest_path = OUT / "UZU-SOURCES.json"
expected = {e["source"]: e["sourceSha256"] for e in json.loads(manifest_path.read_text())} if manifest_path.exists() else {}

def fetch(path):
    cached = CACHE / path.replace("/", "__")
    if not cached.exists():
        cached.write_bytes(urllib.request.urlopen(BASE + quote(path)).read())
    return cached

def pcm16(path):
    """Rate, channels, frames, source format and PCM16 samples of a WAV file: integer PCM
    (16, 24 or 32 bit) or IEEE float (32 or 64 bit), plain or WAVE_FORMAT_EXTENSIBLE."""
    data = path.read_bytes()
    if data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise ValueError(f"Not a WAV file: {path.name}")
    fmt = body = None
    at = 12
    while at + 8 <= len(data):
        kind, size = data[at:at + 4], int.from_bytes(data[at + 4:at + 8], "little")
        if kind == b"fmt ": fmt = data[at + 8:at + 8 + size]
        if kind == b"data": body = data[at + 8:at + 8 + size]
        at += 8 + size + (size % 2)
    if fmt is None or body is None:
        raise ValueError(f"Incomplete WAV file: {path.name}")
    tag = int.from_bytes(fmt[0:2], "little")
    channels = int.from_bytes(fmt[2:4], "little")
    rate = int.from_bytes(fmt[4:8], "little")
    bits = int.from_bytes(fmt[14:16], "little")
    if tag == 0xFFFE:  # extensible: the sub-format GUID starts with the plain tag
        tag = int.from_bytes(fmt[24:26], "little")
    if channels not in (1, 2) or tag not in (1, 3):
        raise ValueError(f"Unsupported WAV layout in {path.name}")
    width = bits // 8
    count = len(body) // width
    if tag == 3:
        values = array.array("f" if width == 4 else "d", body[:count * width])
        if sys.byteorder != "little": values.byteswap()
    elif width == 2:
        values = array.array("h", body[:count * 2])
        if sys.byteorder != "little": values.byteswap()
        values = [v / 32768 for v in values]
    else:
        values = [int.from_bytes(body[i:i + width], "little", signed=True) / (1 << (bits - 1))
                  for i in range(0, count * width, width)]
    out = array.array("h", (max(-32768, min(32767, round(v * 32767))) for v in values))
    if sys.byteorder != "little": out.byteswap()
    kind = f"{bits}-bit float" if tag == 3 else f"{bits}-bit"
    return rate, channels, count // channels, kind, out

index = json.loads(fetch("strudel.json").read_text())
entries, pack = [], {}
for sound, files in index.items():
    if sound.startswith("_") or sound in SKIP:
        continue
    pack[sound] = []
    for n, file in enumerate(files):
        source = fetch(file)
        source_hash = hashlib.sha256(source.read_bytes()).hexdigest()
        url = BASE + quote(file)
        if url in expected and expected[url] != source_hash:
            raise RuntimeError(f"Source checksum mismatch: {file}")
        rate, channels, frames, width, pcm = pcm16(source)
        asset = OUT / f"uzu-{sound}-{n}.wav"
        with wave.open(str(asset), "wb") as w:
            w.setnchannels(channels); w.setsampwidth(2); w.setframerate(rate); w.writeframes(pcm.tobytes())
        digest = hashlib.sha256(asset.read_bytes()).hexdigest()
        entries.append({
            "id": f"uzu/{sound}/{n}", "file": asset.name, "upstreamName": file,
            "author": "uzu-drumkit contributors (Mot4i, Switch Angel, Ludens)",
            "source": url, "sourceRevision": REVISION, "sourceSha256": source_hash,
            "license": "Unlicense", "licenseEvidence": EVIDENCE, "sha256": digest,
            "sampleRate": rate, "channels": channels, "frames": frames,
            "conversion": "PCM16 WAV at the original rate, channels and length"
                          + ("" if width == "16-bit" else f" (from {width})") + "; no other processing."})
        pack[sound].append({"asset": asset.stem, "sampleRate": rate, "channels": channels, "frames": frames})
        print(f"{asset.name}: {frames / rate:.3f}s, {rate} Hz, {channels} ch")
manifest_path.write_text(json.dumps(entries, indent=2) + "\n")
PACK.parent.mkdir(parents=True, exist_ok=True)
PACK.write_text(json.dumps({"repo": "tidalcycles/uzu-drumkit", "revision": REVISION, "license": "Unlicense", "sounds": pack}, indent=1) + "\n")
(OUT / "LICENSE-Uzu.txt").write_bytes(fetch("LICENSE").read_bytes())
