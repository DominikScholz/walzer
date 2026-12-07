//! Filters: a trapezoidal state-variable filter (low/band/high-pass from one structure), a
//! four-pole zero-delay-feedback ladder, RBJ biquads and a Hilbert transformer.
use std::f32::consts::PI;

/// Coefficients of a trapezoidal-integrator state-variable filter. Its low- and high-pass
/// responses equal the bilinear-transformed analog two-pole filter (the RBJ biquad) of the
/// same frequency and Q; its band-pass, scaled by `k`, peaks at 0 dB.
#[derive(Clone, Copy, Debug, Default)]
pub struct SvfCoef {
    a1: f32,
    a2: f32,
    a3: f32,
    pub k: f32,
}
/// `tan(π·hz/sr)` with the frequency kept below Nyquist.
#[inline]
pub fn prewarp(hz: f32, sr: f32) -> f32 {
    (PI * (hz / sr).clamp(1e-6, 0.49)).tan()
}
impl SvfCoef {
    pub fn new(hz: f32, q: f32, sr: f32) -> Self {
        Self::from_g(prewarp(hz, sr), q)
    }
    #[inline]
    pub fn from_g(g: f32, q: f32) -> Self {
        let k = 1.0 / q.max(0.01);
        let a1 = 1.0 / (1.0 + g * (g + k));
        let a2 = g * a1;
        Self {
            a1,
            a2,
            a3: g * a2,
            k,
        }
    }
}
#[derive(Clone, Copy, Debug, Default)]
pub struct Svf {
    ic1: f32,
    ic2: f32,
}
impl Svf {
    /// One frame: (low, band, high).
    #[inline]
    pub fn tick(&mut self, c: &SvfCoef, x: f32) -> (f32, f32, f32) {
        let v3 = x - self.ic2;
        let v1 = c.a1 * self.ic1 + c.a2 * v3;
        let v2 = self.ic2 + c.a2 * self.ic1 + c.a3 * v3;
        self.ic1 = 2.0 * v1 - self.ic1;
        self.ic2 = 2.0 * v2 - self.ic2;
        (v2, v1, x - c.k * v1 - v2)
    }
    #[inline]
    pub fn low(&mut self, c: &SvfCoef, x: f32) -> f32 {
        self.tick(c, x).0
    }
    #[inline]
    pub fn high(&mut self, c: &SvfCoef, x: f32) -> f32 {
        self.tick(c, x).2
    }
    /// Band-pass with unity gain at the center.
    #[inline]
    pub fn band(&mut self, c: &SvfCoef, x: f32) -> f32 {
        c.k * self.tick(c, x).1
    }
}

/// Four one-pole low-passes in a loop with resonance feedback, solved without a unit delay.
/// `drive` saturates the input stage.
#[derive(Clone, Copy, Debug, Default)]
pub struct Ladder {
    s: [f32; 4],
}
#[derive(Clone, Copy, Debug, Default)]
pub struct LadderCoef {
    big_g: f32,
    beta: f32,
    /// Feedback 0..4 (4 self-oscillates).
    pub k: f32,
}
impl LadderCoef {
    pub fn from_g(g: f32, resonance: f32) -> Self {
        Self {
            big_g: g / (1.0 + g),
            beta: 1.0 / (1.0 + g),
            // Q 0–50 onto a feedback that approaches but never reaches self-oscillation.
            k: 3.95 * (1.0 - (-resonance.max(0.0) / 8.0).exp()),
        }
    }
}
impl Ladder {
    #[inline]
    pub fn tick(&mut self, c: &LadderCoef, x: f32, drive: f32) -> f32 {
        let g = c.big_g;
        let g2 = g * g;
        let sigma = c.beta * (g2 * g * self.s[0] + g2 * self.s[1] + g * self.s[2] + self.s[3]);
        let y4 = (g2 * g2 * x + sigma) / (1.0 + c.k * g2 * g2);
        let mut u = x - c.k * y4;
        if drive > 0.0 {
            let d = 1.0 + drive;
            u = (u * d).tanh() / d.tanh().max(1e-6);
        }
        for s in &mut self.s {
            let v = (u - *s) * g;
            let y = v + *s;
            *s = y + v;
            u = y;
        }
        // Resonance thins the low end; this restores roughly the passband level.
        u * (1.0 + 0.5 * c.k)
    }
}

/// Direct-form-II-transposed biquad with RBJ cookbook designs.
#[derive(Clone, Copy, Debug, Default)]
pub struct Biquad {
    b: [f32; 3],
    a: [f32; 2],
    z: [f32; 2],
}
impl Biquad {
    fn from(b: [f64; 3], a: [f64; 3]) -> Self {
        Self {
            b: [
                (b[0] / a[0]) as f32,
                (b[1] / a[0]) as f32,
                (b[2] / a[0]) as f32,
            ],
            a: [(a[1] / a[0]) as f32, (a[2] / a[0]) as f32],
            z: [0.0; 2],
        }
    }
    fn omega(hz: f32, sr: f32) -> (f64, f64) {
        let w = std::f64::consts::TAU * (hz as f64 / sr as f64).clamp(1e-6, 0.49);
        (w.cos(), w.sin())
    }
    pub fn lowpass(hz: f32, q: f32, sr: f32) -> Self {
        let (c, s) = Self::omega(hz, sr);
        let alpha = s / (2.0 * q.max(0.01) as f64);
        Self::from(
            [(1.0 - c) / 2.0, 1.0 - c, (1.0 - c) / 2.0],
            [1.0 + alpha, -2.0 * c, 1.0 - alpha],
        )
    }
    pub fn highpass(hz: f32, q: f32, sr: f32) -> Self {
        let (c, s) = Self::omega(hz, sr);
        let alpha = s / (2.0 * q.max(0.01) as f64);
        Self::from(
            [(1.0 + c) / 2.0, -(1.0 + c), (1.0 + c) / 2.0],
            [1.0 + alpha, -2.0 * c, 1.0 - alpha],
        )
    }
    /// Band-pass with a 0 dB peak.
    pub fn bandpass(hz: f32, q: f32, sr: f32) -> Self {
        let (c, s) = Self::omega(hz, sr);
        let alpha = s / (2.0 * q.max(0.01) as f64);
        Self::from([alpha, 0.0, -alpha], [1.0 + alpha, -2.0 * c, 1.0 - alpha])
    }
    /// Keep the coefficients, clear the state.
    pub fn reset(&mut self) {
        self.z = [0.0; 2];
    }
    #[inline]
    pub fn tick(&mut self, x: f32) -> f32 {
        let y = self.b[0] * x + self.z[0];
        self.z[0] = self.b[1] * x - self.a[0] * y + self.z[1];
        self.z[1] = self.b[2] * x - self.a[1] * y;
        y
    }
}

/// One-pole low-pass, `coef` = e^(−2π·hz/sr).
#[derive(Clone, Copy, Debug, Default)]
pub struct OnePole {
    pub y: f32,
}
impl OnePole {
    pub fn coef(hz: f32, sr: f32) -> f32 {
        (-std::f32::consts::TAU * hz / sr).exp()
    }
    #[inline]
    pub fn low(&mut self, coef: f32, x: f32) -> f32 {
        self.y = x + coef * (self.y - x);
        self.y
    }
}

/// Two chains of all-pass sections whose outputs stay close to 90° apart from about 20 Hz to
/// 20 kHz (at 44.1 kHz): the analytic signal for frequency shifting.
#[derive(Clone, Copy, Debug, Default)]
pub struct Hilbert {
    x: [[f32; 2]; 8],
    y: [[f32; 2]; 8],
    delayed: f32,
}
const HILBERT: [f32; 8] = [
    0.692_387_8,
    0.936_065_4,
    0.988_229_5,
    0.998_748_8,
    0.402_192_1,
    0.856_171_1,
    0.972_290_9,
    0.995_288_5,
];
impl Hilbert {
    /// (in-phase, quadrature) for one input frame.
    #[inline]
    pub fn tick(&mut self, input: f32) -> (f32, f32) {
        let mut outs = [input; 2];
        for (chain, out) in outs.iter_mut().enumerate() {
            let mut x = input;
            for stage in 0..4 {
                let i = chain * 4 + stage;
                let a2 = HILBERT[i] * HILBERT[i];
                let y = a2 * (x + self.y[i][1]) - self.x[i][1];
                self.x[i] = [x, self.x[i][0]];
                self.y[i] = [y, self.y[i][0]];
                x = y;
            }
            *out = x;
        }
        let real = self.delayed;
        self.delayed = outs[0];
        (real, outs[1])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn gain_at(hz: f32, mut f: impl FnMut(f32) -> f32) -> f32 {
        let sr = 48000.0;
        let mut peak = 0f32;
        for i in 0..48000 {
            let y = f((i as f32 * std::f32::consts::TAU * hz / sr).sin());
            if i > 24000 {
                peak = peak.max(y.abs());
            }
        }
        peak
    }
    #[test]
    fn svf_responses_match_their_names() {
        let c = SvfCoef::new(1000.0, 0.707, 48000.0);
        let (mut a, mut b) = (Svf::default(), Svf::default());
        assert!(gain_at(100.0, |x| a.low(&c, x)) > 0.98);
        assert!(gain_at(10000.0, |x| b.low(&c, x)) < 0.02);
        let (mut a, mut b) = (Svf::default(), Svf::default());
        assert!(gain_at(100.0, |x| a.high(&c, x)) < 0.02);
        assert!(gain_at(10000.0, |x| b.high(&c, x)) > 0.98);
        let mut s = Svf::default();
        assert!((gain_at(1000.0, |x| s.band(&c, x)) - 1.0).abs() < 0.01);
        // Q raises the peak at the cutoff.
        let resonant = SvfCoef::new(1000.0, 8.0, 48000.0);
        let mut r = Svf::default();
        assert!(gain_at(1000.0, |x| r.low(&resonant, x)) > 7.0);
    }
    #[test]
    fn biquad_matches_svf() {
        let c = SvfCoef::new(700.0, 2.0, 48000.0);
        let mut q = Biquad::lowpass(700.0, 2.0, 48000.0);
        let mut s = Svf::default();
        for i in 0..2000 {
            let x = ((i * 7919) % 97) as f32 / 48.0 - 1.0;
            assert!((q.tick(x) - s.low(&c, x)).abs() < 1e-3);
        }
    }
    #[test]
    fn ladder_is_a_steep_low_pass() {
        let c = LadderCoef::from_g(prewarp(500.0, 48000.0), 0.0);
        let (mut a, mut b) = (Ladder::default(), Ladder::default());
        assert!(gain_at(50.0, |x| a.tick(&c, x, 0.0)) > 0.9);
        assert!(gain_at(4000.0, |x| b.tick(&c, x, 0.0)) < 0.001);
    }
    #[test]
    fn hilbert_outputs_are_in_quadrature() {
        for hz in [200.0, 1000.0, 5000.0] {
            let mut h = Hilbert::default();
            let (mut re, mut im, mut dot) = (0f32, 0f32, 0f32);
            for i in 0..48000 {
                let (a, b) = h.tick((i as f32 * std::f32::consts::TAU * hz / 48000.0).sin());
                if i > 4800 {
                    re += a * a;
                    im += b * b;
                    dot += a * b;
                }
            }
            assert!((re / im - 1.0).abs() < 0.02, "{hz}: {re} {im}");
            assert!((dot / (re * im).sqrt()).abs() < 0.03, "{hz}: correlation");
        }
    }
}
