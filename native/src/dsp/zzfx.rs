//! The sound generator for the `z_*` voices: a Rust port of the ZzFX sample generator
//! (https://github.com/KilledByAPixel/ZzFX), Copyright (c) 2019 Frank Force, MIT licence
//! (full text in THIRD_PARTY_NOTICES.txt). Changes for Walzer: restructured to render one
//! frame at a time (with `skip` to jump ahead), noise and randomness drawn from a seeded
//! generator, an added square shape (5), and ZzFX's filter parameter left out.
use super::{bipolar, TAU};

/// The ZzFX parameters in the order of a `zzfx` array.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ZzfxParams {
    pub volume: f32,
    pub randomness: f32,
    pub frequency: f32,
    pub attack: f32,
    pub sustain: f32,
    pub release: f32,
    /// 0 sine, 1 triangle, 2 saw, 3 tan, 4 noise; 5 square (Walzer).
    pub shape: f32,
    pub shape_curve: f32,
    pub slide: f32,
    pub delta_slide: f32,
    pub pitch_jump: f32,
    pub pitch_jump_time: f32,
    pub repeat_time: f32,
    pub noise: f32,
    pub modulation: f32,
    pub bit_crush: f32,
    pub delay: f32,
    pub sustain_volume: f32,
    pub decay: f32,
    pub tremolo: f32,
}
impl Default for ZzfxParams {
    fn default() -> Self {
        Self {
            volume: 1.0,
            randomness: 0.05,
            frequency: 220.0,
            attack: 0.0,
            sustain: 0.0,
            release: 0.1,
            shape: 0.0,
            shape_curve: 1.0,
            slide: 0.0,
            delta_slide: 0.0,
            pitch_jump: 0.0,
            pitch_jump_time: 0.0,
            repeat_time: 0.0,
            noise: 0.0,
            modulation: 0.0,
            bit_crush: 0.0,
            delay: 0.0,
            sustain_volume: 1.0,
            decay: 0.0,
            tremolo: 0.0,
        }
    }
}
impl ZzfxParams {
    /// Fill from a `zzfx` array (missing trailing entries keep their defaults; a 21st,
    /// ZzFX's filter, is not supported and ignored).
    pub fn from_array(values: &[f32]) -> Self {
        let mut p = Self::default();
        let fields: [&mut f32; 20] = [
            &mut p.volume,
            &mut p.randomness,
            &mut p.frequency,
            &mut p.attack,
            &mut p.sustain,
            &mut p.release,
            &mut p.shape,
            &mut p.shape_curve,
            &mut p.slide,
            &mut p.delta_slide,
            &mut p.pitch_jump,
            &mut p.pitch_jump_time,
            &mut p.repeat_time,
            &mut p.noise,
            &mut p.modulation,
            &mut p.bit_crush,
            &mut p.delay,
            &mut p.sustain_volume,
            &mut p.decay,
            &mut p.tremolo,
        ];
        for (field, value) in fields.into_iter().zip(values) {
            *field = *value;
        }
        p
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Zzfx {
    i: u32,
    length: u32,
    attack: f32,
    decay: f32,
    sustain: f32,
    release: f32,
    delay: u32,
    sustain_volume: f32,
    volume: f32,
    shape: u8,
    curve: f32,
    tremolo: f32,
    noise: f32,
    phase: f64,
    frequency: f64,
    start_frequency: f64,
    slide: f64,
    start_slide: f64,
    delta_slide: f64,
    modulation: f64,
    jump: f64,
    jump_time: f32,
    jump_count: u32,
    repeat: u32,
    repeat_count: u32,
    crush: u32,
    crush_count: u32,
    held: f32,
}
impl Zzfx {
    pub fn new(p: &ZzfxParams, sr: f32, seed: &mut u32) -> Self {
        let sr64 = sr as f64;
        let tau = TAU as f64;
        let attack = (p.attack.max(0.0) * sr + 9.0).max(1.0);
        let decay = p.decay.max(0.0) * sr;
        let sustain = p.sustain.max(0.0) * sr;
        let release = p.release.max(0.0) * sr;
        let delay = (p.delay.max(0.0) * sr) as u32;
        let random = bipolar(seed) as f64;
        let frequency =
            p.frequency.max(0.0) as f64 * (1.0 + p.randomness as f64 * random) * tau / sr64;
        let slide = p.slide as f64 * 500.0 * tau / (sr64 * sr64);
        Self {
            i: 0,
            length: (attack + decay + sustain + release) as u32 + delay,
            attack,
            decay,
            sustain,
            release,
            delay,
            sustain_volume: p.sustain_volume,
            volume: p.volume,
            shape: p.shape.max(0.0) as u8,
            curve: p.shape_curve,
            tremolo: p.tremolo,
            noise: p.noise,
            phase: 0.0,
            frequency,
            start_frequency: frequency,
            slide,
            start_slide: slide,
            delta_slide: p.delta_slide as f64 * 500.0 * tau / (sr64 * sr64 * sr64),
            modulation: p.modulation as f64 * tau / sr64,
            jump: p.pitch_jump as f64 * tau / sr64,
            jump_time: p.pitch_jump_time.max(0.0) * sr,
            jump_count: 1,
            repeat: (p.repeat_time.max(0.0) * sr) as u32,
            repeat_count: 0,
            crush: (p.bit_crush.max(0.0) * 100.0 * sr / 44100.0) as u32,
            crush_count: 0,
            held: 0.0,
        }
    }
    /// Advance `frames` frames at once: the envelope position and the pitch slide move on;
    /// the phase, repeats and pitch jumps are not replayed.
    pub fn skip(&mut self, frames: u64) {
        let n = frames.min(u32::MAX as u64) as f64;
        self.frequency += self.slide * n + self.delta_slide * n * (n + 1.0) / 2.0;
        self.slide += self.delta_slide * n;
        self.i = self.i.saturating_add(n as u32);
        self.crush_count = self.crush_count.wrapping_add(n as u32);
    }
    /// Frames until the sound ends.
    pub fn length(&self) -> u32 {
        self.length
    }
    pub fn done(&self) -> bool {
        self.i >= self.length
    }
    fn envelope(&self) -> f32 {
        let i = self.i as f32;
        let (a, d, s) = (self.attack, self.decay, self.sustain);
        let end = (self.length - self.delay) as f32;
        if i < a {
            i / a
        } else if i < a + d {
            1.0 - (i - a) / d * (1.0 - self.sustain_volume)
        } else if i < a + d + s {
            self.sustain_volume
        } else if i < end {
            (end - i) / self.release.max(1.0) * self.sustain_volume
        } else {
            0.0
        }
    }
    fn wave(&self) -> f32 {
        let t = self.phase;
        let tau = TAU as f64;
        (match self.shape {
            1 => 1.0 - 4.0 * ((t / tau).round() - t / tau).abs(),
            2 => 1.0 - ((2.0 * t / tau % 2.0) + 2.0) % 2.0,
            3 => t.tan().clamp(-1.0, 1.0),
            4 => ((t % tau).powi(3)).sin(),
            5 => {
                if t.sin() >= 0.0 {
                    1.0
                } else {
                    -1.0
                }
            }
            _ => t.sin(),
        }) as f32
    }
    /// One frame. `memory` (at least `delay` + 1 values) holds earlier output for the echo.
    #[inline]
    pub fn tick(&mut self, memory: &mut [f32], seed: &mut u32) -> f32 {
        if self.done() {
            return 0.0;
        }
        self.crush_count += 1;
        if self.crush <= 1 || self.crush_count.is_multiple_of(self.crush) {
            let w = self.wave();
            let mut s = w.signum() * w.abs().powf(self.curve);
            if self.repeat > 0 {
                s *= 1.0 - self.tremolo
                    + self.tremolo * (TAU * self.i as f32 / self.repeat as f32).sin();
            }
            self.held = s * self.volume * self.envelope();
        }
        let mut s = self.held;
        if self.delay > 0 && !memory.is_empty() {
            let n = memory.len();
            let echo = if self.i < self.delay {
                0.0
            } else {
                let fade = if self.i < self.length - self.delay {
                    1.0
                } else {
                    (self.length - self.i) as f32 / self.delay as f32
                };
                fade * memory[(self.i - self.delay) as usize % n]
            };
            s = s / 2.0 + echo / 2.0;
            memory[self.i as usize % n] = s;
        }
        // Advance the pitch.
        self.slide += self.delta_slide;
        self.frequency += self.slide;
        let f = self.frequency * (self.modulation * self.i as f64).cos();
        let wobble = if self.noise != 0.0 {
            self.noise as f64 * bipolar(seed) as f64
        } else {
            0.0
        };
        self.phase += f * (1.0 - wobble);
        if self.jump_count > 0 {
            self.jump_count += 1;
            if self.jump_count as f32 > self.jump_time {
                self.frequency += self.jump;
                self.start_frequency += self.jump;
                self.jump_count = 0;
            }
        }
        if self.repeat > 0 {
            self.repeat_count += 1;
            if self.repeat_count.is_multiple_of(self.repeat) {
                self.frequency = self.start_frequency;
                self.slide = self.start_slide;
                self.jump_count = self.jump_count.max(1);
            }
        }
        self.i += 1;
        s
    }
}
