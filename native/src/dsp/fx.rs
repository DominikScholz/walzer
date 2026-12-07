//! Per-voice effects: waveshapers, bit and rate reduction, zero-crossing effects, dynamics and
//! modulation. Delay-based effects work on a slice of the voice's preallocated memory.
use super::{sin_turns, unipolar};

/// Waveshaping curves of `distort`, by `distorttype` index.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Curve {
    #[default]
    SCurve,
    Soft,
    Hard,
    Cubic,
    Diode,
    Asym,
    Fold,
    SineFold,
    Chebyshev,
}
impl Curve {
    pub const NAMES: [&'static str; 9] = [
        "scurve",
        "soft",
        "hard",
        "cubic",
        "diode",
        "asym",
        "fold",
        "sinefold",
        "chebyshev",
    ];
    pub fn from_index(i: usize) -> Self {
        [
            Self::SCurve,
            Self::Soft,
            Self::Hard,
            Self::Cubic,
            Self::Diode,
            Self::Asym,
            Self::Fold,
            Self::SineFold,
            Self::Chebyshev,
        ][i.min(8)]
    }
}
/// Fold `x` back into −1..1 like a triangle wave.
#[inline]
fn fold(x: f32) -> f32 {
    let y = (x + 1.0) * 0.25;
    let y = y - y.floor();
    if y < 0.5 {
        4.0 * y - 1.0
    } else {
        3.0 - 4.0 * y
    }
}
/// `distort` with an amount ≥ 0 (0 passes the signal through).
#[inline]
pub fn distort(curve: Curve, amount: f32, x: f32) -> f32 {
    let g = 1.0 + amount;
    match curve {
        Curve::SCurve => {
            let k = amount.exp_m1();
            x * (1.0 + k) / (1.0 + k * x.abs())
        }
        Curve::Soft => (g * x).tanh(),
        Curve::Hard => (g * x).clamp(-1.0, 1.0),
        Curve::Cubic => {
            let z = (g * x).clamp(-1.0, 1.0);
            1.5 * z - 0.5 * z * z * z
        }
        Curve::Diode => {
            let z = g * x;
            if z > 0.0 {
                1.0 - (-z).exp()
            } else {
                0.25 * (z.exp() - 1.0)
            }
        }
        Curve::Asym => {
            let bias = 0.3 * amount.min(3.0) / 3.0;
            (g * x + bias).tanh() - bias.tanh()
        }
        Curve::Fold => fold(g * x),
        Curve::SineFold => sin_turns(0.25 * g * x),
        Curve::Chebyshev => {
            // cos(n·acos x) for a fractional order n, odd-symmetric so silence stays silent.
            let n = g;
            let z = x.clamp(-1.0, 1.0);
            let rest = (n * std::f32::consts::FRAC_PI_2).cos();
            0.5 * z.signum() * ((n * z.abs().acos()).cos() - rest)
        }
    }
}
/// The classic `shape` waveshaper: amount 0–1 (< 1), louder as it grows.
#[inline]
pub fn shape(amount: f32, x: f32) -> f32 {
    let a = amount.min(0.999);
    let k = 2.0 * a / (1.0 - a);
    (1.0 + k) * x / (1.0 + k * x.abs())
}
/// Quantize to steps of 2 / `levels` across −1..1, rounding to the nearest step (zero is a
/// step, so a signal smaller than half a step is silent, as in the reference).
#[inline]
pub fn crush(levels: f32, x: f32) -> f32 {
    let half = (levels * 0.5).max(0.5);
    (x * half).round() / half
}
/// Tube-like asymmetric saturation (`triode`).
#[inline]
pub fn triode(amount: f32, x: f32) -> f32 {
    let g = 1.0 + 4.0 * amount;
    let y = if x > 0.0 {
        (g * x).tanh()
    } else {
        g * x / (1.0 + g * 0.5 * x.abs())
    };
    y / g.sqrt().max(1.0)
}

/// Holds every `n`-th sample (`coarse`).
#[derive(Clone, Copy, Debug, Default)]
pub struct Coarse {
    held: f32,
    count: u32,
}
impl Coarse {
    #[inline]
    pub fn tick(&mut self, n: u32, x: f32) -> f32 {
        if self.count == 0 {
            self.held = x;
        }
        self.count += 1;
        if self.count >= n {
            self.count = 0;
        }
        self.held
    }
}

/// Silences some of the segments between zero crossings (`waveloss`): `percent` of them,
/// evenly spread (mode 1) or at random (mode 2).
#[derive(Clone, Copy, Debug, Default)]
pub struct Waveloss {
    previous: f32,
    segment: u32,
    muted: bool,
}
impl Waveloss {
    #[inline]
    pub fn tick(&mut self, percent: f32, random: bool, seed: &mut u32, x: f32) -> f32 {
        if (self.previous <= 0.0) != (x <= 0.0) {
            self.segment = self.segment.wrapping_add(1);
            let fraction = percent / 100.0;
            self.muted = if random {
                unipolar(seed) < fraction
            } else {
                // Mute when this segment crosses the next multiple of 1/fraction.
                let s = self.segment as f32;
                (s * fraction).floor() != ((s - 1.0) * fraction).floor()
            };
        }
        self.previous = x;
        if self.muted {
            0.0
        } else {
            x
        }
    }
}

/// Octave effects (`octer`, `octersub`, `octersubsub`): full-wave rectification for the octave
/// above, and flip-flops at the upward zero crossings for one and two octaves below.
#[derive(Clone, Copy, Debug, Default)]
pub struct Octer {
    previous: f32,
    flip: f32,
    flip2: f32,
    dc: f32,
    level: f32,
}
impl Octer {
    #[inline]
    pub fn tick(&mut self, up: f32, sub: f32, subsub: f32, x: f32) -> f32 {
        if self.flip == 0.0 {
            self.flip = 1.0;
            self.flip2 = 1.0;
        }
        if self.previous <= 0.0 && x > 0.0 {
            self.flip = -self.flip;
            if self.flip > 0.0 {
                self.flip2 = -self.flip2;
            }
        }
        self.previous = x;
        let rect = x.abs();
        // Remove the rectifier's DC with a slow follower.
        self.dc += (rect - self.dc) * 0.001;
        self.level += (rect - self.level) * 0.01;
        x + up * (rect - self.dc) * 2.0
            + sub * self.flip * self.level * 1.5
            + subsub * self.flip2 * self.level * 1.5
    }
}

/// Squeezes each fragment between upward zero crossings to `ratio` times its speed and
/// repeats it to fill the same time (`squiz`): the pitch rises while the length stays.
#[derive(Clone, Copy, Debug, Default)]
pub struct Squiz {
    write: usize,
    length: usize,
    read: f32,
    previous: f32,
}
impl Squiz {
    /// `memory` holds two halves: the fragment being recorded and the one being replayed.
    #[inline]
    pub fn tick(&mut self, memory: &mut [f32], ratio: f32, x: f32) -> f32 {
        let half = memory.len() / 2;
        if half < 2 {
            return x;
        }
        let crossing = self.previous <= 0.0 && x > 0.0;
        self.previous = x;
        if crossing || self.write >= half {
            // The fragment just recorded becomes the one replayed.
            memory.copy_within(..half, half);
            self.length = self.write.max(1);
            self.write = 0;
            self.read = 0.0;
        }
        memory[self.write] = x;
        self.write += 1;
        if self.length == 0 {
            return 0.0;
        }
        let i = self.read as usize % self.length;
        self.read += ratio;
        if self.read >= self.length as f32 {
            self.read -= self.length as f32;
        }
        memory[half + i]
    }
}

/// Peak compressor with a soft knee (`compressor` and friends).
#[derive(Clone, Copy, Debug, Default)]
pub struct Compressor {
    gain_db: f32,
}
#[derive(Clone, Copy, Debug, Default)]
pub struct CompressorSettings {
    pub threshold: f32,
    pub ratio: f32,
    pub knee: f32,
    pub attack: f32,
    pub release: f32,
}
impl CompressorSettings {
    pub fn new(threshold: f32, ratio: f32, knee: f32, attack: f32, release: f32, sr: f32) -> Self {
        Self {
            threshold,
            ratio: ratio.max(1.0),
            knee,
            attack: (-1.0 / (attack.max(1e-4) * sr)).exp(),
            release: (-1.0 / (release.max(1e-3) * sr)).exp(),
        }
    }
}
impl Compressor {
    /// The gain to apply for a frame whose peak level is `peak`.
    #[inline]
    pub fn gain(&mut self, s: &CompressorSettings, peak: f32) -> f32 {
        let over = 20.0 * peak.max(1e-9).log10() - s.threshold;
        let slope = 1.0 / s.ratio - 1.0;
        let target = if over <= -s.knee / 2.0 {
            0.0
        } else if s.knee > 0.0 && over < s.knee / 2.0 {
            slope * (over + s.knee / 2.0).powi(2) / (2.0 * s.knee)
        } else {
            slope * over
        };
        let c = if target < self.gain_db {
            s.attack
        } else {
            s.release
        };
        self.gain_db = target + (self.gain_db - target) * c;
        10f32.powf(self.gain_db / 20.0)
    }
}

/// Transient shaper: a fast and a slow envelope follower; their difference marks attacks.
#[derive(Clone, Copy, Debug, Default)]
pub struct Transient {
    fast: f32,
    slow: f32,
}
impl Transient {
    #[inline]
    pub fn tick(&mut self, attack: f32, sustain: f32, coefs: (f32, f32), x: f32) -> f32 {
        let level = x.abs();
        self.fast = level + coefs.0 * (self.fast - level);
        self.slow = level + coefs.1 * (self.slow - level);
        let edge = ((self.fast - self.slow) / (self.fast + 1e-6)).clamp(0.0, 1.0);
        let gain = 1.0 + attack * 2.0 * edge + sustain * (1.0 - edge);
        x * gain.max(0.0)
    }
}

/// Four first-order all-pass stages swept by an LFO (`phaser…`).
#[derive(Clone, Copy, Debug, Default)]
pub struct Phaser {
    x: [f32; 4],
    y: [f32; 4],
}
impl Phaser {
    /// `a` is the all-pass coefficient for the current sweep frequency.
    #[inline]
    pub fn tick(&mut self, a: f32, depth: f32, input: f32) -> f32 {
        let mut x = input;
        for i in 0..4 {
            let y = -a * x + self.x[i] + a * self.y[i];
            self.x[i] = x;
            self.y[i] = y;
            x = y;
        }
        (input + depth * x) / (1.0 + depth)
    }
    /// All-pass coefficient for a break frequency.
    pub fn coefficient(hz: f32, sr: f32) -> f32 {
        let t = (std::f32::consts::PI * (hz / sr).clamp(1e-5, 0.49)).tan();
        (1.0 - t) / (1.0 + t)
    }
}

/// Fractional read from a circular buffer: the value `delay` frames before `write`.
#[inline]
pub fn tap(memory: &[f32], write: usize, delay: f32) -> f32 {
    let n = memory.len();
    let d = delay.clamp(1.0, (n - 2) as f32);
    let back = d.floor() as usize;
    let frac = d - back as f32;
    let i0 = (write + n - back) % n;
    let i1 = (i0 + n - 1) % n;
    memory[i0] * (1.0 - frac) + memory[i1] * frac
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn crush_quantizes_to_steps_that_include_zero() {
        let mut values: Vec<i32> = (0..2000)
            .map(|i| (crush(8.0, i as f32 / 1000.0 - 1.0) * 1000.0).round() as i32)
            .collect();
        values.sort();
        values.dedup();
        // Steps of 0.25 from −1 to 1.
        assert_eq!(values, [-1000, -750, -500, -250, 0, 250, 500, 750, 1000]);
        // 2 bits: a quiet signal rounds to silence.
        assert_eq!(crush(4.0, 0.2), 0.0);
    }
    #[test]
    fn coarse_holds_samples() {
        let mut c = Coarse::default();
        let out: Vec<f32> = (0..9).map(|i| c.tick(3, i as f32)).collect();
        assert_eq!(out, [0.0, 0.0, 0.0, 3.0, 3.0, 3.0, 6.0, 6.0, 6.0]);
    }
    #[test]
    fn curves_pass_silence_and_stay_bounded() {
        for i in 0..9 {
            let c = Curve::from_index(i);
            assert!(distort(c, 3.0, 0.0).abs() < 1e-5, "{c:?}");
            for x in [-1.0, -0.3, 0.4, 1.0] {
                assert!(distort(c, 3.0, x).abs() <= 1.5, "{c:?}");
            }
        }
    }
}
