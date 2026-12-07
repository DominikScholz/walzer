//! Oscillator waveforms as functions of a phase in turns (0..1) and the phase step per frame.
//! Saw, square and pulse are band-limited with polynomial step corrections.
use super::sin_turns;

/// Correction for a unit-height discontinuity at phase 0, spread over one step on each side.
#[inline]
pub fn poly_blep(phase: f32, step: f32) -> f32 {
    let step = step.abs().max(1e-6);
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
/// Rising saw from −1 to 1.
#[inline]
pub fn saw(phase: f32, step: f32) -> f32 {
    2.0 * phase - 1.0 - poly_blep(phase, step)
}
/// Pulse: high for the first `width` of the cycle, low for the rest, without DC (a width
/// of 0 is silent).
#[inline]
pub fn pulse(phase: f32, step: f32, width: f32) -> f32 {
    let naive = if phase < width { 1.0 } else { -1.0 };
    let fall = phase - width;
    naive + poly_blep(phase, step) - poly_blep(fall - fall.floor(), step) + 1.0 - 2.0 * width
}
/// A pulse normalized to a peak of 1, as a band-limited table would be.
#[inline]
pub fn pulse_peak(phase: f32, step: f32, width: f32) -> f32 {
    pulse(phase, step, width) / (2.0 - 2.0 * width).max(1.0)
}
/// The reference's `pw` as a duty cycle, measured: (1 − pw) / 2, so 0 is a square wave, 0.5 a
/// 25 % pulse and 1 silent.
#[inline]
pub fn duty(pw: f32) -> f32 {
    ((1.0 - pw) * 0.5).clamp(0.0, 0.5)
}
/// Triangle starting at 0 and rising, like a sine.
#[inline]
pub fn triangle(phase: f32) -> f32 {
    let q = phase - 0.25;
    1.0 - 4.0 * (q - q.round()).abs()
}
#[inline]
pub fn sine(phase: f32) -> f32 {
    sin_turns(phase)
}

/// Basic waveform selector for FM modulators and LFO-like uses.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Basic {
    #[default]
    Sine,
    Triangle,
    Sawtooth,
    Square,
}
#[inline]
pub fn basic(wave: Basic, phase: f32, step: f32) -> f32 {
    match wave {
        Basic::Sine => sine(phase),
        Basic::Triangle => triangle(phase),
        Basic::Sawtooth => saw(phase, step),
        Basic::Square => pulse(phase, step, 0.5),
    }
}

/// Sum of harmonics `k = 1, 2, …` with cosine and sine coefficients `(a_k, b_k)` (interleaved
/// in `coefficients`): Σ a_k·sin(kθ) + b_k·cos(kθ). Partials above `limit` × the sample rate
/// are left out. Each sin(kθ) and cos(kθ) follows from the two before it.
#[inline]
pub fn harmonics(phase: f32, step: f32, coefficients: &[f32], limit: f32) -> f32 {
    let s1 = sin_turns(phase);
    let c1 = sin_turns(phase + 0.25);
    let count = coefficients.len() / 2;
    let audible = if step.abs() > 0.0 {
        ((limit / step.abs()) as usize).min(count)
    } else {
        count
    };
    let two_c = 2.0 * c1;
    let (mut s_prev, mut s) = (0.0f32, s1);
    let (mut c_prev, mut c) = (1.0f32, c1);
    let mut sum = 0.0;
    for k in 0..audible {
        sum += coefficients[2 * k] * s + coefficients[2 * k + 1] * c;
        let s_next = two_c * s - s_prev;
        let c_next = two_c * c - c_prev;
        s_prev = s;
        s = s_next;
        c_prev = c;
        c = c_next;
    }
    sum
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn harmonic_sum_adds_phased_partials_below_the_limit() {
        let tau = std::f32::consts::TAU;
        let phase = 0.2f32;
        // 1·sin θ + 0.5·sin(2θ + 90°) = sin θ + 0.5·cos 2θ
        let c = [1.0, 0.0, 0.0, 0.5];
        let expected = (tau * phase).sin() + 0.5 * (2.0 * tau * phase).cos();
        assert!((harmonics(phase, 0.01, &c, 0.45) - expected).abs() < 1e-4);
        assert!((harmonics(phase, 0.3, &c, 0.45) - (tau * phase).sin()).abs() < 1e-4);
    }
    #[test]
    fn waveforms_span_minus_one_to_one() {
        for i in 0..1000 {
            let p = i as f32 / 1000.0;
            for v in [
                saw(p, 0.001),
                pulse_peak(p, 0.001, 0.3),
                triangle(p),
                sine(p),
            ] {
                assert!(v.abs() <= 1.0001, "{p} {v}");
            }
        }
        // The pulse has no DC; a width of 0 is silent.
        let mean: f32 = (0..1000)
            .map(|i| pulse(i as f32 / 1000.0, 0.0, 0.25))
            .sum::<f32>()
            / 1000.0;
        assert!(mean.abs() < 1e-3, "{mean}");
        assert!(pulse(0.3, 0.0, 0.0).abs() < 1e-6);
        assert_eq!(duty(0.0), 0.5);
        assert_eq!(duty(0.5), 0.25);
        assert_eq!(duty(1.0), 0.0);
        assert!(triangle(0.0).abs() < 1e-6 && (triangle(0.25) - 1.0).abs() < 1e-6);
    }
}
