// The core of Walzer's language: every function and control that Walzer's own material
// uses (the example songs, the embed page's song, the snippets of the editor's help and the
// js code blocks of README.md and docs/API.md) or that docs/API.md's reference tables
// name, plus `m`, which the Labels to Module conversion writes. tests/core-surface.test.ts
// keeps the material inside it and the set free of names nothing uses. Everything else
// the library accepts is experimental: kept so pasted code runs, with no guarantee, and
// the editor's hover and completions say so.

export const CORE: ReadonlySet<string> = new Set(
  `
accelerate add adsr all anchor ar arp arrange attack bank begin bpf bpq brak cat choose
chop chord chorus chunk chunkBack clip coarse compress compressor cosine crush cut
cutoff dec decay degrade degradeBy delay delayfb delayfeedback delays delaysync
delaytime det detune dfb dict distort div drive duck duration during early echo end
euclid euclidLegato euclidRot every fast firstOf fit floor fm fmap fmattack fmdec
fmdecay fmh fmsus fmsustain freq ftype gain gate hpf hpq hurry inhabit inside intensity
invert irand isaw iter jux juxBy kcutoff krush lastOf late layer legato linger loop
loopAt loopBegin loopEnd lpa lpattack lpd lpdecay lpdepth lpe lpenv lpf lpq lpr
lprelease lps lpsustain lpsync m mask mini mod mode mul n noise note nudge o off offset
often orbit outside p palindrome pan partials patt pattack pcurve pdec pdecay penv
perlin phaser pick play ply polymeter postgain press pure pw pwrate pwsweep rand range
rangex rarely rdim rel release rev reverb ribbon rlp room roomdim roomfade roomlp
roompredelay roomsize rootNotes round run s samples saw scale scaleTranspose scramble
segment seq setcpm setcps shape shuffle silence sine size slice slow soft someCycles
someCyclesBy sometimes sometimesBy song sound speed splice spread square squeeze stack
striate struct stut sub superimpose sus sustain swing swingBy time timecat transient
transpose tremolo tremolodepth tri triode undegradeBy unison unit vel velocity vib
voicing vowel wchoose when within zoom
`
    .trim()
    .split(/\s+/),
);

/** The tag hover help and completions add to every name outside CORE. */
export const EXPERIMENTAL = "Experimental: kept for pasted code, no guarantee.";
