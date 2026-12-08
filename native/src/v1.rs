//! Score v1: patches, tracks and timed notes. Kept as it was before Score v2 so that
//! existing scores render exactly as before.
use crate::dsp::convolution::{Convolution, FX_BLOCK};
use crate::effects::{ConvolutionReverb, MasterProcessor, MasterSettings};
use crate::{Sample, Samples, MAX_BLOCK, MAX_JSON, MAX_SAMPLE_FRAMES, OVER_BUDGET, SAMPLE_BUDGET};
use fundsp::prelude32::{
    highpass, highpass_hz, lowpass, lowpass_hz, reverb_stereo, saw, sine, square, triangle,
    AudioUnit,
};
use serde::Deserialize;
use std::{collections::HashMap, sync::Arc};

const MAX_VOICES: usize = 16;
/// Recordings one v1 load may hold.
const MAX_SAMPLES: usize = 64;

#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Patch {
    pub kind: String,
    pub wave: String,
    pub attack: f32,
    pub decay: f32,
    pub sustain: f32,
    pub release: f32,
    pub cutoff: f32,
    pub resonance: f32,
    pub detune: f32,
    pub fm_ratio: f32,
    pub fm_index: f32,
    pub sample: Option<String>,
    #[serde(default)]
    pub one_shot: bool,
    #[serde(default)]
    pub sidechain: bool,
    pub root: Option<f32>,
    pub loop_start: Option<f32>,
    pub loop_end: Option<f32>,
    pub level: Option<f32>,
    #[serde(default)]
    pub linear_envelope: bool,
    pub unison: Option<usize>,
    pub spread: Option<f32>,
    pub unison_detune: Option<f32>,
    /// Amplitudes of the first partials of the "harmonics" wave, fundamental first.
    #[serde(default)]
    pub harmonics: Vec<f32>,
}
#[derive(Clone, Deserialize)]
pub struct Sweep {
    pub from: f32,
    pub to: f32,
    pub start: f64,
    pub duration: f64,
}
#[derive(Clone, Deserialize)]
pub struct Duck {
    pub amount: f32,
    pub release: f32,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub gain: f32,
    pub pan: f32,
    pub cutoff: f32,
    pub attack: Option<f32>,
    pub release: Option<f32>,
    pub reverb: f32,
    pub delay: f32,
    pub feedback: f32,
    pub delay_time: f32,
    pub intensity: f32,
    pub sample_rate: f32,
    pub reverse: bool,
    pub slice: [f32; 2],
    #[serde(default)]
    pub highpass: f32,
    #[serde(default)]
    pub drive: f32,
    #[serde(default)]
    pub duck: Option<Duck>,
    #[serde(default)]
    pub sweep: Option<Sweep>,
    pub vibrato: Option<[f32; 2]>,
    pub filter_envelope: Option<[f32; 4]>,
    pub room_size: Option<f32>,
    pub room_lowpass: Option<f32>,
    pub distortion: Option<f32>,
    pub convolution: Option<ConvolutionReverb>,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub track: usize,
    pub sound: String,
    pub midi: f32,
    pub time: f64,
    pub duration: f64,
    pub velocity: f32,
    pub cutoff: Option<f32>,
    pub filter_depth: Option<f32>,
}
#[derive(Deserialize)]
pub struct Program {
    pub version: u32,
    pub seconds: f64,
    pub tail: f64,
    pub seed: u32,
    pub master: Option<MasterSettings>,
    pub tracks: Vec<Track>,
    pub patches: HashMap<String, Patch>,
    pub events: Vec<Event>,
    #[serde(default)]
    pub samples: HashMap<String, Sample>,
}

fn oscillator(wave: &str) -> Box<dyn AudioUnit> {
    match wave {
        "sawtooth" => Box::new(saw()),
        "square" => Box::new(square()),
        "triangle" => Box::new(triangle()),
        _ => Box::new(sine()),
    }
}
fn random(state: &mut u32) -> f32 {
    *state ^= *state << 13;
    *state ^= *state >> 17;
    *state ^= *state << 5;
    (*state as f64 / u32::MAX as f64 * 2.0 - 1.0) as f32
}
fn envelope(t: f32, duration: f32, p: &Patch) -> f32 {
    if p.linear_envelope {
        return linear_envelope(t, duration, [p.attack, p.decay, p.sustain, p.release]);
    }
    let held = |t: f32| {
        if t < p.attack {
            t / p.attack.max(0.0001)
        } else {
            p.sustain + (1.0 - p.sustain) * (-(t - p.attack) / p.decay.max(0.0001) * 4.0).exp()
        }
    };
    if t < duration {
        held(t)
    } else if t < duration + p.release {
        held(duration) * (1.0 - (t - duration) / p.release.max(0.0001)).powi(2)
    } else {
        0.0
    }
}
// Linear ADSR, including notes released before attack or decay completes.
fn linear_envelope(t: f32, duration: f32, adsr: [f32; 4]) -> f32 {
    let [a, d, s, r] = adsr;
    let held = |x: f32| {
        if x < a {
            x / a.max(0.0001)
        } else {
            1.0 + (s - 1.0) * ((x - a) / d.max(0.0001)).min(1.0)
        }
    };
    if t < duration {
        held(t)
    } else {
        held(duration) * (1.0 - (t - duration) / r.max(0.0001)).max(0.0)
    }
}
// Polynomial band-limit correction removes the discontinuity of each saw voice.
fn poly_blep(phase: f64, step: f64) -> f64 {
    if phase < step {
        let x = phase / step;
        x + x - x * x - 1.0
    } else if phase > 1.0 - step {
        let x = (phase - 1.0) / step;
        x * x + x + x + 1.0
    } else {
        0.0
    }
}
// Unison voices of a wave: five for a supersaw, one for a list of harmonics.
fn unison_count(p: &Patch) -> usize {
    p.unison
        .unwrap_or(if p.wave == "harmonics" { 1 } else { 5 })
}
// Sum of sine partials at one phase, leaving out those above the band limit. Each
// sin(k·θ) follows from the two before it, so no further trigonometry is needed.
fn harmonic_sum(phase: f64, step: f64, amplitudes: &[f32]) -> f64 {
    let (sin, cos) = (phase * std::f64::consts::TAU).sin_cos();
    let audible = ((0.45 / step) as usize).min(amplitudes.len());
    let (mut previous, mut current, mut sum) = (0.0, sin, 0.0);
    for amplitude in &amplitudes[..audible] {
        sum += *amplitude as f64 * current;
        (previous, current) = (current, 2.0 * cos * current - previous);
    }
    sum
}
fn distort(x: f32, amount: f32) -> f32 {
    if amount == 0.0 {
        x
    } else {
        {
            let k = amount.exp_m1();
            x * (1.0 + k) / (1.0 + k * x.abs())
        }
    }
}
struct Voice {
    osc: Box<dyn AudioUnit>,
    second: Box<dyn AudioUnit>,
    modulation: Box<dyn AudioUnit>,
    filter: Box<dyn AudioUnit>,
    filter_right: Box<dyn AudioUnit>,
    patch: Patch,
    sample: Option<Arc<Sample>>,
    sample_start: usize,
    sample_end: usize,
    sample_pos: f64,
    sample_rate: f64,
    reverse: bool,
    active: bool,
    age: u64,
    duration: f32,
    frequency: f32,
    velocity: f32,
    seed: u32,
    previous_noise: f32,
    phases: [f64; 16],
    ratios: [f32; 16],
    pans: [[f32; 2]; 16],
    vibrato: [f32; 2],
    filter_envelope: [f32; 4],
    event_cutoff: Option<f32>,
    filter_depth: f32,
    distortion: f32,
    pre_gain: f32,
    /// Output gain of a note picked up partway through or being handed to another engine:
    /// it ramps by `ramp_step` per frame so the note enters or leaves without a click.
    /// 1 and 0 for notes that play from their onset to their end.
    ramp: f32,
    ramp_step: f32,
}
/// Seconds over which a note picked up partway through fades in, or a handed-over note out.
const PICKUP_FADE: f32 = 0.005;
impl Voice {
    fn new(
        mut patch: Patch,
        track: &Track,
        sample: Option<Arc<Sample>>,
        sr: f64,
        seed: u32,
    ) -> Self {
        if let Some(a) = track.attack {
            patch.attack = a;
        }
        if let Some(r) = track.release {
            patch.release = r;
        }
        if track.cutoff > 0.0 {
            patch.cutoff = track.cutoff;
        }
        let mut osc = oscillator(&patch.wave);
        let mut second = oscillator(&patch.wave);
        let mut modulation: Box<dyn AudioUnit> = Box::new(sine());
        let mut filter: Box<dyn AudioUnit> = Box::new(lowpass());
        let mut filter_right: Box<dyn AudioUnit> = Box::new(lowpass());
        for node in [
            &mut osc,
            &mut second,
            &mut modulation,
            &mut filter,
            &mut filter_right,
        ] {
            node.set_sample_rate(sr);
            node.allocate();
        }
        let len = sample.as_ref().map_or(0, |s| s.data.len());
        let sample_start = (len as f32 * track.slice[0]) as usize;
        let sample_end = (len as f32 * track.slice[1]) as usize;
        let sample_rate =
            sample.as_ref().map_or(1.0, |s| s.sample_rate as f64 / sr) * track.sample_rate as f64;
        let mut ratios = [1.0; 16];
        let mut pans = [[1.0; 2]; 16];
        let count = unison_count(&patch);
        for i in 0..count {
            let position = if count == 1 {
                0.0
            } else {
                2.0 * i as f32 / (count - 1) as f32 - 1.0
            };
            ratios[i] = 2.0_f32.powf(position * patch.unison_detune.unwrap_or(0.18) / 24.0);
            let pan = if count == 1 {
                0.0
            } else {
                (if i % 2 == 0 { 1.0 } else { -1.0 }) * patch.spread.unwrap_or(0.6)
            };
            pans[i] = [((1.0 - pan) * 0.5).sqrt(), ((1.0 + pan) * 0.5).sqrt()];
        }
        Self {
            osc,
            second,
            modulation,
            filter,
            filter_right,
            patch,
            sample,
            sample_start,
            sample_end,
            sample_pos: 0.0,
            sample_rate,
            reverse: track.reverse,
            active: false,
            age: 0,
            duration: 0.0,
            frequency: 440.0,
            velocity: 1.0,
            seed: seed.max(1),
            previous_noise: 0.0,
            phases: [0.0; 16],
            ratios,
            pans,
            vibrato: track.vibrato.unwrap_or([0.0; 2]),
            filter_envelope: track.filter_envelope.unwrap_or([0.005, 0.14, 0.0, 0.1]),
            event_cutoff: None,
            filter_depth: 0.0,
            distortion: track.distortion.unwrap_or(0.0),
            pre_gain: if track.distortion.unwrap_or(0.0) > 0.0 {
                track.gain
            } else {
                1.0
            },
            ramp: 1.0,
            ramp_step: 0.0,
        }
    }
    /// Samples the recording advances per output frame at `frequency`.
    fn increment(&self, frequency: f32) -> f64 {
        let root = 440.0 * 2.0_f32.powf((self.patch.root.unwrap_or(60.0) - 69.0) / 12.0);
        self.sample_rate * (frequency / root) as f64
    }
    /// Seconds for which `e` sounds from its onset, its release included.
    fn extent(&self, e: &Event, sr: f32) -> f32 {
        let p = &self.patch;
        match p.kind.as_str() {
            "kick" => 0.7,
            "snare" | "hat" | "clap" => p.decay * 7.0,
            "sample" if p.one_shot => {
                let length = self.sample_end.saturating_sub(self.sample_start) as f64;
                let frequency = 440.0 * 2.0_f32.powf((e.midi - 69.0) / 12.0);
                (length / self.increment(frequency).max(1e-9) / sr as f64) as f32
            }
            _ => e.duration as f32 + p.release + if p.wave == "zzfx" { 9.0 / sr } else { 0.0 },
        }
    }
    /// Start `e` as it sounds `age` frames after its onset: envelopes, the recording and
    /// vibrato are where they would be, and the note fades in over a few milliseconds.
    fn start_at(&mut self, e: &Event, age: u64) {
        self.start(e);
        self.age = age;
        self.sample_pos = age as f64 * self.increment(self.frequency);
        self.ramp = 0.0;
        self.ramp_step = 1.0;
    }
    fn start(&mut self, e: &Event) {
        self.active = true;
        self.age = 0;
        self.ramp = 1.0;
        self.ramp_step = 0.0;
        self.duration = e.duration as f32;
        self.frequency = 440.0 * 2.0_f32.powf((e.midi - 69.0) / 12.0);
        self.velocity = e.velocity;
        self.event_cutoff = e.cutoff;
        self.filter_depth = e.filter_depth.unwrap_or(0.0);
        // Supersaw voices start anywhere in their cycle. Harmonics voices start up to
        // half a millisecond apart instead: low notes stay together and centered,
        // and only the upper partials of high notes spread between the ears.
        let lag = if self.patch.wave == "harmonics" {
            0.0005 * self.frequency as f64
        } else {
            1.0
        };
        for phase in &mut self.phases {
            *phase = ((random(&mut self.seed) as f64 + 1.0) * 0.5 * lag).fract();
        }
        self.sample_pos = 0.0;
        self.previous_noise = 0.0;
        self.osc.reset();
        self.second.reset();
        self.modulation.reset();
        self.filter.reset();
        self.filter_right.reset();
    }
    fn tick(&mut self, sr: f32, track_cutoff: f32) -> [f32; 2] {
        if !self.active {
            return [0.0; 2];
        }
        let t = self.age as f32 / sr;
        self.age += 1;
        let p = &self.patch;
        let frequency = if self.vibrato[0] == 0.0 || self.vibrato[1] == 0.0 {
            self.frequency
        } else {
            self.frequency
                * 2.0_f32.powf(
                    (t * self.vibrato[0] * std::f32::consts::TAU).sin() * self.vibrato[1] / 12.0,
                )
        };
        let mut output = [0.0];
        let mut right = None;
        let raw = match p.kind.as_str() {
            "kick" => {
                if t > 0.7 {
                    self.active = false;
                    return [0.0; 2];
                }
                self.osc
                    .tick(&[46.0 + 125.0 * (-t * 38.0).exp()], &mut output);
                output[0] * (-t * 9.0).exp() * 0.95
                    + random(&mut self.seed) * (-t * 280.0).exp() * 0.12
            }
            "snare" | "hat" | "clap" => {
                if t > p.decay * 7.0 {
                    self.active = false;
                    return [0.0; 2];
                }
                let noise = random(&mut self.seed);
                let hp = noise - self.previous_noise * 0.85;
                self.previous_noise = noise;
                if p.kind == "snare" {
                    self.osc.tick(&[185.0], &mut output);
                    hp * (-t / p.decay * 3.0).exp() * 0.42 + output[0] * (-t * 35.0).exp() * 0.22
                } else if p.kind == "clap" {
                    let pulses = [0.0, 0.012, 0.025]
                        .iter()
                        .map(|start| {
                            if t >= *start {
                                (-(t - start) * 190.0).exp()
                            } else {
                                0.0
                            }
                        })
                        .sum::<f32>();
                    hp * (pulses * 0.14 + (-t * 25.0).exp() * 0.25)
                } else {
                    hp * (-t / p.decay * 4.0).exp() * 0.27
                }
            }
            "sample" => {
                let Some(sample) = &self.sample else {
                    self.active = false;
                    return [0.0; 2];
                };
                if !p.one_shot && t > self.duration + p.release {
                    self.active = false;
                    return [0.0; 2];
                }
                let length = self.sample_end.saturating_sub(self.sample_start);
                let loop_start = p.loop_start.unwrap_or(0.0) as f64 * sample.sample_rate as f64;
                let loop_end = p.loop_end.unwrap_or(0.0) as f64 * sample.sample_rate as f64;
                // Loop points address the original recording. Slicing and reversing disable loops.
                if !self.reverse
                    && self.sample_start == 0
                    && self.sample_end == sample.data.len()
                    && loop_end > loop_start
                    && self.sample_pos >= loop_end
                {
                    self.sample_pos =
                        loop_start + (self.sample_pos - loop_start) % (loop_end - loop_start);
                }
                if length < 2 || self.sample_pos >= (length - 1) as f64 {
                    self.active = false;
                    return [0.0; 2];
                }
                let pos = if self.reverse {
                    (self.sample_end - 1) as f64 - self.sample_pos
                } else {
                    self.sample_start as f64 + self.sample_pos
                };
                let i = pos.floor() as usize;
                let frac = (pos - i as f64) as f32;
                let increment = self.increment(frequency);
                self.sample_pos += increment;
                let value = sample.data[i] * (1.0 - frac)
                    + sample.data[(i + 1).min(sample.data.len() - 1)] * frac;
                // Percussion keeps the recorded transient and natural tail; pitched
                // instruments retain ADSR. A tiny edge fade prevents slice clicks.
                let env = if p.one_shot {
                    (t / 0.0003).min(1.0)
                        * (((length - 1) as f64 - self.sample_pos)
                            / (sr as f64 * 0.001 * increment))
                            .clamp(0.0, 1.0) as f32
                } else {
                    envelope(t, self.duration, p)
                };
                if let Some(channel) = &sample.right {
                    right = Some(
                        (channel[i] * (1.0 - frac)
                            + channel[(i + 1).min(channel.len() - 1)] * frac)
                            * env
                            * p.level.unwrap_or(1.0),
                    );
                }
                value * env * p.level.unwrap_or(1.0)
            }
            _ => {
                // The zzfx wave: ZzFX's minimum attack and triangle formula (ZzFX, Copyright (c) 2019 Frank Force, MIT; see dsp/LICENSE-ZzFX.txt).
                let extra = if p.wave == "zzfx" { 9.0 / sr } else { 0.0 };
                let env = if p.wave == "zzfx" {
                    if t < extra {
                        t / extra
                    } else {
                        p.sustain
                            * (1.0 - (t - self.duration - extra).max(0.0) / p.release).max(0.0)
                    }
                } else {
                    envelope(t, self.duration, p)
                };
                if t > self.duration + p.release + extra {
                    self.active = false;
                    return [0.0; 2];
                }
                if p.wave == "zzfx" {
                    let phase = (self.age - 1) as f64 * frequency as f64 / sr as f64;
                    (1.0 - 4.0 * (phase.round() - phase).abs()) as f32
                        * env
                        * p.level.unwrap_or(0.25)
                } else if p.wave == "supersaw" || p.wave == "harmonics" {
                    let count = unison_count(p);
                    let mut stereo = [0.0; 2];
                    for i in 0..count {
                        let step = (frequency * self.ratios[i] / sr).clamp(0.000001, 0.49) as f64;
                        let phase = self.phases[i];
                        let value = if p.wave == "harmonics" {
                            harmonic_sum(phase, step, &p.harmonics) as f32
                        } else {
                            (phase * 2.0 - 1.0 - poly_blep(phase, step)) as f32
                        };
                        self.phases[i] = (phase + step).fract();
                        for (ch, channel) in stereo.iter_mut().enumerate() {
                            *channel += value * self.pans[i][ch];
                        }
                    }
                    let level = env * p.level.unwrap_or(0.3) / (count as f32).sqrt();
                    right = Some(stereo[1] * level);
                    stereo[0] * level
                } else {
                    let frequency = if p.wave == "fm" {
                        self.modulation.tick(&[frequency * p.fm_ratio], &mut output);
                        frequency * (1.0 + p.fm_index * output[0] * (-t * 1.8).exp())
                    } else {
                        frequency
                    };
                    self.osc.tick(&[frequency], &mut output);
                    let mut value = output[0];
                    if p.detune > 0.0 {
                        self.second
                            .tick(&[frequency * 2.0_f32.powf(p.detune / 1200.0)], &mut output);
                        value = (value + output[0]) * 0.5;
                    }
                    value * env * p.level.unwrap_or(0.45)
                }
            }
        };
        let cutoff = self.event_cutoff.unwrap_or(if track_cutoff > 0.0 {
            track_cutoff
        } else {
            p.cutoff
        }) * if self.filter_depth == 0.0 {
            1.0
        } else {
            2.0_f32
                .powf(self.filter_depth * linear_envelope(t, self.duration, self.filter_envelope))
        };
        let cutoff = cutoff.min(sr * 0.44).max(30.0);
        let before = if self.distortion > 0.0 {
            self.pre_gain * self.velocity
        } else {
            1.0
        };
        let after = if self.distortion > 0.0 {
            1.0
        } else {
            self.velocity
        };
        self.filter.tick(
            &[raw * before, cutoff, p.resonance.clamp(0.2, 3.0)],
            &mut output,
        );
        let left = distort(output[0], self.distortion) * after;
        let right = if let Some(raw) = right {
            self.filter_right.tick(
                &[raw * before, cutoff, p.resonance.clamp(0.2, 3.0)],
                &mut output,
            );
            distort(output[0], self.distortion) * after
        } else {
            left
        };
        if self.ramp_step != 0.0 {
            self.ramp = (self.ramp + self.ramp_step / (PICKUP_FADE * sr)).clamp(0.0, 1.0);
            if self.ramp == 1.0 {
                self.ramp_step = 0.0;
            } else if self.ramp == 0.0 {
                self.active = false;
            }
            return [left * self.ramp, right * self.ramp];
        }
        [left, right]
    }
}
struct Group {
    track: usize,
    voices: Vec<Voice>,
}
struct Scheduled {
    frame: u64,
    sidechain: bool,
    group: usize,
    event: Event,
}
struct MixerTrack {
    config: Track,
    delay: Vec<[f32; 2]>,
    cursor: usize,
    gain: f32,
    target_gain: f32,
    highpass: [Box<dyn AudioUnit>; 2],
    cutoff: f32,
    sweep_step: f64,
    sweep_position: f64,
    duck_gain: f32,
    duck_release: f32,
    duck_hold: u64,
    reverb_bus: usize,
}
struct ReverbBus {
    size: f32,
    cutoff: f32,
    settings: Option<ConvolutionReverb>,
    convolution: Option<Convolution>,
    input: [f32; 2],
    node: Box<dyn AudioUnit>,
    filters: [Box<dyn AudioUnit>; 2],
    delay: Vec<[f32; 2]>,
    cursor: usize,
}
impl ReverbBus {
    #[cfg(test)]
    fn new(size: f32, cutoff: f32, settings: Option<ConvolutionReverb>, sr: f64) -> Self {
        Self::with_template(size, cutoff, settings, sr, None)
    }
    fn with_template(
        size: f32,
        cutoff: f32,
        settings: Option<ConvolutionReverb>,
        sr: f64,
        template: Option<&Convolution>,
    ) -> Self {
        let mut node: Box<dyn AudioUnit> = Box::new(reverb_stereo(10.0, size, 0.65));
        node.set_sample_rate(sr);
        node.allocate();
        let hz = cutoff.min(sr as f32 * 0.44);
        let mut filters: [Box<dyn AudioUnit>; 2] = [
            Box::new(highpass_hz(180.0, 0.707) >> lowpass_hz(hz, 0.707)),
            Box::new(highpass_hz(180.0, 0.707) >> lowpass_hz(hz, 0.707)),
        ];
        for f in &mut filters {
            f.set_sample_rate(sr);
            f.allocate();
        }
        let convolution = settings.as_ref().map(|c| match template {
            Some(t) => t.fresh_copy(),
            None => Convolution::new(c, sr),
        });
        let delay = settings.as_ref().map_or(0.018, |c| c.pre_delay);
        Self {
            size,
            cutoff,
            settings,
            convolution,
            input: [0.0; 2],
            node,
            filters,
            delay: vec![[0.0; 2]; (delay * sr).round() as usize],
            cursor: 0,
        }
    }
    fn tick(&mut self, index: usize) -> [f32; 2] {
        if let Some(convolution) = &mut self.convolution {
            let delayed = if self.delay.is_empty() {
                self.input
            } else {
                let value = self.delay[self.cursor];
                self.delay[self.cursor] = self.input;
                self.cursor = (self.cursor + 1) % self.delay.len();
                value
            };
            for (ch, value) in delayed.into_iter().enumerate() {
                convolution.input[ch][index] = value;
            }
            self.input = [0.0; 2];
            return [0.0; 2];
        }
        for ch in 0..2 {
            let mut out = [0.0];
            self.filters[ch].tick(&[self.input[ch]], &mut out);
            self.input[ch] = out[0];
        }
        let delayed = self.delay[self.cursor];
        self.delay[self.cursor] = self.input;
        self.cursor = (self.cursor + 1) % self.delay.len();
        self.input = [0.0; 2];
        let mut wet = [0.0; 2];
        self.node.tick(&delayed, &mut wet);
        wet
    }
}
pub struct Engine {
    pub(crate) sample_rate: f32,
    pub(crate) frame: u64,
    length: u64,
    seconds: f64,
    /// Events at or after this frame are not started (live replacement hand-over).
    cut: u64,
    pub(crate) samples: Samples,
    events: Vec<Scheduled>,
    event_index: usize,
    groups: Vec<Group>,
    tracks: Vec<MixerTrack>,
    sums: Vec<[f32; 2]>,
    reverbs: Vec<ReverbBus>,
    dc_filters: [Box<dyn AudioUnit>; 2],
    master: Option<MasterProcessor>,
    output: Vec<f32>,
    intensity: f32,
    smoothing: f32,
    duck_attack: f32,
}
impl Engine {
    pub fn from_json(json: &str, sample_rate: f64) -> Result<Self, String> {
        Self::from_json_with(json, sample_rate, Samples::new(), None)
    }
    pub fn new(program: Program, sample_rate: f64) -> Result<Self, String> {
        Self::build(program, sample_rate, Samples::new(), None, None)
    }
    /// Like `new`, with recordings passed beside the program instead of inside it.
    pub fn with_samples(
        program: Program,
        sample_rate: f64,
        samples: Samples,
    ) -> Result<Self, String> {
        Self::build(program, sample_rate, samples, None, None)
    }
    /// Live-coding reload: like `from_json`, but samples omitted from the program are shared
    /// from a running engine instead of being re-sent and re-parsed, and convolution rooms with
    /// identical settings copy its prepared impulse response instead of regenerating it.
    pub fn from_json_sharing(
        json: &str,
        sample_rate: f64,
        source: &Engine,
    ) -> Result<Self, String> {
        Self::from_json_with(json, sample_rate, Samples::new(), Some(source))
    }
    /// The general load: `samples` are recordings passed beside the JSON, and `source` is a
    /// running engine to share from, as in `from_json_sharing`.
    pub fn from_json_with(
        json: &str,
        sample_rate: f64,
        samples: Samples,
        source: Option<&Engine>,
    ) -> Result<Self, String> {
        if json.len() > MAX_JSON {
            return Err("Program exceeds 64 MiB".into());
        }
        let program: Program = serde_json::from_str(json).map_err(|e| e.to_string())?;
        Self::build(
            program,
            sample_rate,
            samples,
            source.map(|s| &s.samples),
            source,
        )
    }
    /// `shared` are recordings held by a running engine of either score version; `source` is
    /// a running v1 engine whose prepared convolution rooms may be copied.
    pub(crate) fn build(
        program: Program,
        sample_rate: f64,
        samples: Samples,
        shared: Option<&Samples>,
        source: Option<&Engine>,
    ) -> Result<Self, String> {
        if program.version != 1 {
            return Err("Unsupported score version".into());
        }
        // Low rates are useful for coarse waveform previews; audio hosts still use their mixer rate.
        if !(1000.0..=96000.0).contains(&sample_rate) {
            return Err("Sample rate must be between 1000 and 96000".into());
        }
        if program.tracks.is_empty() || program.tracks.len() > 32 || program.events.len() > 100000 {
            return Err("Score exceeds track/event limits".into());
        }
        // Recordings inside the JSON and beside it are held to the same limits.
        let mut provided = samples;
        provided.extend(program.samples.into_iter().map(|(id, s)| (id, Arc::new(s))));
        if program.patches.len() > 64 || provided.len() > MAX_SAMPLES {
            return Err("Score exceeds instrument/sample limits".into());
        }
        if !program.seconds.is_finite()
            || program.seconds <= 0.0
            || program.seconds > 2048.0
            || !(0.0..=15.0).contains(&program.tail)
        {
            return Err("Invalid score duration".into());
        }
        if program.master.as_ref().is_some_and(|m| !m.valid()) {
            return Err("Invalid master settings".into());
        }
        let mut rooms: Vec<&ConvolutionReverb> = Vec::new();
        for track in &program.tracks {
            if let Some(room) = &track.convolution {
                if !room.valid() {
                    return Err("Invalid convolution settings".into());
                }
                if track.reverb > 0.0 && !rooms.contains(&room) {
                    rooms.push(room);
                }
            }
        }
        if rooms.len() > 4 || rooms.iter().map(|r| r.size).sum::<f64>() > 20.0 {
            return Err("Convolution budget: four rooms and 20 seconds total T60".into());
        }
        for track in &program.tracks {
            if !(0.0..=2.0).contains(&track.gain)
                || !(-1.0..=1.0).contains(&track.pan)
                || !(0.01..=2.0).contains(&track.delay_time)
                || !(0.0..=0.85).contains(&track.feedback)
                || !(0.0..=4.0).contains(&track.reverb)
                || !(0.0..=1.0).contains(&track.delay)
                || !(0.0..=1.0).contains(&track.intensity)
                || !(0.0..=20000.0).contains(&track.cutoff)
                || track.attack.is_some_and(|v| !(0.001..=10.0).contains(&v))
                || track.release.is_some_and(|v| !(0.001..=10.0).contains(&v))
                || !(0.125..=4.0).contains(&track.sample_rate)
                || !(0.0..1.0).contains(&track.slice[0])
                || !(0.0..=1.0).contains(&track.slice[1])
                || track.slice[0] >= track.slice[1]
                || !(0.0..=10000.0).contains(&track.highpass)
                || !(0.0..=1.0).contains(&track.drive)
                || track
                    .vibrato
                    .is_some_and(|v| !(0.0..=30.0).contains(&v[0]) || !(0.0..=12.0).contains(&v[1]))
                || track.filter_envelope.is_some_and(|v| {
                    !(0.001..=10.0).contains(&v[0])
                        || !(0.001..=10.0).contains(&v[1])
                        || !(0.0..=1.0).contains(&v[2])
                        || !(0.001..=10.0).contains(&v[3])
                })
                || track.room_size.is_some_and(|v| !(0.1..=10.0).contains(&v))
                || track
                    .room_lowpass
                    .is_some_and(|v| !(30.0..=20000.0).contains(&v))
                || track.distortion.is_some_and(|v| !(0.0..=10.0).contains(&v))
                || track.duck.as_ref().is_some_and(|v| {
                    !(0.0..=0.9).contains(&v.amount) || !(0.02..=1.5).contains(&v.release)
                })
                || track.sweep.as_ref().is_some_and(|v| {
                    !(30.0..=20000.0).contains(&v.from)
                        || !(30.0..=20000.0).contains(&v.to)
                        || !(0.0..=2048.0).contains(&v.start)
                        || !v.duration.is_finite()
                        || v.duration <= 0.0
                        || v.duration > 2048.0
                })
            {
                return Err("Invalid track parameters".into());
            }
        }
        for patch in program.patches.values() {
            if !["synth", "kick", "snare", "hat", "clap", "sample"].contains(&patch.kind.as_str())
                || ![
                    "sine",
                    "triangle",
                    "sawtooth",
                    "square",
                    "fm",
                    "supersaw",
                    "zzfx",
                    "harmonics",
                ]
                .contains(&patch.wave.as_str())
                || patch.harmonics.len() > 64
                || patch.harmonics.iter().any(|v| !(-1.0..=1.0).contains(v))
                || (patch.wave == "harmonics" && patch.harmonics.is_empty())
                || !(0.001..=10.0).contains(&patch.attack)
                || !(0.001..=10.0).contains(&patch.decay)
                || !(0.001..=10.0).contains(&patch.release)
                || !(0.0..=1.0).contains(&patch.sustain)
                || !(30.0..=20000.0).contains(&patch.cutoff)
                || !(0.2..=3.0).contains(&patch.resonance)
                || !(0.0..=100.0).contains(&patch.detune)
                || !(0.125..=16.0).contains(&patch.fm_ratio)
                || !(0.0..=20.0).contains(&patch.fm_index)
                || patch.root.is_some_and(|v| !(0.0..=127.0).contains(&v))
                || patch.level.is_some_and(|v| !(0.0..=2.0).contains(&v))
                || patch.unison.is_some_and(|v| !(1..=16).contains(&v))
                || patch.spread.is_some_and(|v| !(0.0..=1.0).contains(&v))
                || patch
                    .unison_detune
                    .is_some_and(|v| !(0.0..=12.0).contains(&v))
                || patch.loop_start.is_some_and(|v| !(0.0..=30.0).contains(&v))
                || patch.loop_end.is_some_and(|v| !(0.0..=30.0).contains(&v))
                || (patch.kind == "sample" && patch.sample.is_none())
            {
                return Err("Invalid instrument patch".into());
            }
        }
        if provided.values().map(|s| s.values()).sum::<usize>() > SAMPLE_BUDGET {
            return Err(OVER_BUDGET.into());
        }
        for sample in provided.values() {
            if sample.data.len() < 2
                || sample.data.len() > MAX_SAMPLE_FRAMES
                || !(8000.0..=192000.0).contains(&sample.sample_rate)
                || sample.data.iter().any(|v| !(-1.0..=1.0).contains(v))
                || sample.right.as_ref().is_some_and(|r| {
                    r.len() != sample.data.len() || r.iter().any(|v| !(-1.0..=1.0).contains(v))
                })
            {
                return Err("Invalid sample asset".into());
            }
        }
        // Shared samples were validated when their engine loaded. Keep all of them (they are
        // reference-counted) so later live reloads can still omit anything sent before.
        let mut samples = shared.cloned().unwrap_or_default();
        samples.extend(provided);
        let mut groups = Vec::new();
        let mut mapping = HashMap::new();
        let mut events = Vec::new();
        for e in program.events {
            if e.track >= program.tracks.len()
                || !(0.0..=127.0).contains(&e.midi)
                || !(0.0..=program.seconds).contains(&e.time)
                || !e.duration.is_finite()
                || e.duration <= 0.0
                || e.duration > 2048.0
                || !(0.0..=1.0).contains(&e.velocity)
                || e.cutoff.is_some_and(|v| !(30.0..=20000.0).contains(&v))
                || e.filter_depth.is_some_and(|v| !(-12.0..=12.0).contains(&v))
            {
                return Err("Invalid note event".into());
            }
            let key = (e.track, e.sound.clone());
            let index = if let Some(index) = mapping.get(&key) {
                *index
            } else {
                let p = program
                    .patches
                    .get(&e.sound)
                    .ok_or_else(|| format!("Missing instrument {}", e.sound))?;
                let sample = p
                    .sample
                    .as_ref()
                    .map(|id| {
                        samples
                            .get(id)
                            .cloned()
                            .ok_or_else(|| format!("Missing sample {}", id))
                    })
                    .transpose()?;
                if let Some(sample) = &sample {
                    let end = p.loop_end.unwrap_or(0.0);
                    let start = p.loop_start.unwrap_or(0.0);
                    if end > 0.0
                        && (end <= start || end * sample.sample_rate > sample.data.len() as f32)
                    {
                        return Err("Invalid sample loop".into());
                    }
                }
                let idx = groups.len();
                if idx >= 64 {
                    return Err("Score exceeds 64 track/instrument groups".into());
                }
                let voices = (0..MAX_VOICES)
                    .map(|v| {
                        Voice::new(
                            p.clone(),
                            &program.tracks[e.track],
                            sample.clone(),
                            sample_rate,
                            program.seed.wrapping_add((idx * MAX_VOICES + v + 1) as u32),
                        )
                    })
                    .collect();
                groups.push(Group {
                    track: e.track,
                    voices,
                });
                mapping.insert(key, idx);
                idx
            };
            events.push(Scheduled {
                frame: (e.time * sample_rate).round() as u64,
                sidechain: program.patches[&e.sound].sidechain,
                group: index,
                event: e,
            });
        }
        events.sort_by_key(|e| e.frame);
        let count = program.tracks.len();
        let mut reverbs: Vec<ReverbBus> = Vec::new();
        let tracks = program
            .tracks
            .into_iter()
            .map(|config| {
                let size = config.room_size.unwrap_or(1.8);
                let cutoff = config.room_lowpass.unwrap_or(7500.0);
                let settings = if config.reverb > 0.0 {
                    config.convolution.clone()
                } else {
                    None
                };
                let reverb_bus = reverbs
                    .iter()
                    .position(|b| {
                        b.settings == settings
                            && (settings.is_some() || (b.size == size && b.cutoff == cutoff))
                    })
                    .unwrap_or_else(|| {
                        let template = source
                            .filter(|s| s.sample_rate as f64 == sample_rate)
                            .and_then(|s| {
                                s.reverbs
                                    .iter()
                                    .find(|b| b.settings == settings && b.convolution.is_some())
                            })
                            .and_then(|b| b.convolution.as_ref());
                        reverbs.push(ReverbBus::with_template(
                            size,
                            cutoff,
                            settings,
                            sample_rate,
                            template,
                        ));
                        reverbs.len() - 1
                    });
                let mut highpass: [Box<dyn AudioUnit>; 2] =
                    [Box::new(highpass()), Box::new(highpass())];
                for filter in &mut highpass {
                    filter.set_sample_rate(sample_rate);
                    filter.allocate();
                }
                MixerTrack {
                    reverb_bus,
                    delay: vec![
                        [0.0; 2];
                        (config.delay_time * sample_rate as f32).round().max(1.0) as usize
                    ],
                    cursor: 0,
                    gain: config.gain,
                    target_gain: config.gain,
                    highpass,
                    cutoff: config.sweep.as_ref().map_or(config.cutoff, |s| s.from),
                    sweep_step: config.sweep.as_ref().map_or(1.0, |s| {
                        (s.to as f64 / s.from as f64).powf(1.0 / (s.duration * sample_rate))
                    }),
                    sweep_position: config
                        .sweep
                        .as_ref()
                        .map_or(config.cutoff as f64, |s| s.from as f64),
                    duck_gain: 1.0,
                    duck_hold: 0,
                    duck_release: 1.0
                        - (-1.0
                            / (config.duck.as_ref().map_or(0.18, |d| d.release)
                                * sample_rate as f32))
                            .exp(),
                    config,
                }
            })
            .collect();
        let mut dc_filters: [Box<dyn AudioUnit>; 2] = [
            Box::new(highpass_hz(5.0, 0.707)),
            Box::new(highpass_hz(5.0, 0.707)),
        ];
        for filter in &mut dc_filters {
            filter.set_sample_rate(sample_rate);
            filter.allocate();
        }
        let mut engine = Self {
            sample_rate: sample_rate as f32,
            frame: 0,
            length: ((program.seconds + program.tail) * sample_rate) as u64,
            seconds: program.seconds,
            cut: u64::MAX,
            samples,
            events,
            event_index: 0,
            groups,
            tracks,
            sums: vec![[0.0; 2]; count],
            reverbs,
            dc_filters,
            master: program.master.map(|m| MasterProcessor::new(m, sample_rate)),
            output: vec![0.0; MAX_BLOCK * 2],
            intensity: 0.7,
            smoothing: 1.0 - (-1.0 / (0.02 * sample_rate as f32)).exp(),
            duck_attack: 1.0 - (-1.0 / (0.001 * sample_rate as f32)).exp(),
        };
        engine.set_intensity(0.7);
        for t in &mut engine.tracks {
            t.gain = t.target_gain;
        }
        Ok(engine)
    }
    pub fn length_frames(&self) -> u64 {
        self.length
    }
    /// The song's length without its tail.
    pub fn seconds(&self) -> f64 {
        self.seconds
    }
    /// Replace the tail that rings after the song.
    pub fn set_tail(&mut self, tail: f64) {
        if tail.is_finite() {
            let tail = tail.clamp(0.0, 15.0);
            self.length = ((self.seconds + tail) * self.sample_rate as f64) as u64;
        }
    }
    pub fn position(&self) -> u64 {
        self.frame
    }
    /// Jump an idle engine to `frame` for a live hand-over, starting only events at or after
    /// `first_event`. Notes before it belong to the engine being replaced, so they are never
    /// duplicated. Allocation-free; tracks snap to their intensity gain and sweep position.
    pub fn seek(&mut self, frame: u64, first_event: u64) {
        self.frame = frame;
        self.event_index = self.events.partition_point(|e| e.frame < first_event);
        let sr = self.sample_rate as f64;
        for t in &mut self.tracks {
            t.gain = t.target_gain;
            if let Some(sweep) = &t.config.sweep {
                // Before the sweep starts this is its first value, also after a jump back.
                let elapsed = (frame as f64 - sweep.start * sr).max(0.0);
                t.sweep_position = sweep.from as f64 * t.sweep_step.powf(elapsed);
                t.cutoff = (t.sweep_position as f32)
                    .clamp(sweep.from.min(sweep.to), sweep.from.max(sweep.to));
            }
        }
    }
    /// Jump to `frame` and pick up the music there: notes that began earlier and are still
    /// sounding continue from where they would be, fading in over a few milliseconds.
    /// Notes sounding before the jump stop. Echoes and reverberation of earlier notes are
    /// not recreated. Allocation-free.
    pub fn jump(&mut self, frame: u64) {
        for group in &mut self.groups {
            for voice in &mut group.voices {
                voice.active = false;
            }
        }
        self.seek(frame, frame);
        let sr = self.sample_rate;
        for scheduled in &self.events[..self.event_index] {
            let age = frame - scheduled.frame;
            let group = &mut self.groups[scheduled.group];
            if age as f32 / sr >= group.voices[0].extent(&scheduled.event, sr) {
                continue;
            }
            // Voices are taken as in playback, so a part that outruns its polyphony
            // keeps its most recent notes.
            let index = group
                .voices
                .iter()
                .position(|v| !v.active)
                .unwrap_or_else(|| {
                    group
                        .voices
                        .iter()
                        .enumerate()
                        .max_by_key(|(_, v)| v.age)
                        .unwrap()
                        .0
                });
            group.voices[index].start_at(&scheduled.event, age);
        }
    }
    /// Fade every sounding note out over a few milliseconds. Echoes and reverberation keep
    /// ringing, so with `cut` this leaves only the tail of what has played: the part a
    /// `jump` on another engine does not recreate.
    pub fn fade_voices(&mut self) {
        for group in &mut self.groups {
            for voice in &mut group.voices {
                voice.ramp_step = -1.0;
            }
        }
    }
    /// Stop starting events at or after `frame`; sounding notes and effect tails continue.
    pub fn cut(&mut self, frame: u64) {
        self.cut = frame;
    }
    pub fn active_voices(&self) -> usize {
        self.groups
            .iter()
            .map(|g| g.voices.iter().filter(|v| v.active).count())
            .sum()
    }
    pub fn set_intensity(&mut self, value: f32) {
        if !value.is_finite() {
            return;
        }
        self.intensity = value.clamp(0.0, 1.0);
        for t in &mut self.tracks {
            let threshold = t.config.intensity;
            let x = ((self.intensity - threshold + 0.12) / 0.24).clamp(0.0, 1.0);
            t.target_gain = (if t.config.distortion.unwrap_or(0.0) > 0.0 {
                1.0
            } else {
                t.config.gain
            }) * if threshold == 0.0 {
                1.0
            } else {
                x * x * (3.0 - 2.0 * x)
            };
            if self.frame == 0 {
                t.gain = t.target_gain;
            }
        }
    }
    /// Interleaved stereo output; allocation-free after program load. A host may supply any block size.
    pub fn process(&mut self, output: &mut [f32]) {
        let (frames, remainder) = output.as_chunks_mut::<2>();
        remainder.fill(0.0);
        for chunk in frames.chunks_mut(FX_BLOCK) {
            let count = self
                .length
                .saturating_sub(self.frame)
                .min(chunk.len() as u64) as usize;
            chunk[count..].fill([0.0; 2]);
            if count == 0 {
                continue;
            }
            for (index, frame) in chunk[..count].iter_mut().enumerate() {
                while self.event_index < self.events.len()
                    && self.events[self.event_index].frame <= self.frame
                    && self.events[self.event_index].frame < self.cut
                {
                    let scheduled = &self.events[self.event_index];
                    if scheduled.sidechain {
                        for track in &mut self.tracks {
                            track.duck_hold = self.frame + (self.sample_rate * 0.004) as u64;
                        }
                    }
                    let group = &mut self.groups[scheduled.group];
                    let index = group
                        .voices
                        .iter()
                        .position(|v| !v.active)
                        .unwrap_or_else(|| {
                            group
                                .voices
                                .iter()
                                .enumerate()
                                .max_by_key(|(_, v)| v.age)
                                .unwrap()
                                .0
                        });
                    group.voices[index].start(&scheduled.event);
                    self.event_index += 1;
                }
                self.sums.fill([0.0; 2]);
                for track in &mut self.tracks {
                    if let Some(sweep) = &track.config.sweep {
                        let t = self.frame as f64 / self.sample_rate as f64;
                        if t >= sweep.start + sweep.duration {
                            track.cutoff = sweep.to;
                        } else if t >= sweep.start {
                            track.sweep_position *= track.sweep_step;
                            track.cutoff = (track.sweep_position as f32)
                                .clamp(sweep.from.min(sweep.to), sweep.from.max(sweep.to));
                        }
                    }
                }
                for group in &mut self.groups {
                    let mut value = [0.0; 2];
                    for voice in &mut group.voices {
                        if voice.active {
                            let sample =
                                voice.tick(self.sample_rate, self.tracks[group.track].cutoff);
                            value[0] += sample[0];
                            value[1] += sample[1];
                        }
                    }
                    let pan = self.tracks[group.track].config.pan;
                    self.sums[group.track][0] += value[0] * ((1.0 - pan) * 0.5).sqrt();
                    self.sums[group.track][1] += value[1] * ((1.0 + pan) * 0.5).sqrt();
                }
                let mut dry = [0.0; 2];
                for (i, track) in self.tracks.iter_mut().enumerate() {
                    track.gain += (track.target_gain - track.gain) * self.smoothing;
                    let mut input = self.sums[i];
                    let target = if self.frame < track.duck_hold {
                        1.0 - track.config.duck.as_ref().map_or(0.0, |d| d.amount)
                    } else {
                        1.0
                    };
                    track.duck_gain += (target - track.duck_gain)
                        * if target < track.duck_gain {
                            self.duck_attack
                        } else {
                            track.duck_release
                        };
                    for (ch, value) in input.iter_mut().enumerate() {
                        if track.config.highpass > 0.0 {
                            let mut output = [0.0];
                            track.highpass[ch].tick(
                                &[
                                    *value,
                                    track.config.highpass.min(self.sample_rate * 0.44),
                                    0.707,
                                ],
                                &mut output,
                            );
                            *value = output[0];
                        }
                        if track.config.drive > 0.0 {
                            let amount = 1.0 + track.config.drive * 8.0;
                            *value = (*value * amount).tanh() / amount.tanh();
                        }
                    }
                    let delayed = track.delay[track.cursor];
                    let mut mixed = [0.0; 2];
                    for ch in 0..2 {
                        track.delay[track.cursor][ch] =
                            input[ch] + delayed[1 - ch] * track.config.feedback;
                        mixed[ch] = (input[ch] + delayed[ch] * track.config.delay)
                            * track.gain
                            * track.duck_gain;
                        dry[ch] += mixed[ch];
                        self.reverbs[track.reverb_bus].input[ch] += mixed[ch] * track.config.reverb;
                    }
                    track.cursor = (track.cursor + 1) % track.delay.len();
                }
                let mut wet = [0.0; 2];
                for bus in &mut self.reverbs {
                    let value = bus.tick(index);
                    wet[0] += value[0];
                    wet[1] += value[1];
                }
                for ch in 0..2 {
                    frame[ch] = dry[ch] + wet[ch];
                }
                self.frame += 1;
            }
            for bus in &mut self.reverbs {
                if let Some(convolution) = &mut bus.convolution {
                    convolution.mix(&mut chunk[..count]);
                }
            }
            for frame in &mut chunk[..count] {
                if let Some(master) = &mut self.master {
                    *frame = master.tick(*frame);
                } else {
                    for (ch, value) in frame.iter_mut().enumerate() {
                        let mut filtered = [0.0];
                        self.dc_filters[ch].tick(&[*value * 0.65], &mut filtered);
                        *value = filtered[0].tanh();
                    }
                }
            }
        }
    }
    pub(crate) fn render_block(&mut self, frames: usize) -> *const f32 {
        // Temporarily take the preallocated output to avoid aliasing &mut self.
        let mut output = std::mem::take(&mut self.output);
        self.process(&mut output[..frames.min(MAX_BLOCK) * 2]);
        self.output = output;
        self.output.as_ptr()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn envelopes_release_continuously() {
        let p = Patch {
            kind: "synth".into(),
            wave: "sine".into(),
            attack: 0.1,
            decay: 0.2,
            sustain: 0.4,
            release: 0.3,
            cutoff: 5000.0,
            resonance: 0.7,
            detune: 0.0,
            fm_ratio: 2.0,
            fm_index: 1.0,
            sample: None,
            one_shot: false,
            sidechain: false,
            ..Patch::default()
        };
        assert!((envelope(0.049999, 0.05, &p) - envelope(0.05, 0.05, &p)).abs() < 0.001);
        assert_eq!(envelope(0.36, 0.05, &p), 0.0);
    }
    #[test]
    fn harmonic_sum_adds_the_partials_below_the_band_limit() {
        let (phase, tau) = (0.2, std::f64::consts::TAU);
        let partial = |k: f64, amplitude: f64| amplitude * (k * tau * phase).sin();
        let all = partial(1.0, 1.0) + partial(2.0, 0.5) + partial(3.0, 0.25);
        assert!((harmonic_sum(phase, 0.01, &[1.0, 0.5, 0.25]) - all).abs() < 1e-9);
        // At a fifth of the sample rate only two partials stay below the limit.
        let two = partial(1.0, 1.0) + partial(2.0, 0.5);
        assert!((harmonic_sum(phase, 0.2, &[1.0, 0.5, 0.25]) - two).abs() < 1e-9);
    }
    #[test]
    fn invalid_json_is_an_error() {
        assert!(Engine::from_json("{}", 48000.0).is_err());
    }
}

#[cfg(test)]
mod convolution_tests {
    use super::*;
    use crate::effects::reverb_impulse;
    #[test]
    fn fft_convolution_has_no_added_latency_and_matches_direct_impulse() {
        let settings = ConvolutionReverb {
            mode: "convolution".into(),
            size: 0.5,
            fade: 0.0,
            lowpass: 7000.0,
            damping: 1000.0,
            pre_delay: 0.0,
            seed: 42,
        };
        let response = reverb_impulse(&settings, 16000.0);
        let mut convolution = Convolution::new(&settings, 16000.0);
        let mut output = vec![[0.0; 2]; response[0].len() + 4096];
        for (block, chunk) in output.chunks_mut(127).enumerate() {
            convolution.input = [[0.0; FX_BLOCK]; 2];
            if block == 0 {
                convolution.input[0][0] = 1.0;
                convolution.input[1][0] = 0.5;
            }
            convolution.mix(chunk);
        }
        for (i, frame) in output.iter().enumerate() {
            for ch in 0..2 {
                let expected =
                    response[ch].get(i).copied().unwrap_or(0.0) * if ch == 0 { 1.0 } else { 0.5 };
                assert!(
                    (frame[ch] - expected).abs() < 1e-8,
                    "sample={i},channel={ch}"
                );
            }
        }
    }
    #[test]
    fn convolution_predelay_shifts_the_wet_signal_only() {
        let settings = ConvolutionReverb {
            mode: "convolution".into(),
            size: 0.1,
            fade: 0.0,
            lowpass: 3000.0,
            damping: 1000.0,
            pre_delay: 0.001,
            seed: 42,
        };
        let response = reverb_impulse(&settings, 8000.0);
        let mut bus = ReverbBus::new(0.1, 3000.0, Some(settings), 8000.0);
        let mut block = [[0.0; 2]; 128];
        for i in 0..128 {
            bus.input = if i == 0 { [1.0; 2] } else { [0.0; 2] };
            bus.tick(i);
        }
        bus.convolution.as_mut().unwrap().mix(&mut block);
        for (i, frame) in block.iter().enumerate() {
            for ch in 0..2 {
                let expected = if i < 8 { 0.0 } else { response[ch][i - 8] };
                assert!((frame[ch] - expected).abs() < 1e-8);
            }
        }
    }
}

#[cfg(test)]
mod live_tests {
    use super::*;
    use crate::ffi::*;
    const SR: f64 = 8000.0;
    fn program(events: &str, samples: &str) -> String {
        format!(
            r#"{{"version":1,"seconds":2,"tail":1,"seed":7,
            "tracks":[{{"gain":0.1,"pan":0,"cutoff":0,"attack":null,"release":null,"reverb":0.3,
              "delay":0.2,"feedback":0.3,"delayTime":0.1,"intensity":0,"sampleRate":1,
              "reverse":false,"slice":[0,1]}}],
            "patches":{{"tone":{{"kind":"synth","wave":"sine","attack":0.01,"decay":0.1,
              "sustain":0.5,"release":0.05,"cutoff":5000,"resonance":0.7,"detune":0,
              "fmRatio":1,"fmIndex":0}},
              "hit":{{"kind":"sample","wave":"sine","attack":0.001,"decay":0.1,"sustain":1,
              "release":0.01,"cutoff":8000,"resonance":0.7,"detune":0,"fmRatio":1,
              "fmIndex":0,"sample":"click","oneShot":true}}}},
            "events":[{events}],"samples":{{{samples}}}}}"#
        )
    }
    const NOTES: &str = r#"{"track":0,"sound":"tone","midi":60,"time":0,"duration":0.3,"velocity":1},
        {"track":0,"sound":"tone","midi":67,"time":1,"duration":0.3,"velocity":1},
        {"track":0,"sound":"hit","midi":60,"time":1.5,"duration":0.1,"velocity":1}"#;
    const CLICK: &str = r#""click":{"sampleRate":8000,"data":[0.5,0.4,0.3,0.2,0.1,0,-0.1,-0.2,-0.3,-0.4,-0.5,-0.4,-0.3,-0.2,-0.1,0]}"#;
    fn render(engine: &mut Engine, frames: usize) -> Vec<f32> {
        let mut out = vec![0.0; frames * 2];
        for block in out.chunks_mut(256) {
            engine.process(block);
        }
        out
    }

    #[test]
    fn coarse_preview_rate_preserves_timing_and_finite_effect_tails() {
        let json = program(NOTES, CLICK);
        for convolution in [false, true] {
            let mut value: serde_json::Value = serde_json::from_str(&json).unwrap();
            if convolution {
                value["tracks"][0]["convolution"] = serde_json::json!({
                    "mode": "convolution", "size": 0.5, "fade": 0.01,
                    "lowpass": 15000, "damping": 8000, "preDelay": 0.02, "seed": 7
                });
            }
            let text = value.to_string();
            let mut engine = Engine::from_json(&text, 1000.0).unwrap();
            let output = render(&mut engine, 3000);
            assert_eq!(engine.frame, 3000);
            assert!(output.iter().all(|x| x.is_finite()));
            assert!(output.iter().any(|x| x.abs() > 0.001));
            assert!(output[4000..].iter().any(|x| x.abs() > 1e-8));
            assert!(render(&mut engine, 128).iter().all(|x| *x == 0.0));
            assert!(Engine::from_json(&text, 999.0).is_err());
        }
    }

    #[test]
    fn seek_past_a_shortened_song_renders_silence() {
        let mut engine = Engine::from_json(&program(NOTES, CLICK), SR).unwrap();
        let boundary = engine.length + 1000;
        engine.seek(boundary, boundary);
        let mut output = [1.0; 257];
        engine.process(&mut output);
        assert!(output.iter().all(|sample| *sample == 0.0));
        assert_eq!(engine.frame, boundary);
        assert_eq!(engine.active_voices(), 0);
    }

    const HELD: &str = r#"{"track":0,"sound":"tone","midi":60,"time":0,"duration":1.5,"velocity":1},
        {"track":0,"sound":"hit","midi":60,"time":1.75,"duration":0.1,"velocity":1}"#;
    fn rms(samples: &[f32]) -> f32 {
        (samples.iter().map(|v| v * v).sum::<f32>() / samples.len() as f32).sqrt()
    }

    #[test]
    fn jump_picks_up_held_notes_partway_through() {
        let json = program(HELD, CLICK);
        let mut reference = Engine::from_json(&json, SR).unwrap();
        let expected = render(&mut reference, 8000);
        // A hand-over seek starts nothing that began earlier; a jump picks the note up.
        let mut idle = Engine::from_json(&json, SR).unwrap();
        idle.seek(4000, 4000);
        assert_eq!(idle.active_voices(), 0);
        let mut engine = Engine::from_json(&json, SR).unwrap();
        engine.jump(4000);
        assert_eq!(engine.position(), 4000);
        assert_eq!(engine.active_voices(), 1);
        let heard = render(&mut engine, 4000);
        // It fades in from silence, then holds the level the note has there.
        assert!(heard[0].abs() < 1e-3, "starts at {}", heard[0]);
        let (ours, theirs) = (rms(&heard[2000..4000]), rms(&expected[10000..12000]));
        assert!(theirs > 0.005, "reference is silent");
        assert!((0.5..1.5).contains(&(ours / theirs)), "{ours} vs {theirs}");
        // The note still ends where it was written: at 1.5 s plus its 0.05 s release.
        assert_eq!(engine.active_voices(), 1);
        render(&mut engine, 4500);
        assert_eq!(engine.active_voices(), 0);
    }

    #[test]
    fn a_warmed_up_tail_completes_a_jump() {
        // The track has a 0.1 s echo and reverb. Reference: play straight through.
        let json = program(HELD, CLICK);
        let mut reference = Engine::from_json(&json, SR).unwrap();
        let expected = render(&mut reference, 16000);
        // Jump to 1.6 s, just after the held note's release: on its own that is silent.
        let target = 12800;
        let mut main = Engine::from_json(&json, SR).unwrap();
        main.jump(target);
        let dry = render(&mut main, 1000);
        assert!(rms(&dry) < 1e-6, "a bare jump recreated the echoes");
        // A second engine plays up to the target, then keeps only what rings on.
        let mut tail = Engine::from_json(&json, SR).unwrap();
        tail.jump(target - 8000);
        assert_eq!(tail.active_voices(), 1);
        render(&mut tail, 8000);
        tail.cut(target);
        tail.fade_voices();
        let rung = render(&mut tail, 1000);
        assert_eq!(tail.active_voices(), 0);
        let (ours, theirs) = (
            rms(&rung),
            rms(&expected[target as usize * 2..target as usize * 2 + 2000]),
        );
        assert!(theirs > 1e-4, "reference tail is silent");
        assert!((0.7..1.3).contains(&(ours / theirs)), "{ours} vs {theirs}");
        // Inside the note, the faded voices leave within the fade time.
        let mut inside = Engine::from_json(&json, SR).unwrap();
        inside.jump(4000);
        render(&mut inside, 400);
        inside.fade_voices();
        render(&mut inside, (PICKUP_FADE * SR as f32) as usize + 2);
        assert_eq!(inside.active_voices(), 0);
    }

    #[test]
    fn jump_skips_finished_notes_and_replaces_sounding_ones() {
        let json = program(HELD, CLICK);
        let mut engine = Engine::from_json(&json, SR).unwrap();
        render(&mut engine, 2000);
        assert_eq!(engine.active_voices(), 1);
        // Past the held note's release, before the one-shot: nothing sounds.
        engine.jump(13000);
        assert_eq!(engine.active_voices(), 0);
        // Inside the 16-sample recording, and then past its end.
        engine.jump(14008);
        assert_eq!(engine.active_voices(), 1);
        engine.jump(14020);
        assert_eq!(engine.active_voices(), 0);
        // Back into the held note: exactly one voice, not one per jump.
        engine.jump(800);
        engine.jump(1600);
        assert_eq!(engine.active_voices(), 1);
        unsafe {
            let handle = music_new();
            assert_eq!(music_load(handle, json.as_ptr(), json.len(), SR), 0);
            music_jump(handle, 4000.0);
            assert_eq!(music_position(handle), 0.5);
            assert_eq!(music_active_voices(handle), 1);
            music_destroy(handle);
        }
    }

    #[test]
    fn handover_neither_drops_nor_duplicates_notes() {
        let json = program(NOTES, CLICK);
        let mut reference = Engine::from_json(&json, SR).unwrap();
        let expected = render(&mut reference, 24000);
        // Swap at 0.5 s: the old engine finishes its first note; the new engine starts the rest.
        let boundary = 4000u64;
        let mut old = Engine::from_json(&json, SR).unwrap();
        let mut head = render(&mut old, boundary as usize);
        old.cut(boundary);
        let mut new = Engine::from_json_sharing(&program(NOTES, ""), SR, &old).unwrap();
        new.seek(boundary, boundary);
        let tail_old = render(&mut old, 20000);
        let tail_new = render(&mut new, 20000);
        for (i, (a, b)) in tail_old.iter().zip(&tail_new).enumerate() {
            head.push(a + b);
            // Notes after the boundary come only from the replacement engine.
            if i >= 2 * 4000 {
                assert!(a.abs() < 2e-3, "old engine still sounding at {i}: {a}");
            }
        }
        assert!(tail_new[..2 * 3900].iter().all(|v| v.abs() < 1e-6));
        let peak = expected.iter().fold(0f32, |m, v| m.max(v.abs()));
        let error = expected
            .iter()
            .zip(&head)
            .fold(0f32, |m, (a, b)| m.max((a - b).abs()));
        assert!(peak > 0.01, "reference is silent");
        // Only the soft output saturation is non-linear; the split must match the single render.
        assert!(error < peak * 0.02, "error {error}, peak {peak}");
        assert_eq!(old.active_voices(), 0);
    }

    #[test]
    fn live_loads_share_samples_with_the_running_engine() {
        let without = program(NOTES, "");
        assert!(Engine::from_json(&without, SR)
            .err()
            .unwrap()
            .contains("Missing sample"));
        let running = Engine::from_json(&program(NOTES, CLICK), SR).unwrap();
        let mut live = Engine::from_json_sharing(&without, SR, &running).unwrap();
        live.seek(12000, 12000);
        let out = render(&mut live, 800);
        assert!(
            out.iter().any(|v| v.abs() > 1e-3),
            "shared sample is silent"
        );
    }

    #[test]
    fn recordings_staged_beside_the_json_render_like_inline_ones() {
        unsafe fn render(handle: *mut MusicHandle) -> Vec<f32> {
            (0..4)
                .flat_map(|_| std::slice::from_raw_parts(music_render(handle, 4096), 8192).to_vec())
                .collect()
        }
        unsafe {
            let json = program(NOTES, CLICK);
            let inline = music_new();
            assert_eq!(music_load(inline, json.as_ptr(), json.len(), SR), 0);
            let bare = program(NOTES, "");
            let staged = music_new();
            assert_eq!(music_load(staged, bare.as_ptr(), bare.len(), SR), -1);
            let click = [
                0.5f32, 0.4, 0.3, 0.2, 0.1, 0.0, -0.1, -0.2, -0.3, -0.4, -0.5, -0.4, -0.3, -0.2,
                -0.1, 0.0,
            ];
            // A spare leading byte leaves the values unaligned, as a byte-oriented host may.
            let mut bytes = vec![0u8];
            bytes.extend(click.iter().flat_map(|v| v.to_ne_bytes()));
            let left = bytes.as_ptr().add(1).cast::<f32>();
            let none = std::ptr::null();
            let id = "click";
            let too_long = MAX_SAMPLE_FRAMES + 1;
            assert_eq!(
                music_sample(staged, id.as_ptr(), 5, 8000.0, left, none, too_long),
                -1
            );
            assert_eq!(
                music_sample(staged, id.as_ptr(), 5, 8000.0, left, none, click.len()),
                0
            );
            assert_eq!(music_load(staged, bare.as_ptr(), bare.len(), SR), 0);
            let expected = render(inline);
            assert!(expected[2 * 12000..].iter().any(|v| v.abs() > 1e-3));
            assert_eq!(render(staged), expected);
            // The load consumed the recording: a reload has to stage it again.
            assert_eq!(music_load(staged, bare.as_ptr(), bare.len(), SR), -1);
            music_destroy(inline);
            music_destroy(staged);
        }
    }

    #[test]
    fn wav_files_decode_to_the_channels_they_hold() {
        let frames: [[i16; 2]; 3] = [[0, 0], [16384, -16384], [-32768, 32767]];
        let mut file = b"RIFF\0\0\0\0WAVEfmt ".to_vec();
        file.extend(16u32.to_le_bytes());
        for field in [1u16, 2] {
            file.extend(field.to_le_bytes());
        }
        file.extend(24000u32.to_le_bytes());
        file.extend(96000u32.to_le_bytes());
        for field in [4u16, 16] {
            file.extend(field.to_le_bytes());
        }
        file.extend(b"data");
        file.extend(12u32.to_le_bytes());
        file.extend(frames.iter().flatten().flat_map(|v| v.to_le_bytes()));
        let sample = Sample::from_wav(&file).unwrap();
        assert_eq!(sample.sample_rate, 24000.0);
        assert_eq!(sample.data, [0.0, 0.5, -1.0]);
        assert_eq!(sample.right.unwrap(), [0.0, -0.5, 32767.0 / 32768.0]);
        assert!(Sample::from_wav(&file[..file.len() - 1]).is_err());
        file[20] = 3; // not PCM
        assert!(Sample::from_wav(&file).is_err());
    }

    #[test]
    fn c_abi_live_reload_seeks_and_cuts() {
        unsafe {
            let json = program(NOTES, CLICK);
            let old = music_new();
            assert_eq!(music_load(old, json.as_ptr(), json.len(), SR), 0);
            let live = program(NOTES, "");
            let new = music_new();
            assert_eq!(music_load_live(new, old, live.as_ptr(), live.len(), SR), 0);
            assert_eq!(music_load_live(new, new, live.as_ptr(), live.len(), SR), -1);
            music_seek(new, 8000.0, 8000.0);
            assert_eq!(music_position(new), 1.0);
            music_cut(old, 0.0);
            music_render(old, 512);
            assert_eq!(music_active_voices(old), 0);
            music_render(new, 64);
            assert_eq!(music_active_voices(new), 1);
            music_destroy(old);
            music_destroy(new);
        }
    }

    #[test]
    fn shared_convolution_rooms_render_identically() {
        let json = program(NOTES, CLICK).replace(
            r#""slice":[0,1]}"#,
            r#""slice":[0,1],"convolution":{"mode":"convolution","size":0.4,"fade":0.05,
              "lowpass":6000,"damping":900,"preDelay":0.002,"seed":3}}"#,
        );
        let mut running = Engine::from_json(&json, SR).unwrap();
        render(&mut running, 3000); // the template's own state must not leak into the copy
        let mut fresh = Engine::from_json(&json, SR).unwrap();
        let mut shared = Engine::from_json_sharing(
            &program(NOTES, "").replace(
                r#""slice":[0,1]}"#,
                r#""slice":[0,1],"convolution":{"mode":"convolution","size":0.4,"fade":0.05,
              "lowpass":6000,"damping":900,"preDelay":0.002,"seed":3}}"#,
            ),
            SR,
            &running,
        )
        .unwrap();
        assert_eq!(render(&mut fresh, 20000), render(&mut shared, 20000));
    }

    /// Timing probe for audio-thread live loads: `MUSIC_LIVE_PROBE=program.json cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn live_load_timing_probe() {
        let path = std::env::var("MUSIC_LIVE_PROBE").expect("MUSIC_LIVE_PROBE");
        let json = std::fs::read_to_string(path).unwrap();
        let running = Engine::from_json(&json, 48000.0).unwrap();
        let mut value: serde_json::Value = serde_json::from_str(&json).unwrap();
        value.as_object_mut().unwrap().remove("samples");
        let live = value.to_string();
        for _ in 0..3 {
            let start = std::time::Instant::now();
            let _ = Engine::from_json_sharing(&live, 48000.0, &running).unwrap();
            eprintln!("live load {:?}", start.elapsed());
        }
    }
}
