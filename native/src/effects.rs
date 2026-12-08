//! Portable convolution-room generation and stereo-linked master dynamics.
use serde::Deserialize;
use std::f64::consts::{PI, TAU};

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvolutionReverb {
    pub mode: String,
    pub size: f64,
    pub fade: f64,
    pub lowpass: f64,
    pub damping: f64,
    pub pre_delay: f64,
    pub seed: u32,
}
impl ConvolutionReverb {
    pub fn valid(&self) -> bool {
        self.mode == "convolution"
            && (0.1..=10.0).contains(&self.size)
            && (0.0..=5.0).contains(&self.fade)
            && (30.0..=20000.0).contains(&self.lowpass)
            && (30.0..=20000.0).contains(&self.damping)
            && (0.0..=1.0).contains(&self.pre_delay)
    }
}

const LEFT_SEED_DOMAIN: u64 = 0x243f_6a88_85a3_08d3;
const RIGHT_SEED_DOMAIN: u64 = 0x1319_8a2e_0370_7344;

/// SplitMix64 PRNG (Steele, Lea, Flood 2014; public domain).
struct SplitMix64 {
    state: u64,
}

impl SplitMix64 {
    fn new(seed: u64) -> Self {
        Self { state: seed }
    }

    fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    /// Uniform sample in `[0.0, 1.0)` using the top 53 bits for full `f64` precision.
    fn next_unit(&mut self) -> f64 {
        const SCALE: f64 = 1.0 / ((1_u64 << 53) as f64);
        (self.next_u64() >> 11) as f64 * SCALE
    }

    /// Triangular-distributed bipolar sample in `[-1.0, 1.0]`.
    fn next_triangular(&mut self) -> f64 {
        self.next_unit() - self.next_unit()
    }
}

/// Synthesizes a deterministic, stereo-decorrelated convolution reverb impulse response.
pub fn reverb_impulse(settings: &ConvolutionReverb, rate: f64) -> [Vec<f32>; 2] {
    let rate = if rate.is_finite() && rate > 0.0 {
        rate
    } else {
        48_000.0
    };
    let size = if settings.size.is_finite() {
        settings.size.max(1e-6)
    } else {
        1.8
    };
    let fade = if settings.fade.is_finite() {
        settings.fade.max(0.0)
    } else {
        0.0
    };
    let max_cutoff = (rate * 0.45).max(20.0);
    let lp = if settings.lowpass.is_finite() {
        settings.lowpass.clamp(20.0, max_cutoff)
    } else {
        max_cutoff
    };
    let damp = if settings.damping.is_finite() {
        settings.damping.clamp(20.0, max_cutoff)
    } else {
        max_cutoff
    };

    let frames = ((size * 1.25).max(fade + 0.05) * rate).round().max(1.0) as usize;
    let tail_out = (frames / 20).max(16).min(frames);
    let tail_start = frames - tail_out;
    let ln_1000 = 1000.0_f64.ln();
    let damp_ratio = damp / lp;

    let mut rng_l = SplitMix64::new(u64::from(settings.seed) ^ LEFT_SEED_DOMAIN);
    let mut rng_r = SplitMix64::new(u64::from(settings.seed) ^ RIGHT_SEED_DOMAIN);

    let mut s1_l = 0.0_f64;
    let mut s2_l = 0.0_f64;
    let mut s1_r = 0.0_f64;
    let mut s2_r = 0.0_f64;

    let mut left = Vec::with_capacity(frames);
    let mut right = Vec::with_capacity(frames);
    let mut energy = 0.0_f64;

    for i in 0..frames {
        let t = i as f64 / rate;

        let fade_in = if fade > 0.0 && t < fade {
            0.5 * (1.0 - (PI * t / fade).cos())
        } else {
            1.0
        };
        let decay = (-ln_1000 * t / size).exp();
        let tail = if frames > 1 && i >= tail_start {
            let pos = (i - tail_start) as f64 / (tail_out - 1) as f64;
            0.5 * (1.0 + (PI * pos).cos())
        } else {
            1.0
        };
        let env = fade_in * decay * tail;

        let mix = 1.0 - (-2.0 * t / size).exp();
        let cutoff = (lp * damp_ratio.powf(mix)).clamp(20.0, max_cutoff);
        let a = (-TAU * cutoff / rate).exp();
        let b = 1.0 - a;

        let x_l = rng_l.next_triangular();
        s1_l = b * x_l + a * s1_l;
        s2_l = b * s1_l + a * s2_l;

        let x_r = rng_r.next_triangular();
        s1_r = b * x_r + a * s1_r;
        s2_r = b * s1_r + a * s2_r;

        let out_l = (s2_l * env) as f32;
        let out_r = (s2_r * env) as f32;
        energy += f64::from(out_l) * f64::from(out_l) + f64::from(out_r) * f64::from(out_r);
        left.push(out_l);
        right.push(out_r);
    }

    let norm = (0.5 * energy).sqrt();
    let target = 0.32 * size.sqrt();
    if norm > 1e-12 && norm.is_finite() {
        let scale = target / norm;
        for sample in &mut left {
            *sample = (f64::from(*sample) * scale) as f32;
        }
        for sample in &mut right {
            *sample = (f64::from(*sample) * scale) as f32;
        }
    }

    [left, right]
}

#[derive(Clone, Deserialize)]
pub struct Compressor {
    pub threshold: f64,
    pub ratio: f64,
    pub knee: f64,
    pub attack: f64,
    pub release: f64,
    pub makeup: f64,
}
#[derive(Clone, Deserialize)]
pub struct MasterSettings {
    pub gain: f64,
    pub dc: f64,
    pub limiter: String,
    pub ceiling: f64,
    pub compressor: Option<Compressor>,
}
impl MasterSettings {
    pub fn valid(&self) -> bool {
        (0.0..=4.0).contains(&self.gain)
            && (0.0..=100.0).contains(&self.dc)
            && ["soft", "hard", "none"].contains(&self.limiter.as_str())
            && (-24.0..=0.0).contains(&self.ceiling)
            && self.compressor.as_ref().is_none_or(|c| {
                (-60.0..=0.0).contains(&c.threshold)
                    && (1.0..=20.0).contains(&c.ratio)
                    && (0.0..=40.0).contains(&c.knee)
                    && (0.0001..=1.0).contains(&c.attack)
                    && (0.001..=3.0).contains(&c.release)
                    && (-24.0..=24.0).contains(&c.makeup)
            })
    }
}
pub struct MasterProcessor {
    settings: MasterSettings,
    previous: [f64; 2],
    high: [f64; 2],
    gain_db: f64,
    dc: f64,
    attack: f64,
    release: f64,
    ceiling: f64,
    makeup: f64,
}
impl MasterProcessor {
    pub fn new(settings: MasterSettings, rate: f64) -> Self {
        Self {
            previous: [0.0; 2],
            high: [0.0; 2],
            gain_db: 0.0,
            dc: (-std::f64::consts::TAU * settings.dc / rate).exp(),
            attack: (-1.0 / (settings.compressor.as_ref().map_or(0.005, |c| c.attack) * rate))
                .exp(),
            release: (-1.0 / (settings.compressor.as_ref().map_or(0.05, |c| c.release) * rate))
                .exp(),
            ceiling: 10_f64.powf(settings.ceiling / 20.0),
            makeup: 10_f64.powf(settings.compressor.as_ref().map_or(0.0, |c| c.makeup) / 20.0),
            settings,
        }
    }
    pub fn tick(&mut self, input: [f32; 2]) -> [f32; 2] {
        let mut values = [
            f64::from(input[0]) * self.settings.gain,
            f64::from(input[1]) * self.settings.gain,
        ];
        if self.settings.dc > 0.0 {
            for (ch, value) in values.iter_mut().enumerate() {
                self.high[ch] = *value - self.previous[ch] + self.dc * self.high[ch];
                self.previous[ch] = *value;
                *value = self.high[ch];
            }
        }
        if let Some(c) = &self.settings.compressor {
            let over = 20.0 * values[0].abs().max(values[1].abs()).max(1e-12).log10() - c.threshold;
            let slope = 1.0 / c.ratio - 1.0;
            let target = if over <= -c.knee / 2.0 {
                0.0
            } else if c.knee > 0.0 && over < c.knee / 2.0 {
                slope * (over + c.knee / 2.0).powi(2) / (2.0 * c.knee)
            } else {
                slope * over
            };
            let coefficient = if target < self.gain_db {
                self.attack
            } else {
                self.release
            };
            self.gain_db = target + (self.gain_db - target) * coefficient;
            let gain = 10_f64.powf(self.gain_db / 20.0) * self.makeup;
            for value in &mut values {
                *value *= gain;
            }
        }
        for value in &mut values {
            *value = match self.settings.limiter.as_str() {
                "soft" => soft_limit(*value, self.ceiling),
                "hard" => value.clamp(-self.ceiling, self.ceiling),
                _ => *value,
            };
        }
        [values[0] as f32, values[1] as f32]
    }
}

/// Soft limiter: transparent below half the ceiling (−6 dB), then a tanh knee that meets
/// the ceiling smoothly, so ordinary levels pass unchanged and only peaks are rounded off.
#[inline]
pub fn soft_limit(value: f64, ceiling: f64) -> f64 {
    let knee = 0.5 * ceiling;
    let magnitude = value.abs();
    if magnitude <= knee {
        return value;
    }
    let room = ceiling - knee;
    value.signum() * (knee + room * ((magnitude - knee) / room).tanh())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn default_settings() -> ConvolutionReverb {
        ConvolutionReverb {
            mode: String::from("convolution"),
            size: 1.8,
            fade: 0.1,
            lowpass: 12_000.0,
            damping: 3_500.0,
            pre_delay: 0.0,
            seed: 42,
        }
    }

    fn rms(samples: &[f32]) -> f64 {
        if samples.is_empty() {
            return 0.0;
        }
        let sum_sq: f64 = samples
            .iter()
            .map(|&s| {
                let v = f64::from(s);
                v * v
            })
            .sum();
        (sum_sq / samples.len() as f64).sqrt()
    }

    fn hf_ratio(samples: &[f32]) -> f64 {
        let base = rms(samples);
        if samples.len() < 2 || base == 0.0 {
            return 0.0;
        }
        let diff_sq: f64 = samples
            .windows(2)
            .map(|w| {
                let d = f64::from(w[1]) - f64::from(w[0]);
                d * d
            })
            .sum();
        (diff_sq / (samples.len() - 1) as f64).sqrt() / base
    }

    fn per_channel_l2(ir: &[Vec<f32>; 2]) -> f64 {
        let energy: f64 = ir
            .iter()
            .flat_map(|ch| ch.iter())
            .map(|&s| {
                let v = f64::from(s);
                v * v
            })
            .sum();
        (0.5 * energy).sqrt()
    }

    fn pearson_corr(a: &[f32], b: &[f32]) -> f64 {
        let n = a.len().min(b.len()) as f64;
        let mean_a = a.iter().map(|&x| f64::from(x)).sum::<f64>() / n;
        let mean_b = b.iter().map(|&x| f64::from(x)).sum::<f64>() / n;
        let mut cov = 0.0;
        let mut var_a = 0.0;
        let mut var_b = 0.0;
        for (&x, &y) in a.iter().zip(b.iter()) {
            let dx = f64::from(x) - mean_a;
            let dy = f64::from(y) - mean_b;
            cov += dx * dy;
            var_a += dx * dx;
            var_b += dy * dy;
        }
        cov / (var_a * var_b).sqrt()
    }

    #[test]
    fn determinism() {
        let settings = default_settings();
        let first = reverb_impulse(&settings, 48_000.0);
        let second = reverb_impulse(&settings, 48_000.0);
        assert_eq!(first, second);
    }

    #[test]
    fn seed_sensitivity() {
        let mut s1 = default_settings();
        s1.seed = 1;
        let mut s2 = default_settings();
        s2.seed = 2;

        let ir1 = reverb_impulse(&s1, 48_000.0);
        let ir2 = reverb_impulse(&s2, 48_000.0);

        assert_eq!(ir1[0].len(), ir2[0].len());
        assert_ne!(ir1, ir2);
        assert!(pearson_corr(&ir1[0], &ir2[0]).abs() < 0.08);
    }

    #[test]
    fn stereo_decorrelation() {
        let mut settings = default_settings();
        settings.lowpass = 18_000.0;
        settings.damping = 18_000.0;
        let [left, right] = reverb_impulse(&settings, 48_000.0);

        let corr = pearson_corr(&left, &right);
        assert!(
            corr.abs() < 0.08,
            "expected uncorrelated stereo channels, got r = {corr}"
        );
    }

    #[test]
    fn fade_in_behavior() {
        let rate = 48_000.0;
        let mut faded = default_settings();
        faded.fade = 0.4;
        let mut instant = default_settings();
        instant.fade = 0.0;

        let ir_faded = reverb_impulse(&faded, rate);
        let ir_instant = reverb_impulse(&instant, rate);

        assert_eq!(ir_faded[0][0], 0.0);
        assert_eq!(ir_faded[1][0], 0.0);
        assert_eq!(*ir_faded[0].last().unwrap(), 0.0);
        assert_eq!(*ir_faded[1].last().unwrap(), 0.0);

        let fade_frames = (faded.fade * rate) as usize;
        let early_end = fade_frames / 10;
        let peak_start = fade_frames;
        let peak_end = fade_frames + fade_frames / 2;

        let early_faded_rms = rms(&ir_faded[0][..early_end]);
        let peak_faded_rms = rms(&ir_faded[0][peak_start..peak_end]);
        let early_instant_rms = rms(&ir_instant[0][..early_end]);

        assert!(early_faded_rms < peak_faded_rms * 0.2);
        assert!(early_faded_rms < early_instant_rms * 0.1);
    }

    #[test]
    fn decay_tracks_size() {
        let rate = 48_000.0;
        let mut short = default_settings();
        short.size = 0.4;
        short.fade = 0.0;
        short.lowpass = 18_000.0;
        short.damping = 18_000.0;

        let mut long = short.clone();
        long.size = 3.0;

        let ir_short = reverb_impulse(&short, rate);
        let ir_long = reverb_impulse(&long, rate);
        assert!(ir_long[0].len() > ir_short[0].len());

        let early = 0..(0.1 * rate) as usize;
        let late = (0.3 * rate) as usize..(0.4 * rate) as usize;
        let ratio_short = rms(&ir_short[0][late.clone()]) / rms(&ir_short[0][early.clone()]);
        let ratio_long = rms(&ir_long[0][late]) / rms(&ir_long[0][early]);
        assert!(ratio_long > ratio_short * 10.0);

        let mut ref_settings = short;
        ref_settings.size = 1.0;
        let ir_ref = reverb_impulse(&ref_settings, rate);
        let w1 = (0.05 * rate) as usize..(0.15 * rate) as usize;
        let w2 = (0.55 * rate) as usize..(0.65 * rate) as usize;
        let half_rt60_ratio = rms(&ir_ref[0][w2]) / rms(&ir_ref[0][w1]);
        assert!(
            (0.02..0.05).contains(&half_rt60_ratio),
            "expected half-RT60 ratio near 0.0316, got {half_rt60_ratio}"
        );
    }

    #[test]
    fn high_frequency_damping() {
        let rate = 48_000.0;
        let mut damped = default_settings();
        damped.fade = 0.0;
        damped.lowpass = 14_000.0;
        damped.damping = 800.0;

        let undamped = ConvolutionReverb {
            mode: damped.mode.clone(),
            damping: 14_000.0,
            ..damped
        };

        let ir_damped = reverb_impulse(&damped, rate);
        let ir_undamped = reverb_impulse(&undamped, rate);

        let early = 0..(0.1 * rate) as usize;
        let late = (0.8 * rate) as usize..(1.2 * rate) as usize;

        let early_hf = hf_ratio(&ir_damped[0][early]);
        let late_hf = hf_ratio(&ir_damped[0][late.clone()]);
        let undamped_late_hf = hf_ratio(&ir_undamped[0][late]);

        assert!(
            late_hf < early_hf * 0.5,
            "expected late tail to be darker: early={early_hf}, late={late_hf}"
        );
        assert!(
            late_hf < undamped_late_hf * 0.5,
            "expected damped tail darker than undamped: damped={late_hf}, undamped={undamped_late_hf}"
        );
    }

    #[test]
    fn stability_and_finiteness_at_8khz() {
        let rate = 8_000.0;
        let cases = [
            (0.1, 0.0, 20_000.0, 20_000.0),
            (1.8, 0.1, 20_000.0, 30.0),
            (1.8, 0.1, 30.0, 30.0),
            (10.0, 5.0, 12_000.0, 2_000.0),
        ];

        for (size, fade, lowpass, damping) in cases {
            let settings = ConvolutionReverb {
                mode: String::from("convolution"),
                size,
                fade,
                lowpass,
                damping,
                pre_delay: 0.0,
                seed: 7,
            };
            let [left, right] = reverb_impulse(&settings, rate);
            assert!(!left.is_empty());
            assert_eq!(left.len(), right.len());
            assert_eq!(*left.last().unwrap(), 0.0);
            assert_eq!(*right.last().unwrap(), 0.0);
            assert!(left.iter().all(|s| s.is_finite() && s.abs() < 10.0));
            assert!(right.iter().all(|s| s.is_finite() && s.abs() < 10.0));
        }
    }

    #[test]
    fn l2_energy_calibration_across_sample_rates() {
        for size in [0.5, 1.8] {
            let mut settings = default_settings();
            settings.size = size;
            let target = 0.32 * size.sqrt();

            let norm_8k = per_channel_l2(&reverb_impulse(&settings, 8_000.0));
            let norm_48k = per_channel_l2(&reverb_impulse(&settings, 48_000.0));

            assert!(
                (norm_8k - target).abs() < 1e-4,
                "8 kHz norm {norm_8k} deviated from target {target}"
            );
            assert!(
                (norm_48k - target).abs() < 1e-4,
                "48 kHz norm {norm_48k} deviated from target {target}"
            );
            assert!((norm_8k - norm_48k).abs() < 1e-4);
        }
    }
}
