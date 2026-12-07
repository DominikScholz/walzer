//! Signal-processing building blocks shared by the score engines. Everything here is
//! allocation-free once constructed and uses only basic floating-point arithmetic, so native
//! and WebAssembly builds produce the same samples.
pub mod bytebeat;
pub mod convolution;
pub mod env;
pub mod filter;
pub mod fx;
pub mod osc;
pub mod vowel;
pub mod zzfx;

pub const TAU: f32 = std::f32::consts::TAU;

/// xorshift32: the engine's only random number generator. `state` must not be 0.
#[inline]
pub fn next_u32(state: &mut u32) -> u32 {
    let mut x = *state;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    *state = x;
    x
}
/// Uniform in −1..1.
#[inline]
pub fn bipolar(state: &mut u32) -> f32 {
    (next_u32(state) as f64 / u32::MAX as f64 * 2.0 - 1.0) as f32
}
/// Uniform in 0..1.
#[inline]
pub fn unipolar(state: &mut u32) -> f32 {
    (next_u32(state) >> 8) as f32 / (1u32 << 24) as f32
}
/// Mixes two words into a well-spread, non-zero seed.
pub fn hash(a: u32, b: u32) -> u32 {
    let mut h = a ^ b.wrapping_mul(0x9e37_79b9);
    h ^= h >> 16;
    h = h.wrapping_mul(0x85eb_ca6b);
    h ^= h >> 13;
    h = h.wrapping_mul(0xc2b2_ae35);
    h ^= h >> 16;
    h.max(1)
}
pub fn midi_to_hz(note: f32) -> f32 {
    440.0 * ((note - 69.0) / 12.0).exp2()
}
pub fn hz_to_midi(hz: f32) -> f32 {
    69.0 + 12.0 * (hz.max(1e-3) / 440.0).log2()
}
/// sin(2π·x) for x in turns, from a polynomial: identical on every platform, error < 4e-6.
#[inline]
pub fn sin_turns(x: f32) -> f32 {
    let mut x = fract(x);
    if x > 0.5 {
        x -= 1.0;
    }
    if x > 0.25 {
        x = 0.5 - x;
    } else if x < -0.25 {
        x = -0.5 - x;
    }
    let z = x * TAU;
    let z2 = z * z;
    z * (1.0
        + z2 * (-1.0 / 6.0 + z2 * (1.0 / 120.0 + z2 * (-1.0 / 5040.0 + z2 * (1.0 / 362_880.0)))))
}
#[inline]
pub fn cos_turns(x: f32) -> f32 {
    sin_turns(x + 0.25)
}
/// x − ⌊x⌋ in 0..1, without a call into the math library.
#[inline]
pub fn fract(x: f32) -> f32 {
    if x.is_nan() || x.abs() >= 8_388_608.0 {
        return 0.0;
    }
    let f = x - (x as i32) as f32;
    let f = if f < 0.0 { f + 1.0 } else { f };
    if f >= 1.0 {
        0.0
    } else {
        f
    }
}
/// A phase advanced by less than one turn, back into 0..1.
#[inline]
pub fn wrap(x: f32) -> f32 {
    if x >= 1.0 {
        if x < 2.0 {
            x - 1.0
        } else {
            fract(x)
        }
    } else if x < 0.0 {
        if x >= -1.0 {
            let y = x + 1.0;
            if y >= 1.0 {
                0.0
            } else {
                y
            }
        } else {
            fract(x)
        }
    } else {
        x
    }
}
/// Smoothstep of x in 0..1.
pub fn smoothstep(x: f32) -> f32 {
    let x = x.clamp(0.0, 1.0);
    x * x * (3.0 - 2.0 * x)
}

/// Waveforms of the low-frequency oscillators (tremolo, filter, wavetable and pulse-width
/// LFOs), by index: 0 sine, 1 triangle, 2 square, 3 saw (rising), 4 ramp (falling),
/// 5 sample and hold.
#[derive(Clone, Copy, Default)]
pub struct Lfo {
    pub phase: f32,
    pub step: f32,
    pub shape: u8,
    /// 0.5 is symmetric; lower values make the rising half shorter.
    pub skew: f32,
    held: f32,
    seed: u32,
}
impl Lfo {
    pub fn new(rate: f32, sample_rate: f32, shape: u8, skew: f32, phase: f32, seed: u32) -> Self {
        Self {
            phase: fract(phase),
            step: rate / sample_rate,
            shape,
            skew: skew.clamp(0.001, 0.999),
            held: 0.0,
            seed: seed.max(1),
        }
    }
    /// Advance `frames` frames without producing output.
    pub fn skip(&mut self, frames: u64) {
        self.phase = fract(self.phase + (self.step as f64 * frames as f64).fract() as f32);
    }
    /// The current value in −1..1, then advance one frame.
    #[inline]
    pub fn tick(&mut self) -> f32 {
        let p = self.phase;
        // Skew moves the midpoint of the cycle.
        let q = if p < self.skew {
            0.5 * p / self.skew
        } else {
            0.5 + 0.5 * (p - self.skew) / (1.0 - self.skew)
        };
        let value = match self.shape {
            1 => 1.0 - 4.0 * (q - 0.25 - (q - 0.25).round()).abs(),
            2 => {
                if q < 0.5 {
                    1.0
                } else {
                    -1.0
                }
            }
            3 => 2.0 * q - 1.0,
            4 => 1.0 - 2.0 * q,
            5 => self.held,
            _ => sin_turns(q),
        };
        let next = p + self.step;
        if next >= 1.0 {
            self.held = bipolar(&mut self.seed);
        }
        self.phase = wrap(next);
        value
    }
}
