//! One sounding note of a Score v2 event: its source and per-voice signal chain.
//! Voices render a block at a time, one stage after another,
//! so each stage runs as a tight loop and stages a note does not use cost nothing.
// Each stage walks several per-sample buffers (output, frequency, level) with one index;
// that reads more plainly than zipped iterators, so this lint is off for the voice code.
#![allow(clippy::needless_range_loop)]
use super::controls::{Params, C};
use super::score::{Event, Score, Source, Wave};
use crate::dsp::convolution::FX_BLOCK;
use crate::dsp::env::Adsr;
use crate::dsp::filter::{prewarp, Biquad, Hilbert, Ladder, LadderCoef, OnePole, Svf, SvfCoef};
use crate::dsp::fx::{self, Coarse, Compressor, CompressorSettings, Curve, Octer, Phaser, Squiz};
use crate::dsp::fx::{Transient, Waveloss};
use crate::dsp::osc::{self, Basic};
use crate::dsp::vowel::Vowel;
use crate::dsp::zzfx::{Zzfx, ZzfxParams};
use crate::dsp::{bipolar, fract, hash, midi_to_hz, sin_turns, unipolar, wrap, Lfo};

/// Seconds over which a picked-up note fades in and a stolen or handed-over note fades out.
pub const PICKUP_FADE: f32 = 0.005;
/// Frames between updates of modulated filter coefficients and wavetable positions.
const CONTROL: u32 = 16;
/// Frames of the bytebeat counter per second at MIDI 60.
const BYTEBEAT_RATE: f64 = 8000.0;

/// Lengths (per channel) of the delay memory sections a voice may need; zero when no event
/// of the score uses the effect.
#[derive(Clone, Copy, Debug, Default)]
pub struct Layout {
    pub zdelay: usize,
    pub squiz: usize,
    pub comb: usize,
    pub chorus: usize,
    pub leslie: usize,
    pub stretch: usize,
}
impl Layout {
    pub fn for_score(score: &Score, sr: f32) -> Self {
        let mut l = Layout::default();
        for e in &score.events {
            let p = score.resolve(e);
            let zz = matches!(e.src, Source::Wave(w) if w.is_zzfx());
            let array_delay = p
                .is_set(C::Zzfx)
                .then(|| score.arrays[p.get(C::Zzfx) as usize].get(16).copied())
                .flatten()
                .unwrap_or(0.0);
            // ZzFX echoes read back `delay` seconds (at most one second).
            let delay = if zz { p.get(C::Zdelay) } else { 0.0 }.max(array_delay.clamp(0.0, 1.0));
            if delay > 0.0 {
                l.zdelay = l.zdelay.max((delay * sr) as usize + 2);
            }
            if p.get(C::Squiz) > 1.0 {
                l.squiz = 4096;
            }
            if p.get(C::Comb) > 0.0 {
                l.comb = (sr / 80.0) as usize + 4;
            }
            if p.get(C::Chorus) > 0.0 {
                l.chorus = (sr * 0.04) as usize + 4;
            }
            if p.get(C::Leslie) > 0.0 {
                l.leslie = (sr * 0.01) as usize + 4;
            }
            if p.get(C::Stretch) != 0.0 {
                l.stretch = (sr * 0.06) as usize + 4;
            }
        }
        l
    }
    pub fn total(&self) -> usize {
        self.zdelay + 2 * (self.squiz + self.comb + self.chorus + self.leslie + self.stretch)
    }
    /// (offset, length) of a section for channel `ch`.
    fn section(&self, which: usize, ch: usize) -> (usize, usize) {
        let sizes = [
            self.squiz,
            self.comb,
            self.chorus,
            self.leslie,
            self.stretch,
        ];
        let mut offset = self.zdelay;
        for size in &sizes[..which] {
            offset += 2 * size;
        }
        (offset + ch * sizes[which], sizes[which])
    }
}
const SQUIZ: usize = 0;
const COMB: usize = 1;
const CHORUS: usize = 2;
const LESLIE: usize = 3;
const STRETCH: usize = 4;

/// What a voice needs from the engine while it renders.
pub struct Shared<'a> {
    pub sr: f32,
    pub score: &'a Score,
    pub layout: &'a Layout,
}

/// Per-block working buffers, shared by all voices.
pub struct Scratch {
    pub out: [[f32; FX_BLOCK]; 2],
    freq: [f32; FX_BLOCK],
    level: [f32; FX_BLOCK],
}
impl Default for Scratch {
    fn default() -> Self {
        Self {
            out: [[0.0; FX_BLOCK]; 2],
            freq: [0.0; FX_BLOCK],
            level: [0.0; FX_BLOCK],
        }
    }
}

#[derive(Clone, Copy, Default)]
struct Filter {
    on: bool,
    /// 0 low-pass, 1 high-pass, 2 band-pass.
    mode: u8,
    /// 0 two-pole, 1 ladder, 2 four-pole.
    kind: u8,
    base: f32,
    q: f32,
    resonance: f32,
    drive: f32,
    env: Adsr,
    depth: f32,
    anchor: f32,
    lfo: Lfo,
    lfo_octaves: f32,
    lfo_hz: f32,
    lfo_dc: f32,
    lfo_on: bool,
    modulated: bool,
    coef: SvfCoef,
    ladder: LadderCoef,
    stages: [[Svf; 2]; 2],
    ladders: [Ladder; 2],
}
impl Filter {
    #[allow(clippy::too_many_arguments)]
    fn new(
        mode: u8,
        kind: u8,
        hz: f32,
        q: f32,
        envelope: [f32; 5],
        anchor: f32,
        lfo: [f32; 6],
        drive: f32,
        sr: f32,
        seed: u32,
    ) -> Self {
        let [depth, attack, decay, sustain, release] = envelope;
        let [rate, octaves, hz_depth, shape, skew, dc] = lfo;
        let lfo_on = rate > 0.0 && (octaves != 0.0 || hz_depth != 0.0);
        let mut f = Self {
            on: true,
            mode,
            kind: if mode == 0 { kind } else { 0 },
            base: hz.max(1.0),
            // Low- and high-pass Q is a resonance in dB as for Web Audio biquads; band-pass Q
            // is the usual center-to-bandwidth ratio.
            q: if mode == 2 {
                q.max(0.05)
            } else {
                10f32.powf(q / 20.0)
            },
            resonance: q,
            drive,
            env: Adsr {
                attack,
                hold: 0.0,
                decay,
                sustain,
                release,
                curved: false,
            },
            depth,
            anchor,
            lfo: Lfo::new(rate * CONTROL as f32, sr, shape as u8, skew, 0.0, seed),
            lfo_octaves: octaves,
            lfo_hz: hz_depth,
            lfo_dc: dc,
            lfo_on,
            modulated: depth != 0.0 || lfo_on,
            ..Default::default()
        };
        f.update(0.0, f32::INFINITY, sr);
        f
    }
    fn update(&mut self, t: f32, gate: f32, sr: f32) {
        let mut hz = self.base;
        if self.depth != 0.0 {
            // A negative depth sweeps the same range the other way (measured): from the
            // cutoff at the onset up to the top as the envelope falls.
            let env = self.env.level(t, gate);
            let shape = if self.depth < 0.0 { 1.0 - env } else { env };
            hz *= (self.depth.abs() * (shape - self.anchor)).exp2();
        }
        if self.lfo_on {
            let v = (self.lfo.tick() + 1.0) * 0.5 - self.lfo_dc;
            hz = hz * (self.lfo_octaves * v).exp2() + self.lfo_hz * v;
        }
        let g = prewarp(hz.clamp(10.0, sr * 0.48), sr);
        if self.kind == 1 {
            self.ladder = LadderCoef::from_g(g, self.resonance);
        } else {
            self.coef = SvfCoef::from_g(g, self.q);
        }
    }
    /// Filter `buf` of channel `ch` with the current coefficients.
    fn run(&mut self, ch: usize, buf: &mut [f32]) {
        let c = self.coef;
        let [first, second] = &mut self.stages[ch];
        match (self.mode, self.kind) {
            (0, 1) => {
                let (l, d) = (self.ladder, self.drive);
                for x in buf {
                    *x = self.ladders[ch].tick(&l, *x, d);
                }
            }
            (0, 2) => {
                for x in buf {
                    *x = second.low(&c, first.low(&c, *x));
                }
            }
            (0, _) => {
                for x in buf {
                    *x = first.low(&c, *x);
                }
            }
            (1, _) => {
                for x in buf {
                    *x = first.high(&c, *x);
                }
            }
            _ => {
                for x in buf {
                    *x = first.band(&c, *x);
                }
            }
        }
    }
}

/// The source part of a voice.
#[derive(Clone, Copy, PartialEq, Eq, Default)]
enum Kind {
    #[default]
    Osc,
    Noise,
    Crackle,
    Zzfx,
    Bytebeat,
    Drum,
    Sample,
    Wavetable,
}

pub struct Voice {
    pub active: bool,
    pub event: u32,
    pub track: u16,
    pub bus: u16,
    pub onset: u64,
    pub cut: Option<i64>,
    /// Frame at which the gate closes (`u64::MAX`: plays to its natural end).
    pub gate_end: u64,
    /// Fading out after being stolen or handed over; not counted against the voice cap.
    pub fading: bool,
    fade: f32,
    fade_step: f32,
    fade_start: u64,
    pub sends: [f32; 3],
    p: Params,
    kind: Kind,
    wave: Wave,
    source_stereo: bool,
    stereo: bool,
    seed: u32,
    // Amplitude.
    env: Adsr,
    amp: f32,
    postgain: f32,
    pan: [f32; 2],
    // Pitch.
    freq: f32,
    pitch_modulated: bool,
    penv: Option<(Adsr, f32, f32)>,
    vib: [f32; 2],
    vib_phase: f32,
    accelerate: f32,
    fm: Option<(f32, f32, Adsr, u8)>,
    fm_phase: f32,
    // Oscillators.
    unison: usize,
    phases: [f32; 16],
    ratios: [f32; 16],
    unison_pans: [[f32; 2]; 16],
    unison_gain: f32,
    coefficients: Option<u32>,
    pw: f32,
    pw_lfo: Lfo,
    pw_depth: f32,
    noise_mix: f32,
    pink: [f32; 3],
    brown: f32,
    crackle: f32,
    density: f32,
    // Samples and tables.
    asset: u16,
    pos: f64,
    rate: f64,
    start: f64,
    end: f64,
    reverse: bool,
    looping: Option<(f64, f64)>,
    table_frame: u32,
    table_count: u32,
    table_pos: f32,
    warp_amount: f32,
    warp_mode: u8,
    table: [f32; 12],
    table_env: [Adsr; 2],
    table_lfo: [Lfo; 2],
    // Other sources.
    zzfx: Zzfx,
    program: u32,
    beat: f64,
    beat_step: f64,
    beat_last: f64,
    beat_value: f32,
    drum_decay: f32,
    drum_phase: f32,
    drum_noise: f32,
    // Filters and effects.
    filters: [Filter; 3],
    djf: Option<(SvfCoef, bool)>,
    djf_state: [Svf; 2],
    bricks: [Option<[Biquad; 4]>; 2],
    brick_state: [[[Biquad; 4]; 2]; 2],
    vowel: Option<[Vowel; 2]>,
    coarse: u32,
    coarse_state: [Coarse; 2],
    crush: f32,
    shape: f32,
    shapevol: f32,
    distort: f32,
    distortvol: f32,
    curve: Curve,
    triode: f32,
    krush: f32,
    krush_coef: SvfCoef,
    krush_state: [Svf; 2],
    squiz: f32,
    squiz_state: [Squiz; 2],
    waveloss: f32,
    waveloss_random: bool,
    waveloss_state: [Waveloss; 2],
    octer: [f32; 3],
    octer_state: [Octer; 2],
    ring: [f32; 3],
    ring_phase: f32,
    fshift: f32,
    fshift_phase: f32,
    hilbert: [Hilbert; 2],
    comb: f32,
    comb_delay: f32,
    chorus: f32,
    chorus_phase: [f32; 3],
    leslie: [f32; 3],
    leslie_phase: f32,
    stretch: f32,
    stretch_phase: f32,
    transient: [f32; 2],
    transient_coefs: (f32, f32),
    transient_state: [Transient; 2],
    tremolo: Option<(Lfo, f32)>,
    compressor: Option<CompressorSettings>,
    compressor_state: Compressor,
    phaser: Option<(Lfo, f32, f32, f32)>,
    phaser_state: [Phaser; 2],
    phaser_coef: f32,
    control: u32,
    memory: Vec<f32>,
    write: usize,
}

fn adsr(p: &Params, a: C, d: C, s: C, r: C) -> Adsr {
    Adsr {
        attack: p.get(a),
        hold: 0.0,
        decay: p.get(d),
        sustain: p.get(s),
        release: p.get(r),
        curved: false,
    }
}

impl Voice {
    pub fn new(memory: usize) -> Self {
        Self {
            active: false,
            event: 0,
            track: 0,
            bus: 0,
            onset: 0,
            cut: None,
            gate_end: u64::MAX,
            fading: false,
            fade: 1.0,
            fade_step: 0.0,
            fade_start: u64::MAX,
            sends: [0.0; 3],
            p: Params::default(),
            kind: Kind::Osc,
            wave: Wave::Sine,
            source_stereo: false,
            stereo: false,
            seed: 1,
            env: Adsr::default(),
            amp: 1.0,
            postgain: 1.0,
            pan: [0.0; 2],
            freq: 440.0,
            pitch_modulated: false,
            penv: None,
            vib: [0.0; 2],
            vib_phase: 0.0,
            accelerate: 0.0,
            fm: None,
            fm_phase: 0.0,
            unison: 1,
            phases: [0.0; 16],
            ratios: [1.0; 16],
            unison_pans: [[1.0; 2]; 16],
            unison_gain: 1.0,
            coefficients: None,
            pw: 0.5,
            pw_lfo: Lfo::default(),
            pw_depth: 0.0,
            noise_mix: 0.0,
            pink: [0.0; 3],
            brown: 0.0,
            crackle: 0.0,
            density: 0.0,
            asset: 0,
            pos: 0.0,
            rate: 1.0,
            start: 0.0,
            end: 0.0,
            reverse: false,
            looping: None,
            table_frame: 0,
            table_count: 0,
            table_pos: 0.0,
            warp_amount: 0.0,
            warp_mode: 0,
            table: [0.0; 12],
            table_env: [Adsr::default(); 2],
            table_lfo: [Lfo::default(); 2],
            zzfx: Zzfx::default(),
            program: 0,
            beat: 0.0,
            beat_step: 0.0,
            beat_last: -1.0,
            beat_value: 0.0,
            drum_decay: 0.1,
            drum_phase: 0.0,
            drum_noise: 0.0,
            filters: [Filter::default(); 3],
            djf: None,
            djf_state: [Svf::default(); 2],
            bricks: [None; 2],
            brick_state: [[[Biquad::default(); 4]; 2]; 2],
            vowel: None,
            coarse: 1,
            coarse_state: [Coarse::default(); 2],
            crush: 0.0,
            shape: 0.0,
            shapevol: 1.0,
            distort: 0.0,
            distortvol: 1.0,
            curve: Curve::SCurve,
            triode: 0.0,
            krush: 0.0,
            krush_coef: SvfCoef::default(),
            krush_state: [Svf::default(); 2],
            squiz: 1.0,
            squiz_state: [Squiz::default(); 2],
            waveloss: 0.0,
            waveloss_random: false,
            waveloss_state: [Waveloss::default(); 2],
            octer: [0.0; 3],
            octer_state: [Octer::default(); 2],
            ring: [0.0; 3],
            ring_phase: 0.0,
            fshift: 0.0,
            fshift_phase: 0.0,
            hilbert: [Hilbert::default(); 2],
            comb: 0.0,
            comb_delay: 1.0,
            chorus: 0.0,
            chorus_phase: [0.0; 3],
            leslie: [0.0; 3],
            leslie_phase: 0.0,
            stretch: 0.0,
            stretch_phase: 0.0,
            transient: [0.0; 2],
            transient_coefs: (0.0, 0.0),
            transient_state: [Transient::default(); 2],
            tremolo: None,
            compressor: None,
            compressor_state: Compressor::default(),
            phaser: None,
            phaser_state: [Phaser::default(); 2],
            phaser_coef: 0.0,
            control: 0,
            memory: vec![0.0; memory],
            write: 0,
        }
    }

    /// Source-dependent defaults and the rules that tie controls together.
    pub fn resolve(score: &Score, e: &Event) -> Params {
        let mut p = score.resolve(e);
        let (wavetable, looped) = match e.src {
            Source::Wavetable { .. } => (true, false),
            Source::Sample { looping, .. } => (false, looping.is_some()),
            _ => (false, false),
        };
        let drum = matches!(e.src, Source::Wave(w) if w.is_drum());
        // Synths sustain at 0.6 unless the event shapes its envelope itself.
        let synth = matches!(e.src, Source::Wave(w) if w.level(false) < 1.0);
        let shaped = [C::Attack, C::Decay, C::Sustain, C::Release]
            .into_iter()
            .any(|c| p.is_set(c));
        if !p.is_set(C::Attack) {
            p.set(C::Attack, 0.001);
        }
        if !p.is_set(C::Decay) {
            let d = match e.src {
                Source::Wave(w) if drum => w.drum_decay(),
                _ => 0.05,
            };
            p.set(C::Decay, d);
        }
        if !p.is_set(C::Sustain) {
            p.set(C::Sustain, if synth && !shaped { 0.6 } else { 1.0 });
        }
        if !p.is_set(C::Release) {
            p.set(C::Release, if wavetable || looped { 0.1 } else { 0.01 });
        }
        // Pitch envelope: a lone attack scoops up into the note, a decay falls back to it.
        if p.is_set(C::Penv) {
            let others = p.is_set(C::Pdecay) || p.is_set(C::Psustain) || p.is_set(C::Prelease);
            if !p.is_set(C::Pattack) {
                p.set(C::Pattack, if others { 0.0 } else { 0.2 });
            }
            if !p.is_set(C::Psustain) {
                p.set(C::Psustain, if p.is_set(C::Pdecay) { 0.0 } else { 1.0 });
            }
            if !p.is_set(C::Pdecay) {
                p.set(C::Pdecay, 0.0);
            }
            if !p.is_set(C::Prelease) {
                p.set(C::Prelease, 0.0);
            }
            if !p.is_set(C::Panchor) {
                p.set(C::Panchor, p.get(C::Psustain));
            }
        }
        if !p.is_set(C::Unison) {
            let n = if e.src == Source::Wave(Wave::Supersaw) {
                5.0
            } else {
                1.0
            };
            p.set(C::Unison, n);
        }
        p
    }

    /// The MIDI note the voice plays: `freq`, else the event's note, else MIDI 48.
    fn note(p: &Params, e: &Event) -> Option<f32> {
        if p.is_set(C::Freq) {
            Some(crate::dsp::hz_to_midi(p.get(C::Freq)))
        } else if !e.note.is_nan() {
            Some(e.note)
        } else {
            None
        }
    }
    /// Playback rate of a sample source in recorded frames per output frame.
    fn sample_rate_ratio(score: &Score, e: &Event, p: &Params, sr: f32) -> f64 {
        let Source::Sample { asset, root, .. } = e.src else {
            return 1.0;
        };
        let recording = score.assets[asset as usize].sample_rate as f64 / sr as f64;
        let pitch = Self::note(p, e).map_or(1.0, |n| ((n - root) as f64 / 12.0).exp2());
        p.get(C::Speed) as f64 * pitch * recording
    }

    /// Seconds from the onset to silence: the gate plus the release, or the natural length of
    /// one-shot samples, drums and ZzFX sounds.
    pub fn extent(score: &Score, e: &Event, sr: f32) -> f64 {
        let p = Self::resolve(score, e);
        let gated = e.d + p.get(C::Release) as f64;
        match e.src {
            Source::Wave(w) if w.is_drum() => {
                if w == Wave::Kick {
                    0.7
                } else {
                    p.get(C::Decay) as f64 * 7.0
                }
            }
            Source::Wave(w) if w.is_zzfx() || p.is_set(C::Zzfx) => {
                let z = Self::zzfx_params(score, &p, e, w);
                (z.attack + z.decay + z.sustain + z.release + z.delay) as f64 + 10.0 / sr as f64
            }
            Source::Sample {
                asset,
                gated: is_gated,
                looping,
                ..
            } => {
                let frames = score.assets[asset as usize].data.len() as f64;
                let (b, en) = (p.get(C::Begin) as f64, p.get(C::End) as f64);
                let region = ((en - b) * frames).max(0.0);
                let rate = Self::sample_rate_ratio(score, e, &p, sr).abs().max(1e-6) * sr as f64;
                let a = p.get(C::Accelerate) as f64;
                // With `accelerate` the rate grows as 2^(a·t); solve for the region's end.
                let natural = if a == 0.0 {
                    region / rate
                } else {
                    let x = 1.0 + region * a * std::f64::consts::LN_2 / rate;
                    if x <= 0.0 {
                        2048.0
                    } else {
                        x.log2() / a
                    }
                };
                if looping.is_some() {
                    gated
                } else if is_gated {
                    gated.min(natural)
                } else {
                    natural.min(4096.0)
                }
            }
            _ => gated,
        }
    }

    fn zzfx_params(score: &Score, p: &Params, e: &Event, w: Wave) -> ZzfxParams {
        if p.is_set(C::Zzfx) {
            let mut z = ZzfxParams::from_array(&score.arrays[p.get(C::Zzfx) as usize]);
            if z.frequency == 0.0 {
                z.frequency = midi_to_hz(Self::note(p, e).unwrap_or(48.0));
            }
            return z;
        }
        let attack = p.get(C::Attack);
        let decay = p.get(C::Decay);
        ZzfxParams {
            volume: 1.0,
            randomness: p.get(C::Zrand),
            frequency: midi_to_hz(Self::note(p, e).unwrap_or(48.0)),
            attack,
            decay,
            sustain: (e.d as f32 - attack - decay).max(0.0),
            release: p.get(C::Release),
            shape: match w {
                Wave::ZSawtooth => 2.0,
                Wave::ZTan => 3.0,
                Wave::ZNoise => 4.0,
                Wave::ZSquare => 5.0,
                _ => 0.0,
            },
            shape_curve: p.get(C::Curve),
            slide: p.get(C::Slide),
            delta_slide: p.get(C::DeltaSlide),
            pitch_jump: p.get(C::PitchJump),
            pitch_jump_time: p.get(C::PitchJumpTime),
            repeat_time: p.get(C::Lfo),
            noise: p.get(C::Znoise).max(p.get(C::Noise)),
            modulation: p.get(C::Zmod),
            bit_crush: p.get(C::Zcrush),
            delay: p.get(C::Zdelay),
            sustain_volume: p.get(C::Sustain),
            tremolo: p.get(C::Tremolo).min(1.0),
        }
    }

    /// Start event `index` at frame `onset` (already resolved into `p`).
    pub fn start(&mut self, sh: &Shared, index: usize, onset: u64) {
        let score = sh.score;
        let e = &score.events[index];
        let sr = sh.sr;
        let p = Self::resolve(score, e);
        self.active = true;
        self.fading = false;
        self.fade = 1.0;
        self.fade_step = 0.0;
        self.fade_start = u64::MAX;
        self.event = index as u32;
        self.track = e.track;
        self.bus = e.bus;
        self.onset = onset;
        self.cut = e.cut;
        self.seed = hash(score.seed, index as u32 + 1);
        self.control = 0;
        self.write = 0;
        let used = sh.layout.total().min(self.memory.len());
        self.memory[..used].fill(0.0);
        let gate_frames = ((e.d * sr as f64).round() as u64).max(1);
        let note = Self::note(&p, e);
        self.freq = midi_to_hz(note.unwrap_or(48.0));
        self.wave = Wave::Sine;
        self.source_stereo = false;
        self.stereo = false;

        // Amplitude, pan and sends.
        self.env = Adsr {
            attack: p.get(C::Attack),
            hold: p.get(C::Hold),
            decay: p.get(C::Decay),
            sustain: p.get(C::Sustain),
            release: p.get(C::Release),
            curved: false,
        };
        let level = match e.src {
            Source::Wave(w) => w.level(p.is_set(C::Partials)),
            _ => 1.0,
        };
        self.amp = level * p.get(C::Gain) * p.get(C::Velocity) * p.or(C::Amp, 0.4) / 0.4;
        self.postgain = p.get(C::Postgain);
        self.sends = [p.get(C::Dry), p.get(C::Delay), p.get(C::Room)];
        self.gate_end = onset + gate_frames;

        // Pitch modulation.
        self.penv = p.is_set(C::Penv).then(|| {
            (
                Adsr {
                    attack: p.get(C::Pattack),
                    hold: 0.0,
                    decay: p.get(C::Pdecay),
                    sustain: p.get(C::Psustain),
                    release: p.get(C::Prelease),
                    curved: p.get(C::Pcurve) >= 0.5,
                },
                p.get(C::Penv),
                p.get(C::Panchor),
            )
        });
        self.vib = if p.get(C::Vib) > 0.0 {
            [p.get(C::Vib), p.get(C::Vibmod)]
        } else {
            [0.0; 2]
        };
        self.vib_phase = 0.0;
        self.accelerate = p.get(C::Accelerate);
        self.pitch_modulated = self.penv.is_some() || self.vib[0] > 0.0 || self.accelerate != 0.0;
        self.fm = (p.get(C::Fmi) > 0.0).then(|| {
            let env = Adsr {
                attack: p.get(C::Fmattack),
                hold: 0.0,
                decay: p.get(C::Fmdecay),
                sustain: p.get(C::Fmsustain),
                release: p.get(C::Fmrelease),
                curved: p.get(C::Fmenv) >= 0.5,
            };
            (p.get(C::Fmi), p.get(C::Fmh), env, p.get(C::Fmwave) as u8)
        });
        // A quarter cycle ahead: the modulator swings the frequency as a cosine.
        self.fm_phase = 0.25;

        // Source.
        self.unison = 1;
        self.coefficients = None;
        self.noise_mix = p.get(C::Noise);
        self.pink = [0.0; 3];
        self.brown = 0.0;
        self.crackle = 0.0;
        self.density = p.get(C::Density);
        match e.src {
            Source::Wave(w) => {
                self.wave = w;
                self.kind = match w {
                    Wave::White | Wave::Pink | Wave::Brown => Kind::Noise,
                    Wave::Crackle => Kind::Crackle,
                    Wave::Bytebeat => Kind::Bytebeat,
                    w if w.is_drum() => Kind::Drum,
                    w if w.is_zzfx() => Kind::Zzfx,
                    _ if p.is_set(C::Zzfx) => Kind::Zzfx,
                    _ => Kind::Osc,
                };
                if self.kind == Kind::Osc {
                    self.coefficients = p.is_set(C::Partials).then(|| p.get(C::Partials) as u32);
                    if w == Wave::User && self.coefficients.is_none() {
                        self.wave = Wave::Sine;
                    }
                    // Oscillators start at phase 0, as Web Audio's do; only supersaw
                    // voices start at random phases (setup_unison).
                    self.setup_unison(&p, 0.0);
                }
                if self.kind == Kind::Zzfx {
                    let z = Self::zzfx_params(score, &p, e, w);
                    self.zzfx = Zzfx::new(&z, sr, &mut self.seed);
                    self.gate_end = u64::MAX;
                    self.env = Adsr {
                        release: p.get(C::Release),
                        ..Adsr::default()
                    };
                    self.noise_mix = 0.0;
                }
                if self.kind == Kind::Drum {
                    self.drum_decay = p.get(C::Decay).max(0.001);
                    self.drum_phase = 0.0;
                    self.drum_noise = 0.0;
                    self.gate_end = u64::MAX;
                    self.env = Adsr {
                        release: p.get(C::Release),
                        ..Adsr::default()
                    };
                }
                if self.kind == Kind::Bytebeat {
                    if p.is_set(C::ByteBeatExpression) {
                        self.program = p.get(C::ByteBeatExpression) as u32;
                    } else {
                        // Without an expression the counter itself plays: a saw.
                        self.kind = Kind::Osc;
                        self.wave = Wave::Sawtooth;
                        self.setup_unison(&p, 0.0);
                    }
                    let ratio = self.freq as f64 / midi_to_hz(60.0) as f64;
                    self.beat_step = BYTEBEAT_RATE * ratio / sr as f64;
                    self.beat = p.get(C::ByteBeatStartTime) as f64 * BYTEBEAT_RATE;
                    self.beat_last = -1.0;
                }
            }
            Source::Sample {
                asset,
                gated,
                looping,
                ..
            } => {
                self.kind = Kind::Sample;
                self.asset = asset;
                let sample = &score.assets[asset as usize];
                let frames = sample.data.len() as f64;
                self.source_stereo = sample.right.is_some();
                let (b, en) = (p.get(C::Begin) as f64, p.get(C::End) as f64);
                self.start = (b * frames).floor();
                self.end = (en * frames).floor().max(self.start);
                self.rate = Self::sample_rate_ratio(score, e, &p, sr);
                self.reverse = self.rate < 0.0;
                self.rate = self.rate.abs();
                self.pos = 0.0;
                let recorded = sample.sample_rate as f64;
                self.looping = looping
                    .map(|(a, b)| (a * recorded, b * recorded))
                    .or_else(|| {
                        // A sample loop given as controls, in fractions of the asset.
                        (p.get(C::Loop) >= 0.5 && p.get(C::LoopEnd) > p.get(C::LoopBegin)).then(
                            || {
                                (
                                    p.get(C::LoopBegin) as f64 * frames,
                                    p.get(C::LoopEnd) as f64 * frames,
                                )
                            },
                        )
                    })
                    .filter(|_| !self.reverse);
                if !(gated || self.looping.is_some()) {
                    self.gate_end = u64::MAX;
                }
            }
            Source::Wavetable { asset, frame } => {
                self.kind = Kind::Wavetable;
                self.asset = asset;
                let frames = score.assets[asset as usize].data.len() as u32;
                self.table_frame = frame;
                self.table_count = (frames / frame).max(1);
                self.setup_unison(&p, p.get(C::Wtphaserand));
                self.warp_mode = p.get(C::Warpmode) as u8;
                // [position, envelope depth, LFO depth, LFO offset] for the table position
                // and the warp amount.
                self.table = [
                    p.get(C::Wt),
                    p.get(C::Wtenv),
                    p.get(C::Wtdepth),
                    p.get(C::Wtdc),
                    p.get(C::Warp),
                    p.get(C::Warpenv),
                    p.get(C::Warpdepth),
                    p.get(C::Warpdc),
                    0.0,
                    0.0,
                    0.0,
                    0.0,
                ];
                self.table_env = [
                    adsr(&p, C::Wtattack, C::Wtdecay, C::Wtsustain, C::Wtrelease),
                    adsr(
                        &p,
                        C::Warpattack,
                        C::Warpdecay,
                        C::Warpsustain,
                        C::Warprelease,
                    ),
                ];
                self.table_lfo = [
                    Lfo::new(
                        p.get(C::Wtrate) * CONTROL as f32,
                        sr,
                        p.get(C::Wtshape) as u8,
                        p.get(C::Wtskew),
                        0.0,
                        self.seed,
                    ),
                    Lfo::new(
                        p.get(C::Warprate) * CONTROL as f32,
                        sr,
                        p.get(C::Warpshape) as u8,
                        p.get(C::Warpskew),
                        0.0,
                        self.seed ^ 7,
                    ),
                ];
                self.update_table(0.0, f32::INFINITY);
            }
        }
        if matches!(self.kind, Kind::Osc | Kind::Wavetable) {
            self.pw = p.get(C::Pw);
            self.pw_depth = p.get(C::Pwsweep);
            self.pw_lfo = Lfo::new(p.get(C::Pwrate), sr, 0, 0.5, 0.0, self.seed);
        }

        // Filters.
        let anchor = p.get(C::Fanchor);
        let filter = |mode: u8, cut: C, q: C, env: [C; 5], lfo: [C; 6], seed: u32| {
            p.is_set(cut).then(|| {
                Filter::new(
                    mode,
                    p.get(C::Ftype) as u8,
                    p.get(cut),
                    p.get(q),
                    env.map(|c| p.get(c)),
                    anchor,
                    lfo.map(|c| p.get(c)),
                    p.get(C::Drive),
                    sr,
                    seed,
                )
            })
        };
        // A low-pass or band-pass at 0 Hz lets nothing through (Web Audio's biquads output
        // silence there too).
        if [C::Lpf, C::Bpf]
            .into_iter()
            .any(|c| p.is_set(c) && p.get(c) <= 0.0)
        {
            self.amp = 0.0;
        }
        let seed = self.seed;
        self.filters = [
            filter(
                0,
                C::Lpf,
                C::Lpq,
                [
                    C::Lpenv,
                    C::Lpattack,
                    C::Lpdecay,
                    C::Lpsustain,
                    C::Lprelease,
                ],
                [
                    C::Lprate,
                    C::Lpdepth,
                    C::Lpdepthfrequency,
                    C::Lpshape,
                    C::Lpskew,
                    C::Lpdc,
                ],
                seed ^ 11,
            ),
            filter(
                1,
                C::Hpf,
                C::Hpq,
                [
                    C::Hpenv,
                    C::Hpattack,
                    C::Hpdecay,
                    C::Hpsustain,
                    C::Hprelease,
                ],
                [
                    C::Hprate,
                    C::Hpdepth,
                    C::Hpdepthfrequency,
                    C::Hpshape,
                    C::Hpskew,
                    C::Hpdc,
                ],
                seed ^ 13,
            ),
            filter(
                2,
                C::Bpf,
                C::Bpq,
                [
                    C::Bpenv,
                    C::Bpattack,
                    C::Bpdecay,
                    C::Bpsustain,
                    C::Bprelease,
                ],
                [
                    C::Bprate,
                    C::Bpdepth,
                    C::Bpdepthfrequency,
                    C::Bpshape,
                    C::Bpskew,
                    C::Bpdc,
                ],
                seed ^ 17,
            ),
        ]
        .map(|f| f.unwrap_or_default());
        let djf = p.get(C::Djf);
        self.djf = if (djf - 0.5).abs() < 1e-4 {
            None
        } else if djf < 0.5 {
            let hz = 30.0 * (20000.0f32 / 30.0).powf(djf / 0.5);
            Some((SvfCoef::new(hz, 0.707, sr), false))
        } else {
            let hz = 10.0 * 1000.0f32.powf((djf - 0.5) / 0.5);
            Some((SvfCoef::new(hz, 0.707, sr), true))
        };
        self.djf_state = [Svf::default(); 2];
        // Eighth-order Butterworth sections for the brick-wall filters.
        const BUTTERWORTH: [f32; 4] = [0.5098, 0.6013, 0.9000, 2.5629];
        let nyquist = sr * 0.5;
        let lbrick = p.get(C::Lbrick);
        let hbrick = p.get(C::Hbrick);
        self.bricks = [
            (lbrick > 0.0).then(|| {
                let hz = (nyquist * (1.0 - lbrick)).max(20.0);
                BUTTERWORTH.map(|q| Biquad::lowpass(hz, q, sr))
            }),
            (hbrick > 0.0).then(|| {
                let hz = (nyquist * hbrick).max(20.0);
                BUTTERWORTH.map(|q| Biquad::highpass(hz, q, sr))
            }),
        ];
        for (k, brick) in self.bricks.iter().enumerate() {
            if let Some(b) = brick {
                self.brick_state[k] = [*b, *b];
            }
        }
        let vowel = p.get(C::Vowel) as u8;
        self.vowel = (vowel > 0).then(|| [Vowel::new(vowel, sr); 2]);

        // Waveshaping.
        self.coarse = p.get(C::Coarse).max(1.0) as u32;
        self.coarse_state = [Coarse::default(); 2];
        self.crush = if p.is_set(C::Crush) {
            p.get(C::Crush).exp2()
        } else {
            0.0
        };
        self.shape = p.get(C::Shape);
        self.shapevol = p.get(C::Shapevol);
        self.distort = p.get(C::Distort);
        self.distortvol = p.get(C::Distortvol);
        self.curve = Curve::from_index(p.get(C::Distorttype) as usize);
        self.triode = p.get(C::Triode);
        self.krush = p.get(C::Krush);
        self.krush_coef = SvfCoef::new(p.get(C::Kcutoff), 0.707, sr);
        self.krush_state = [Svf::default(); 2];
        self.squiz = if sh.layout.squiz > 0 {
            p.get(C::Squiz)
        } else {
            1.0
        };
        self.squiz_state = [Squiz::default(); 2];
        self.waveloss = p.get(C::Waveloss);
        self.waveloss_random = p.get(C::Mode) >= 1.5;
        self.waveloss_state = [Waveloss::default(); 2];
        self.octer = [p.get(C::Octer), p.get(C::Octersub), p.get(C::Octersubsub)];
        self.octer_state = [Octer::default(); 2];

        // Modulation effects.
        self.ring = [
            p.get(C::Ring),
            p.get(C::Ringf),
            p.get(C::Ringdf) / e.d as f32,
        ];
        self.ring_phase = 0.0;
        self.fshift = p.get(C::Fshift) * p.get(C::Fshiftnote);
        self.fshift_phase = p.get(C::Fshiftphase) / crate::dsp::TAU;
        self.hilbert = [Hilbert::default(); 2];
        self.comb = if sh.layout.comb > 0 {
            p.get(C::Comb)
        } else {
            0.0
        };
        self.comb_delay = sr / (80.0 + 400.0 * self.comb);
        self.chorus = if sh.layout.chorus > 0 {
            p.get(C::Chorus)
        } else {
            0.0
        };
        self.chorus_phase = [0.0, 0.33, 0.67];
        self.leslie = if sh.layout.leslie > 0 {
            [
                p.get(C::Leslie),
                p.get(C::Lrate) / sr,
                p.get(C::Lsize) / 343.0 * sr,
            ]
        } else {
            [0.0; 3]
        };
        self.leslie_phase = 0.0;
        let stretch = p.get(C::Stretch);
        self.stretch = if sh.layout.stretch == 0 || stretch == 0.0 {
            0.0
        } else if stretch >= 0.0 {
            stretch + 1.0
        } else {
            (stretch / 4.0 + 1.0).max(0.0)
        };
        self.stretch_phase = 0.0;
        self.transient = [p.get(C::Transient), p.get(C::TransientSustain)];
        self.transient_coefs = (OnePole::coef(200.0, sr), OnePole::coef(8.0, sr));
        self.transient_state = [Transient::default(); 2];
        self.tremolo = (p.get(C::Tremolo) > 0.0 && self.kind != Kind::Zzfx).then(|| {
            (
                Lfo::new(
                    p.get(C::Tremolo),
                    sr,
                    p.get(C::Tremoloshape) as u8,
                    p.get(C::Tremoloskew),
                    p.get(C::Tremolophase) + 0.25,
                    self.seed,
                ),
                p.get(C::Tremolodepth),
            )
        });
        self.compressor = p.is_set(C::Compressor).then(|| {
            CompressorSettings::new(
                p.get(C::Compressor),
                p.get(C::CompressorRatio),
                p.get(C::CompressorKnee),
                p.get(C::CompressorAttack),
                p.get(C::CompressorRelease),
                sr,
            )
        });
        self.compressor_state = Compressor::default();
        self.phaser = (p.get(C::Phaserrate) > 0.0).then(|| {
            (
                Lfo::new(p.get(C::Phaserrate) * CONTROL as f32, sr, 0, 0.5, 0.0, 1),
                p.get(C::Phaserdepth),
                p.get(C::Phasercenter),
                p.get(C::Phasersweep),
            )
        });
        self.phaser_state = [Phaser::default(); 2];
        self.phaser_coef = Phaser::coefficient(p.get(C::Phasercenter), sr);

        self.stereo = self.source_stereo || self.chorus > 0.0 || self.leslie[0] > 0.0;

        let pan = p.get(C::Pan);
        let angle = pan * std::f32::consts::FRAC_PI_2;
        self.pan = if self.source_stereo {
            let s = std::f32::consts::SQRT_2;
            [(s * angle.cos()).min(1.0), (s * angle.sin()).min(1.0)]
        } else {
            [angle.cos(), angle.sin()]
        };
        self.p = p;
    }

    /// Detuned stacked oscillators: positions across −1..1, `detune` semitones at the edges,
    /// spread across the stereo field. Phases start at 0, or at random up to `random`.
    fn setup_unison(&mut self, p: &Params, random: f32) {
        let count = (p.get(C::Unison) as usize).clamp(1, 16);
        self.unison = count;
        let spread = p.get(C::Spread);
        let detune = p.get(C::Detune);
        for i in 0..count {
            let position = if count == 1 {
                0.0
            } else {
                2.0 * i as f32 / (count - 1) as f32 - 1.0
            };
            self.ratios[i] = (position * detune / 12.0).exp2();
            let pan = if count == 1 { 0.0 } else { position * spread };
            let angle = (pan + 1.0) * std::f32::consts::FRAC_PI_4;
            self.unison_pans[i] = [angle.cos(), angle.sin()];
            self.phases[i] = if count > 1 && self.wave == Wave::Supersaw {
                unipolar(&mut self.seed)
            } else {
                unipolar(&mut self.seed) * random
            };
        }
        self.unison_gain = 1.0 / (count as f32).sqrt();
        self.source_stereo |= count > 1 && spread > 0.0;
    }

    /// The voice as it sounds `age` frames after its onset: envelopes, sample positions and
    /// modulators are where straight playback would have them; it fades in over 5 ms.
    pub fn pick_up(&mut self, sh: &Shared, age: u64) {
        let sr = sh.sr;
        let t = age as f64 / sr as f64;
        match self.kind {
            Kind::Sample => {
                let a = self.accelerate as f64;
                self.pos = if a == 0.0 {
                    self.rate * age as f64
                } else {
                    self.rate * sr as f64 * ((a * t).exp2() - 1.0) / (a * std::f64::consts::LN_2)
                };
                if let Some((ls, le)) = self.looping {
                    let at = self.start + self.pos;
                    if at >= le {
                        self.pos = ls + (at - ls) % (le - ls) - self.start;
                    }
                }
            }
            Kind::Zzfx => {
                // Replay the first second exactly (slides, jumps, echoes); later than that only
                // the envelope position matters.
                let mut memory = std::mem::take(&mut self.memory);
                let zdelay = sh.layout.zdelay.min(memory.len());
                let exact = age.min(sr as u64).min(self.zzfx.length() as u64 + 1);
                for _ in 0..exact {
                    self.zzfx.tick(&mut memory[..zdelay], &mut self.seed);
                }
                self.zzfx.skip(age - exact);
                self.memory = memory;
            }
            Kind::Bytebeat => self.beat += self.beat_step * age as f64,
            Kind::Drum => {}
            _ => {}
        }
        self.vib_phase = fract((self.vib[0] as f64 * t).fract() as f32);
        if let Some((lfo, _)) = &mut self.tremolo {
            lfo.skip(age);
        }
        self.pw_lfo.skip(age);
        self.fade = 0.0;
        self.fade_step = 1.0 / (PICKUP_FADE * sr);
    }

    /// Close the gate at `frame` (a cut group choke): the release runs from there.
    pub fn choke(&mut self, frame: u64) {
        self.gate_end = self.gate_end.min(frame.max(self.onset));
    }
    /// Fade out over 5 ms from `frame`.
    pub fn fade_out(&mut self, frame: u64, sr: f32) {
        self.fading = true;
        self.fade_start = self.fade_start.min(frame);
        self.fade_step = -1.0 / (PICKUP_FADE * sr);
    }

    fn update_table(&mut self, t: f32, gate: f32) {
        let mut values = [0.0; 2];
        for (k, value) in values.iter_mut().enumerate() {
            let [base, env, depth, dc] = [
                self.table[4 * k],
                self.table[4 * k + 1],
                self.table[4 * k + 2],
                self.table[4 * k + 3],
            ];
            let mut v = base;
            if env != 0.0 {
                v += env * self.table_env[k].level(t, gate);
            }
            if depth != 0.0 {
                v += depth * ((self.table_lfo[k].tick() + 1.0) * 0.5 - dc);
            }
            *value = v.clamp(0.0, 1.0);
        }
        self.table_pos = values[0];
        self.warp_amount = values[1];
    }

    /// Render the frames of block `[frame0, frame0 + n)` this voice covers into
    /// `scratch.out`, returning that range of indexes.
    pub fn render(
        &mut self,
        sh: &Shared,
        frame0: u64,
        n: usize,
        scratch: &mut Scratch,
    ) -> (usize, usize) {
        let a = self.onset.saturating_sub(frame0) as usize;
        if a >= n {
            return (n, n);
        }
        let mut b = n;
        if self.fading {
            // A fade that has finished ends the voice; one that starts later begins there.
            if self.fade <= 0.0 && self.fade_start <= frame0 {
                self.active = false;
                return (a, a);
            }
        }
        let sr = sh.sr;
        let inv_sr = 1.0 / sr as f64;
        let gate = if self.gate_end == u64::MAX {
            f32::INFINITY
        } else {
            ((self.gate_end - self.onset) as f64 * inv_sr) as f32
        };
        let age0 = frame0 + a as u64 - self.onset;
        // Pitch: Hz per frame, into `scratch.freq`.
        if self.pitch_modulated {
            for i in a..n {
                let t = ((age0 + (i - a) as u64) as f64 * inv_sr) as f32;
                let mut semis = 0.0;
                if let Some((env, depth, anchor)) = &self.penv {
                    semis += depth * (env.level(t, gate) - anchor);
                }
                if self.vib[0] > 0.0 {
                    semis += self.vib[1] * sin_turns(self.vib_phase);
                    self.vib_phase = wrap(self.vib_phase + self.vib[0] / sr);
                }
                scratch.freq[i] = self.freq * (semis / 12.0 + self.accelerate * t).exp2();
            }
        } else {
            scratch.freq[a..n].fill(self.freq);
        }
        if let Some((index, ratio, env, wave)) = self.fm {
            // Frequency modulation: the carrier frequency swings by index × modulator.
            for i in a..n {
                let t = ((age0 + (i - a) as u64) as f64 * inv_sr) as f32;
                let f = scratch.freq[i];
                let m = match wave {
                    4 => bipolar(&mut self.seed),
                    5 => self.pink_noise(),
                    6 => self.brown_noise(),
                    w => {
                        let step = f * ratio / sr;
                        let basic = match w {
                            1 => Basic::Triangle,
                            2 => Basic::Sawtooth,
                            3 => Basic::Square,
                            _ => Basic::Sine,
                        };
                        let v = osc::basic(basic, self.fm_phase, step);
                        self.fm_phase = wrap(self.fm_phase + step);
                        v
                    }
                };
                scratch.freq[i] = f + index * env.level(t, gate) * f * ratio * m;
            }
        }
        let channels = if self.stereo { 2 } else { 1 };
        // Source.
        let produced = self.source(sh, a, n, age0, gate, scratch);
        if produced < n {
            b = produced;
        }
        if a >= b {
            self.active = false;
            return (a, a);
        }
        if !self.source_stereo && self.stereo {
            let [left, right] = &mut scratch.out;
            right[a..b].copy_from_slice(&left[a..b]);
        }
        if self.stretch > 0.0 {
            for ch in 0..channels {
                self.run_stretch(sh, ch, &mut scratch.out[ch][a..b]);
            }
        }
        // Gain and amplitude envelope; the envelope also decides when the voice ends.
        let release_end = gate + self.env.release;
        let t_first = (age0 as f64 * inv_sr) as f32;
        let t_last = ((age0 + (b - a) as u64) as f64 * inv_sr) as f32;
        let e = &self.env;
        if t_first >= e.attack + e.hold + e.decay && t_last < gate {
            // The whole block sits in the sustain.
            scratch.level[a..b].fill(self.amp * e.sustain);
        } else {
            for i in a..b {
                let t = ((age0 + (i - a) as u64) as f64 * inv_sr) as f32;
                if t >= release_end {
                    b = i;
                    break;
                }
                scratch.level[i] = self.amp * self.env.level(t, gate);
            }
        }
        if a >= b {
            self.active = false;
            return (a, a);
        }
        for ch in 0..channels {
            for i in a..b {
                scratch.out[ch][i] *= scratch.level[i];
            }
        }
        // Filters, with modulated coefficients updated every CONTROL frames.
        for k in 0..3 {
            let filter = &mut self.filters[k];
            if !filter.on {
                continue;
            }
            if !filter.modulated {
                for ch in 0..channels {
                    filter.run(ch, &mut scratch.out[ch][a..b]);
                }
                continue;
            }
            let mut control = self.control;
            let mut i = a;
            while i < b {
                if control == 0 {
                    let t = ((age0 + (i - a) as u64) as f64 * inv_sr) as f32;
                    filter.update(t, gate, sr);
                }
                let run = ((CONTROL - control) as usize).min(b - i);
                for ch in 0..channels {
                    filter.run(ch, &mut scratch.out[ch][i..i + run]);
                }
                control = (control + run as u32) % CONTROL;
                i += run;
            }
        }
        if let Some((coef, high)) = self.djf {
            for ch in 0..channels {
                let state = &mut self.djf_state[ch];
                for x in &mut scratch.out[ch][a..b] {
                    *x = if high {
                        state.high(&coef, *x)
                    } else {
                        state.low(&coef, *x)
                    };
                }
            }
        }
        for k in 0..2 {
            if self.bricks[k].is_some() {
                for ch in 0..channels {
                    for x in &mut scratch.out[ch][a..b] {
                        for section in &mut self.brick_state[k][ch] {
                            *x = section.tick(*x);
                        }
                    }
                }
            }
        }
        if let Some(vowel) = &mut self.vowel {
            for (filter, out) in vowel.iter_mut().zip(&mut scratch.out).take(channels) {
                for x in &mut out[a..b] {
                    *x = filter.tick(*x);
                }
            }
        }
        // Waveshaping.
        if self.coarse > 1 {
            for ch in 0..channels {
                for x in &mut scratch.out[ch][a..b] {
                    *x = self.coarse_state[ch].tick(self.coarse, *x);
                }
            }
        }
        if self.crush > 0.0 {
            for ch in 0..channels {
                for x in &mut scratch.out[ch][a..b] {
                    *x = fx::crush(self.crush, *x);
                }
            }
        }
        if self.shape > 0.0 {
            for ch in 0..channels {
                for x in &mut scratch.out[ch][a..b] {
                    *x = fx::shape(self.shape, *x) * self.shapevol;
                }
            }
        }
        if self.distort > 0.0 {
            for ch in 0..channels {
                for x in &mut scratch.out[ch][a..b] {
                    *x = fx::distort(self.curve, self.distort, *x) * self.distortvol;
                }
            }
        }
        // SuperDirt-style effects.
        self.superdirt(sh, channels, a, b, age0, scratch);
        // Tremolo and compressor.
        if let Some((lfo, depth)) = &mut self.tremolo {
            for i in a..b {
                let u = (lfo.tick() + 1.0) * 0.5;
                scratch.level[i] = 1.0 - *depth * (1.0 - u);
            }
            for ch in 0..channels {
                for i in a..b {
                    scratch.out[ch][i] *= scratch.level[i];
                }
            }
        }
        if let Some(settings) = &self.compressor {
            for i in a..b {
                let peak = scratch.out[0][i]
                    .abs()
                    .max(scratch.out[channels - 1][i].abs());
                let g = self.compressor_state.gain(settings, peak);
                for ch in 0..channels {
                    scratch.out[ch][i] *= g;
                }
            }
        }
        // Phaser (before the pan for mono voices: both are linear, so the order is the same).
        if let Some((lfo, depth, center, sweep)) = &mut self.phaser {
            let mut control = self.control;
            for i in a..b {
                if control == 0 {
                    let hz = (*center + *sweep * 0.5 * lfo.tick()).max(20.0);
                    self.phaser_coef = Phaser::coefficient(hz, sr);
                }
                control = (control + 1) % CONTROL;
                for ch in 0..channels {
                    scratch.out[ch][i] =
                        self.phaser_state[ch].tick(self.phaser_coef, *depth, scratch.out[ch][i]);
                }
            }
        }
        // Pan, postgain and the pick-up / steal fades.
        let [gl, gr] = [self.pan[0] * self.postgain, self.pan[1] * self.postgain];
        for i in a..b {
            let (l, r) = if channels == 2 {
                (scratch.out[0][i], scratch.out[1][i])
            } else {
                (scratch.out[0][i], scratch.out[0][i])
            };
            scratch.out[0][i] = l * gl;
            scratch.out[1][i] = r * gr;
        }
        if self.fade_step != 0.0 {
            let mut ended = None;
            for i in a..b {
                let frame = frame0 + i as u64;
                if self.fade_step < 0.0 && frame < self.fade_start {
                    continue;
                }
                scratch.out[0][i] *= self.fade;
                scratch.out[1][i] *= self.fade;
                self.fade = (self.fade + self.fade_step).clamp(0.0, 1.0);
                if self.fade <= 0.0 {
                    ended = Some(i + 1);
                    break;
                }
                if self.fade >= 1.0 && self.fade_step > 0.0 {
                    self.fade_step = 0.0;
                    break;
                }
            }
            if let Some(end) = ended {
                b = end;
                self.active = false;
            }
        }
        self.control = ((self.control as usize + (b - a)) % CONTROL as usize) as u32;
        // Delay-memory effects write one value per frame.
        self.write = self.write.wrapping_add(b - a);
        if b < n {
            self.active = false;
        }
        (a, b)
    }

    #[inline]
    fn pink_noise(&mut self) -> f32 {
        let white = bipolar(&mut self.seed);
        self.pink[0] = 0.99765 * self.pink[0] + white * 0.099_046;
        self.pink[1] = 0.963 * self.pink[1] + white * 0.296_516_4;
        self.pink[2] = 0.57 * self.pink[2] + white * 1.052_691_3;
        (self.pink[0] + self.pink[1] + self.pink[2] + white * 0.1848) * 0.25
    }
    #[inline]
    fn brown_noise(&mut self) -> f32 {
        let white = bipolar(&mut self.seed);
        self.brown = (self.brown + 0.02 * white) / 1.02;
        self.brown * 3.5
    }

    /// Fill `scratch.out[..][a..n]` with the raw source. Returns the index where the source
    /// ended (`n` if it continues).
    fn source(
        &mut self,
        sh: &Shared,
        a: usize,
        n: usize,
        age0: u64,
        gate: f32,
        scratch: &mut Scratch,
    ) -> usize {
        let sr = sh.sr;
        let inv_sr = 1.0 / sr;
        match self.kind {
            Kind::Osc
                if self.unison == 1
                    && self.coefficients.is_none()
                    && !self.source_stereo
                    && self.pw_depth == 0.0
                    && self.noise_mix == 0.0 =>
            {
                // One plain oscillator: a tight loop per waveform.
                let mut phase = self.phases[0];
                let scale = self.ratios[0] * inv_sr;
                let (freq, out) = (&scratch.freq[a..n], &mut scratch.out[0][a..n]);
                macro_rules! run {
                    ($wave:expr) => {
                        for (y, f) in out.iter_mut().zip(freq) {
                            let step = f * scale;
                            *y = $wave(phase, step);
                            phase = wrap(phase + step);
                        }
                    };
                }
                let width = osc::duty(self.pw);
                match self.wave {
                    Wave::Sine => run!(|p, _| osc::sine(p)),
                    Wave::Triangle => run!(|p, _| osc::triangle(p)),
                    Wave::Square => run!(|p, s| osc::pulse(p, s, 0.5)),
                    Wave::Pulse => run!(|p, s| osc::pulse_peak(p, s, width)),
                    Wave::Zzfx => run!(|p: f32, _| 1.0 - 4.0 * (p.round() - p).abs()),
                    _ => run!(osc::saw),
                }
                self.phases[0] = phase;
                n
            }
            Kind::Osc => {
                let coefficients = self.coefficients.map(|i| &sh.score.arrays[i as usize][..]);
                let stereo = self.source_stereo;
                let count = self.unison;
                let gain = self.unison_gain;
                // Stacked oscillators; the waveform is chosen once per block.
                macro_rules! run {
                    ($wave:expr) => {
                        for i in a..n {
                            let f = scratch.freq[i] * inv_sr;
                            let width = osc::duty(if self.pw_depth > 0.0 {
                                self.pw + self.pw_depth * 0.5 * self.pw_lfo.tick()
                            } else {
                                self.pw
                            });
                            let mut sum = [0.0f32; 2];
                            for u in 0..count {
                                let step = f * self.ratios[u];
                                let phase = self.phases[u];
                                let v = $wave(phase, step, width);
                                self.phases[u] = wrap(phase + step);
                                sum[0] += v * self.unison_pans[u][0];
                                sum[1] += v * self.unison_pans[u][1];
                            }
                            if stereo {
                                scratch.out[0][i] = sum[0] * gain;
                                scratch.out[1][i] = sum[1] * gain;
                            } else {
                                // Unpanned stacks sum to the center at equal power.
                                scratch.out[0][i] =
                                    (sum[0] + sum[1]) * std::f32::consts::FRAC_1_SQRT_2 * gain;
                            }
                        }
                    };
                }
                if let Some(c) = coefficients {
                    run!(|p, s, _| osc::harmonics(p, s, c, 0.45));
                } else {
                    match self.wave {
                        Wave::Sine => run!(|p, _, _| osc::sine(p)),
                        Wave::Triangle => run!(|p, _, _| osc::triangle(p)),
                        Wave::Square => run!(|p, s, _| osc::pulse(p, s, 0.5)),
                        Wave::Pulse => run!(osc::pulse_peak),
                        Wave::Zzfx => run!(|p: f32, _, _| 1.0 - 4.0 * (p.round() - p).abs()),
                        _ => run!(|p, s, _| osc::saw(p, s)),
                    }
                }
                if self.noise_mix > 0.0 {
                    let m = self.noise_mix;
                    for i in a..n {
                        let noise = self.pink_noise();
                        for ch in 0..if stereo { 2 } else { 1 } {
                            scratch.out[ch][i] = scratch.out[ch][i] * (1.0 - m) + noise * m;
                        }
                    }
                }
                n
            }
            Kind::Noise => {
                for i in a..n {
                    scratch.out[0][i] = match self.wave {
                        Wave::Pink => self.pink_noise(),
                        Wave::Brown => self.brown_noise(),
                        _ => bipolar(&mut self.seed),
                    };
                }
                n
            }
            Kind::Crackle => {
                let chance = self.density * 0.01;
                for i in a..n {
                    if unipolar(&mut self.seed) < chance {
                        self.crackle = bipolar(&mut self.seed);
                    } else {
                        self.crackle *= 0.6;
                    }
                    scratch.out[0][i] = self.crackle;
                }
                n
            }
            Kind::Zzfx => {
                let zdelay = sh.layout.zdelay.min(self.memory.len());
                for i in a..n {
                    if self.zzfx.done() {
                        return i;
                    }
                    scratch.out[0][i] = self.zzfx.tick(&mut self.memory[..zdelay], &mut self.seed);
                }
                n
            }
            Kind::Bytebeat => {
                let program = &sh.score.programs[self.program as usize];
                let base = self.freq;
                for i in a..n {
                    let t = self.beat.floor();
                    if t != self.beat_last {
                        self.beat_last = t;
                        self.beat_value = program.sample(t);
                    }
                    scratch.out[0][i] = self.beat_value;
                    self.beat += self.beat_step * (scratch.freq[i] / base) as f64;
                }
                n
            }
            Kind::Drum => {
                for i in a..n {
                    let t = (age0 + (i - a) as u64) as f32 * inv_sr;
                    let d = self.drum_decay;
                    let v = match self.wave {
                        Wave::Kick => {
                            if t > 0.7 {
                                return i;
                            }
                            let f = 46.0 + 125.0 * (-t * 38.0).exp();
                            let s = osc::sine(self.drum_phase);
                            self.drum_phase = wrap(self.drum_phase + f * inv_sr);
                            s * (-t * 9.0).exp() * 0.95
                                + bipolar(&mut self.seed) * (-t * 280.0).exp() * 0.12
                        }
                        _ => {
                            if t > d * 7.0 {
                                return i;
                            }
                            let noise = bipolar(&mut self.seed);
                            let hp = noise - self.drum_noise * 0.85;
                            self.drum_noise = noise;
                            match self.wave {
                                Wave::Snare => {
                                    let s = osc::sine(self.drum_phase);
                                    self.drum_phase = wrap(self.drum_phase + 185.0 * inv_sr);
                                    hp * (-t / d * 3.0).exp() * 0.42 + s * (-t * 35.0).exp() * 0.22
                                }
                                Wave::Clap => {
                                    let pulses: f32 = [0.0, 0.012, 0.025]
                                        .iter()
                                        .map(|s| {
                                            if t >= *s {
                                                (-(t - s) * 190.0).exp()
                                            } else {
                                                0.0
                                            }
                                        })
                                        .sum();
                                    hp * (pulses * 0.14 + (-t * 25.0).exp() * 0.25)
                                }
                                _ => hp * (-t / d * 4.0).exp() * 0.27,
                            }
                        }
                    };
                    scratch.out[0][i] = v;
                }
                n
            }
            Kind::Sample => {
                let sample = &sh.score.assets[self.asset as usize];
                let data = &sample.data[..];
                let right = sample.right.as_deref();
                let last = data.len() - 1;
                let length = self.end - self.start;
                let fade_frames = (self.env.release * sr).max(1.0) as f64;
                for i in a..n {
                    // Loop points address the recording; reversed playback does not loop.
                    if let Some((ls, le)) = self.looping {
                        // A loop that ends with the region wraps at its last frame.
                        let le = le.min(self.start + length - 1.0);
                        let at = self.start + self.pos;
                        if at >= le && le > ls {
                            self.pos = ls + (at - ls) % (le - ls) - self.start;
                        }
                    }
                    if length < 2.0 || self.pos >= length - 1.0 {
                        return i;
                    }
                    let at = if self.reverse {
                        self.end - 1.0 - self.pos
                    } else {
                        self.start + self.pos
                    };
                    let j = (at.floor() as usize).min(last);
                    let frac = (at - j as f64) as f32;
                    // Four neighbors for Hermite interpolation; linear interpolation would
                    // dull samples that play at another rate than the output's.
                    let taps = [j.saturating_sub(1), j, (j + 1).min(last), (j + 2).min(last)];
                    let rate = self.rate * (scratch.freq[i] / self.freq) as f64;
                    self.pos += rate;
                    // A natural end fades out within the release time (10 ms by default).
                    let edge = if self.looping.is_none() {
                        ((length - 1.0 - self.pos) / (rate.max(1e-9) * fade_frames)).min(1.0) as f32
                    } else {
                        1.0
                    };
                    scratch.out[0][i] = hermite(data, taps, frac) * edge;
                    if let Some(r) = right {
                        scratch.out[1][i] = hermite(r, taps, frac) * edge;
                    }
                }
                n
            }
            Kind::Wavetable => {
                let data = &sh.score.assets[self.asset as usize].data;
                let len = self.table_frame as usize;
                let count = self.table_count as usize;
                let mut control = self.control;
                for i in a..n {
                    if control == 0 {
                        let t = (age0 + (i - a) as u64) as f32 * inv_sr;
                        self.update_table(t, gate);
                    }
                    control = (control + 1) % CONTROL;
                    let position = self.table_pos * (count - 1) as f32;
                    let t0 = (position.floor() as usize).min(count - 1);
                    let t1 = (t0 + 1).min(count - 1);
                    let mix = position - t0 as f32;
                    let f = scratch.freq[i];
                    let mut sum = [0.0f32; 2];
                    for u in 0..self.unison {
                        let step = f * self.ratios[u] * inv_sr;
                        let phase = warp(self.warp_mode, self.warp_amount, self.phases[u]);
                        let x = phase * len as f32;
                        let j = (x.floor() as usize).min(len - 1);
                        let frac = x - j as f32;
                        let k = (j + 1) % len;
                        let read = |table: usize| {
                            let base = table * len;
                            data[base + j] + (data[base + k] - data[base + j]) * frac
                        };
                        let v = read(t0) * (1.0 - mix) + read(t1) * mix;
                        let next = self.phases[u] + step;
                        self.phases[u] = wrap(next);
                        if self.source_stereo {
                            sum[0] += v * self.unison_pans[u][0];
                            sum[1] += v * self.unison_pans[u][1];
                        } else {
                            sum[0] += v;
                        }
                    }
                    scratch.out[0][i] = sum[0] * self.unison_gain;
                    if self.source_stereo {
                        scratch.out[1][i] = sum[1] * self.unison_gain;
                    }
                }
                n
            }
        }
    }

    /// Pitch shift without changing speed: two read heads move through a delay line at the
    /// pitch ratio and crossfade so that each jump back happens while it is silent.
    fn run_stretch(&mut self, sh: &Shared, ch: usize, buf: &mut [f32]) {
        let (offset, len) = sh.layout.section(STRETCH, ch);
        let window = (len - 4) as f32;
        let ratio = self.stretch;
        let mut write = self.write % len;
        let mut phase = self.stretch_phase;
        let memory = &mut self.memory[offset..offset + len];
        for x in buf.iter_mut() {
            memory[write] = *x;
            let d1 = phase * window + 1.0;
            let d2 = fract(phase + 0.5) * window + 1.0;
            let w1 = sin_turns(phase * 0.5);
            let w2 = sin_turns(fract(phase + 0.5) * 0.5);
            *x = fx::tap(memory, write, d1) * w1 * w1 + fx::tap(memory, write, d2) * w2 * w2;
            phase = wrap(phase + (1.0 - ratio) / window);
            write = (write + 1) % len;
        }
        if ch == if self.stereo { 1 } else { 0 } {
            self.stretch_phase = phase;
        }
    }

    /// The effects with no fixed place in the chain: SuperDirt's distortions, octaver, ring
    /// modulation, frequency shift, comb, chorus, rotary speaker and transient shaper.
    fn superdirt(
        &mut self,
        sh: &Shared,
        channels: usize,
        a: usize,
        b: usize,
        age0: u64,
        scratch: &mut Scratch,
    ) {
        let sr = sh.sr;
        if self.triode > 0.0 {
            for ch in 0..channels {
                for x in &mut scratch.out[ch][a..b] {
                    *x = fx::triode(self.triode, *x);
                }
            }
        }
        if self.krush > 0.0 {
            let k = self.krush;
            for ch in 0..channels {
                for x in &mut scratch.out[ch][a..b] {
                    let crushed = fx::distort(Curve::SCurve, 1.0 + 4.0 * k, *x);
                    let wet = self.krush_state[ch].low(&self.krush_coef, crushed);
                    *x = *x * (1.0 - k) + wet * k;
                }
            }
        }
        if self.squiz > 1.0 {
            for ch in 0..channels {
                let (offset, len) = sh.layout.section(SQUIZ, ch);
                let memory = &mut self.memory[offset..offset + len];
                for x in &mut scratch.out[ch][a..b] {
                    *x = self.squiz_state[ch].tick(memory, self.squiz, *x);
                }
            }
        }
        if self.waveloss > 0.0 {
            for ch in 0..channels {
                for x in &mut scratch.out[ch][a..b] {
                    *x = self.waveloss_state[ch].tick(
                        self.waveloss,
                        self.waveloss_random,
                        &mut self.seed,
                        *x,
                    );
                }
            }
        }
        if self.octer.iter().any(|v| *v > 0.0) {
            let [up, sub, subsub] = self.octer;
            for ch in 0..channels {
                for x in &mut scratch.out[ch][a..b] {
                    *x = self.octer_state[ch].tick(up, sub, subsub, *x);
                }
            }
        }
        if self.ring[0] > 0.0 {
            let [amount, hz, slope] = self.ring;
            for i in a..b {
                let t = (age0 + (i - a) as u64) as f32 / sr;
                let m = sin_turns(self.ring_phase);
                self.ring_phase = wrap(self.ring_phase + (hz + slope * t).max(0.0) / sr);
                scratch.level[i] = 1.0 - amount + amount * m;
            }
            for ch in 0..channels {
                for i in a..b {
                    scratch.out[ch][i] *= scratch.level[i];
                }
            }
        }
        if self.fshift != 0.0 {
            let step = self.fshift / sr;
            let start = self.fshift_phase;
            for ch in 0..channels {
                let mut phase = start;
                for x in &mut scratch.out[ch][a..b] {
                    let (re, im) = self.hilbert[ch].tick(*x);
                    *x = re * sin_turns(phase + 0.25) + im * sin_turns(phase);
                    phase = wrap(phase + step);
                }
                if ch == channels - 1 {
                    self.fshift_phase = phase;
                }
            }
        }
        let write0 = self.write;
        if self.comb > 0.0 {
            for ch in 0..channels {
                let (offset, len) = sh.layout.section(COMB, ch);
                let memory = &mut self.memory[offset..offset + len];
                let mut write = write0 % len;
                for x in &mut scratch.out[ch][a..b] {
                    memory[write] = *x;
                    let delayed = fx::tap(memory, write, self.comb_delay);
                    *x = (*x - self.comb * delayed) / (1.0 + self.comb * 0.5);
                    write = (write + 1) % len;
                }
            }
        }
        if self.chorus > 0.0 {
            let rates = [0.41 / sr, 0.53 / sr, 0.67 / sr];
            let start = self.chorus_phase;
            for ch in 0..channels {
                let (offset, len) = sh.layout.section(CHORUS, ch);
                let memory = &mut self.memory[offset..offset + len];
                let mut write = write0 % len;
                let mut phases = start;
                for x in &mut scratch.out[ch][a..b] {
                    memory[write] = *x;
                    let mut wet = 0.0;
                    for k in 0..3 {
                        // 7–21 ms, the channels a quarter cycle apart.
                        let lfo = sin_turns(phases[k] + 0.25 * ch as f32);
                        wet += fx::tap(memory, write, (0.014 + 0.007 * lfo) * sr);
                        phases[k] = wrap(phases[k] + rates[k]);
                    }
                    *x += self.chorus * (wet / 3.0 - *x) * 0.5;
                    write = (write + 1) % len;
                }
                if ch == channels - 1 {
                    self.chorus_phase = phases;
                }
            }
        }
        if self.leslie[0] > 0.0 {
            let [mix, step, depth] = self.leslie;
            let start = self.leslie_phase;
            for ch in 0..channels {
                let (offset, len) = sh.layout.section(LESLIE, ch);
                let memory = &mut self.memory[offset..offset + len];
                let mut write = write0 % len;
                let mut phase = start;
                for x in &mut scratch.out[ch][a..b] {
                    memory[write] = *x;
                    let rotor = sin_turns(phase + 0.25 * ch as f32);
                    let delay = 1.0 + depth.min((len - 4) as f32) * (1.0 + rotor) * 0.5;
                    let wet = fx::tap(memory, write, delay) * (1.0 - 0.3 * rotor);
                    *x = *x * (1.0 - mix) + wet * mix;
                    phase = wrap(phase + step);
                    write = (write + 1) % len;
                }
                if ch == channels - 1 {
                    self.leslie_phase = phase;
                }
            }
        }
        if self.transient != [0.0; 2] {
            let [attack, sustain] = self.transient;
            for ch in 0..channels {
                for x in &mut scratch.out[ch][a..b] {
                    *x = self.transient_state[ch].tick(attack, sustain, self.transient_coefs, *x);
                }
            }
        }
    }
}

/// Wavetable phase warps (`warpmode`), each bending the read phase by `amount` 0–1.
fn warp(mode: u8, amount: f32, p: f32) -> f32 {
    if amount <= 0.0 || mode == 0 {
        return p;
    }
    let w = amount;
    let bend = 1.0 + 3.0 * w;
    let q = match mode {
        1 => {
            let k = 0.5 - 0.49 * w;
            if p < k {
                0.5 * p / k
            } else {
                0.5 + 0.5 * (p - k) / (1.0 - k)
            }
        }
        2 => p.powf(bend),
        3 => 1.0 - (1.0 - p).powf(bend),
        4 => {
            if p < 0.5 {
                0.5 * (2.0 * p).powf(bend)
            } else {
                1.0 - 0.5 * (2.0 - 2.0 * p).powf(bend)
            }
        }
        5 => fract(p * (1.0 + 7.0 * w)),
        6 => {
            let steps = (6.0 - 5.0 * w).exp2();
            (p * steps).floor() / steps
        }
        7 => {
            let r = (p * (1.0 + 3.0 * w)) % 2.0;
            if r > 1.0 {
                2.0 - r
            } else {
                r
            }
        }
        8 => (p / (1.0 - 0.9 * w)).min(1.0),
        9 => fract(p + 0.15 * w * sin_turns(2.0 * p)),
        10 => fract(p * (1.0 + 4.0 * w * p)),
        11 => {
            let r = 3.6 + 0.4 * w;
            fract(p + w * 0.3 * r * p * (1.0 - p))
        }
        12 => {
            const PRIMES: [f32; 11] =
                [31.0, 29.0, 23.0, 19.0, 17.0, 13.0, 11.0, 7.0, 5.0, 3.0, 2.0];
            let n = PRIMES[((w * 10.0) as usize).min(10)];
            (p * n).floor() / n
        }
        13 => {
            let bits = (p * 256.0) as u32 ^ (w * 255.0) as u32;
            (bits & 255) as f32 / 256.0
        }
        14 => fract(p + w * 0.1 * sin_turns(p * 3.0 + 0.1) * sin_turns(p * 7.0)),
        15 => p / (p + (1.0 - p) * (1.0 - 0.95 * w)).max(1e-6),
        16 => fract(p + w * (0.5 - (p - 0.5).abs())),
        17 => {
            let k = 1.0 + 20.0 * w;
            let s = |x: f32| 1.0 / (1.0 + (-(x - 0.5) * k).exp());
            (s(p) - s(0.0)) / (s(1.0) - s(0.0))
        }
        18 => p + (crate::dsp::smoothstep(p) - p) * w,
        19 => fract(p + w * (fract(2.0 * p) + 0.5 * fract(4.0 * p)) / 3.0),
        20 => {
            if p < 0.5 {
                p
            } else {
                p + (1.5 - p - p) * w
            }
        }
        _ => p,
    };
    q.clamp(0.0, 0.999_999)
}

/// 4-point, 3rd-order Hermite (Catmull-Rom) interpolation between `taps[1]` and `taps[2]`.
#[inline]
fn hermite(data: &[f32], taps: [usize; 4], t: f32) -> f32 {
    let [a, b, c, d] = taps.map(|i| data[i]);
    let c1 = 0.5 * (c - a);
    let c2 = a - 2.5 * b + 2.0 * c - 0.5 * d;
    let c3 = 0.5 * (d - a) + 1.5 * (b - c);
    ((c3 * t + c2) * t + c1) * t + b
}
