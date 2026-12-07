//! Formant filter for `vowel`: five parallel band-passes per vowel. The formant frequencies,
//! levels and bandwidths are rounded textbook values for an adult voice.
use super::filter::Biquad;

/// (frequencies Hz, levels dB, bandwidths Hz) of the five formants.
type Formants = ([f32; 5], [f32; 5], [f32; 5]);
const WIDE: [f32; 5] = [80.0, 90.0, 120.0, 130.0, 140.0];
const NARROW: [f32; 5] = [50.0, 80.0, 100.0, 120.0, 120.0];
pub const NAMES: [&str; 15] = [
    "a", "e", "i", "o", "u", "ae", "aa", "oe", "ue", "y", "uh", "un", "en", "an", "on",
];
const TABLE: [Formants; 15] = [
    (
        [650.0, 1080.0, 2650.0, 2900.0, 3250.0],
        [0.0, -6.0, -7.0, -8.0, -22.0],
        WIDE,
    ),
    (
        [400.0, 1700.0, 2600.0, 3200.0, 3580.0],
        [0.0, -14.0, -12.0, -14.0, -20.0],
        NARROW,
    ),
    (
        [290.0, 1870.0, 2800.0, 3250.0, 3540.0],
        [0.0, -15.0, -18.0, -20.0, -30.0],
        NARROW,
    ),
    (
        [400.0, 800.0, 2600.0, 2800.0, 3000.0],
        [0.0, -10.0, -12.0, -12.0, -26.0],
        NARROW,
    ),
    (
        [350.0, 600.0, 2700.0, 2900.0, 3300.0],
        [0.0, -20.0, -17.0, -14.0, -26.0],
        NARROW,
    ),
    (
        [660.0, 1720.0, 2410.0, 3300.0, 3700.0],
        [0.0, -8.0, -14.0, -18.0, -24.0],
        WIDE,
    ),
    (
        [750.0, 1100.0, 2550.0, 3300.0, 3700.0],
        [0.0, -5.0, -12.0, -18.0, -24.0],
        WIDE,
    ),
    (
        [380.0, 1550.0, 2350.0, 3300.0, 3700.0],
        [0.0, -12.0, -14.0, -20.0, -26.0],
        NARROW,
    ),
    (
        [300.0, 1650.0, 2200.0, 3300.0, 3700.0],
        [0.0, -14.0, -16.0, -22.0, -28.0],
        NARROW,
    ),
    (
        [260.0, 1900.0, 2250.0, 3300.0, 3700.0],
        [0.0, -14.0, -18.0, -22.0, -28.0],
        NARROW,
    ),
    (
        [600.0, 1200.0, 2500.0, 3300.0, 3700.0],
        [0.0, -8.0, -14.0, -20.0, -26.0],
        WIDE,
    ),
    (
        [250.0, 900.0, 2500.0, 3300.0, 3700.0],
        [0.0, -12.0, -20.0, -24.0, -30.0],
        NARROW,
    ),
    (
        [250.0, 1600.0, 2500.0, 3300.0, 3700.0],
        [0.0, -10.0, -16.0, -22.0, -28.0],
        NARROW,
    ),
    (
        [250.0, 1100.0, 2500.0, 3300.0, 3700.0],
        [-4.0, 0.0, -14.0, -20.0, -26.0],
        WIDE,
    ),
    (
        [250.0, 850.0, 2500.0, 3300.0, 3700.0],
        [-4.0, 0.0, -14.0, -22.0, -28.0],
        NARROW,
    ),
];
/// Index (1-based, 0 = no vowel) for a vowel name, including the IPA-style spellings.
pub fn index(name: &str) -> Option<u8> {
    let name = match name {
        "å" | "ɑ" => "aa",
        "ø" | "ö" => "oe",
        "ı" => "i",
        "æ" => "ae",
        "ü" => "ue",
        "p" | "~" | "" => return Some(0),
        other => other,
    };
    NAMES.iter().position(|n| *n == name).map(|i| i as u8 + 1)
}
#[derive(Clone, Copy, Debug, Default)]
pub struct Vowel {
    bands: [Biquad; 5],
    gains: [f32; 5],
}
impl Vowel {
    /// `vowel` is an index from [`index`], at least 1.
    pub fn new(vowel: u8, sr: f32) -> Self {
        let (hz, db, bw) = TABLE[(vowel.max(1) - 1) as usize % TABLE.len()];
        let mut bands = [Biquad::default(); 5];
        let mut gains = [0.0; 5];
        for i in 0..5 {
            bands[i] = Biquad::bandpass(hz[i].min(sr * 0.45), hz[i] / bw[i], sr);
            // Narrow band-passes pass little energy; this keeps the output near the input level.
            gains[i] = 10f32.powf(db[i] / 20.0) * 2.5;
        }
        Self { bands, gains }
    }
    #[inline]
    pub fn tick(&mut self, x: f32) -> f32 {
        let mut y = 0.0;
        for i in 0..5 {
            y += self.bands[i].tick(x) * self.gains[i];
        }
        y
    }
}
