#!/usr/bin/env python3
"""Offline conversion of pinned WebAudioFont instrument data to portable PCM zones.
No WebAudioFont player or reference-implementation runtime is used. libsndfile is a build-time decoder.
"""
import array, base64, ctypes as C, ctypes.util, hashlib, json, re, sys, urllib.request, wave
from pathlib import Path
OUT = Path('public/audio')
CACHE = Path('.cache/soundfonts'); CACHE.mkdir(parents=True, exist_ok=True)
SOURCES = json.loads(Path('scripts/soundfont-sources.json').read_text())
class Info(C.Structure):
    _fields_=[('frames',C.c_longlong),('samplerate',C.c_int),('channels',C.c_int),('format',C.c_int),('sections',C.c_int),('seekable',C.c_int)]
sf=C.CDLL(ctypes.util.find_library('sndfile'))
sf.sf_open.argtypes=[C.c_char_p,C.c_int,C.POINTER(Info)];sf.sf_open.restype=C.c_void_p
sf.sf_readf_float.argtypes=[C.c_void_p,C.POINTER(C.c_float),C.c_longlong];sf.sf_readf_float.restype=C.c_longlong
sf.sf_close.argtypes=[C.c_void_p]
def bank_license(file):
    if 'FluidR3' in file: return 'MIT (FluidR3)'
    raise ValueError(f'No confirmed license for {file}; record one before importing it')
manifest=[]; patches={}
for source in SOURCES:
    raw=CACHE/source['file']
    if not raw.exists(): raw.write_bytes(urllib.request.urlopen(source['url']).read())
    if hashlib.sha256(raw.read_bytes()).hexdigest()!=source['sha256']: raise ValueError('Source hash mismatch')
    if raw.suffix=='.wav':
        dest=OUT/'pulse-kick.wav';dest.write_bytes(raw.read_bytes())
        manifest.append({**source,'asset':dest.name,'license':'Unlicense','assetSha256':hashlib.sha256(dest.read_bytes()).hexdigest()});continue
    text=raw.read_text();zones=[]
    # Read the data object without executing downloaded JavaScript.
    blocks=re.findall(r'\{([^{}]*\bkeyRangeLow\s*:[^{}]*)\}',text)
    for i,block in enumerate(blocks):
        def number(key):
            match=re.search(r'\b'+key+r'\s*:\s*(-?[\d.]+)',block)
            if not match: raise ValueError('Missing zone field '+key)
            return float(match[1])
        encoded=re.search(r"\bfile\s*:\s*'([A-Za-z0-9+/=]+)'",block)
        if not encoded: raise ValueError('Unsupported sample encoding')
        data=base64.b64decode(encoded[1]);digest=hashlib.sha256(data).hexdigest()
        asset='font-'+digest[:16]; compressed=CACHE/(asset+'.mp3');compressed.write_bytes(data)
        info=Info();handle=sf.sf_open(str(compressed).encode(),0x10,C.byref(info))
        if not handle or info.channels!=1 or not 0<info.frames<=info.samplerate*30:raise ValueError('Unsupported sample')
        values=(C.c_float*info.frames)()
        try:
            if sf.sf_readf_float(handle,values,info.frames)!=info.frames:raise ValueError('Truncated sample')
        finally:sf.sf_close(handle)
        pcm=array.array('h',(round(max(-1,min(1,x))*32767) for x in values))
        if sys.byteorder!='little':pcm.byteswap()
        dest=OUT/(asset+'.wav')
        with wave.open(str(dest),'wb') as w:
            w.setnchannels(1);w.setsampwidth(2);w.setframerate(info.samplerate);w.writeframes(pcm.tobytes())
        rate=number('sampleRate');start=number('loopStart')/rate;end=number('loopEnd')/rate
        if start<=1/rate or start>=end:start=end=0
        if end>info.frames/info.samplerate:raise ValueError('Loop exceeds decoded sample')
        zones.append({'sample':asset,'low':number('keyRangeLow'),'high':number('keyRangeHigh'),
            'root':number('originalPitch')/100-number('coarseTune')-number('fineTune')/100,
            'loopStart':start,'loopEnd':end})
        manifest.append({'id':source['id'],'zone':i,'asset':dest.name,'assetSha256':hashlib.sha256(dest.read_bytes()).hexdigest(),
            'source':source['url'],'sourceSha256':source['sha256'],'license':'MIT (WebAudioFont data); '+bank_license(source['file']),
            'sampleRate':info.samplerate,'frames':info.frames})
    if not zones:raise ValueError('No zones')
    patches[source['id']]=zones
    print(source['id'],len(zones),'zones')
Path('scripts/data/soundfont-zones.json').write_text(json.dumps(patches,indent=2)+'\n')
(OUT/'SOUNDFONT-SOURCES.json').write_text(json.dumps(manifest,indent=2)+'\n')
