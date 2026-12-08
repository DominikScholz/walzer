//! The voice controls of Score v2: canonical name,
//! default and clamp range, generated from one table. A default of NaN means "unset": the
//! voice derives the value from the source or from other controls when it starts.
use crate::dsp::fx::Curve;

/// How a control's JSON value is read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// A number, clamped to the range.
    Num,
    /// A number or a name from a list, stored as an index.
    Named(Names),
    /// An array of numbers, stored in the score's array pool.
    Array,
    /// A number (all targets) or an array with one value per duck target.
    Duck,
    /// `attack:sustain` emphasis: a number or a two-element array.
    Pair,
    /// A bytebeat expression, compiled at load.
    Expr,
    /// Accepted so a score that names it loads; no effect.
    Ignored,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Names {
    Vowel,
    FilterType,
    Distortion,
    Wave,
    Lfo,
    Warp,
    FmEnvelope,
}

macro_rules! controls {
    ($($id:ident $name:literal $kind:expr, $default:expr, $lo:expr, $hi:expr;)*) => {
        /// A voice control, by its index in a voice's parameter array.
        #[allow(non_camel_case_types, clippy::upper_case_acronyms)]
        #[derive(Clone, Copy, Debug, PartialEq, Eq)]
        #[repr(u16)]
        pub enum C { $($id,)* }
        pub const COUNT: usize = [$($name),*].len();
        pub const NAMES: [&str; COUNT] = [$($name),*];
        pub const DEFAULTS: [f32; COUNT] = [$($default),*];
        pub const RANGES: [(f32, f32); COUNT] = [$(($lo, $hi)),*];
        pub const KINDS: [Kind; COUNT] = [$($kind),*];
        impl C {
            pub fn from_name(name: &str) -> Option<C> {
                match name {
                    $($name => Some(C::$id),)*
                    _ => None,
                }
            }
        }
    };
}
use Kind::*;
const N: f32 = f32::NAN;
const BIG: f32 = 1e9;
controls! {
    // Amplitude and dynamics
    Gain "gain" Num, 0.8, 0.0, 10.0;
    Velocity "velocity" Num, 1.0, 0.0, 1.0;
    Postgain "postgain" Num, 1.0, 0.0, 10.0;
    Amp "amp" Num, N, 0.0, 10.0;
    Attack "attack" Num, N, 0.0, 60.0;
    Decay "decay" Num, N, 0.0, 60.0;
    Sustain "sustain" Num, N, 0.0, 1.0;
    Release "release" Num, N, 0.0, 60.0;
    Hold "hold" Num, 0.0, 0.0, 60.0;
    Compressor "compressor" Num, N, -100.0, 0.0;
    CompressorRatio "compressorRatio" Num, 12.0, 1.0, 20.0;
    CompressorKnee "compressorKnee" Num, 30.0, 0.0, 40.0;
    CompressorAttack "compressorAttack" Num, 0.003, 0.0, 1.0;
    CompressorRelease "compressorRelease" Num, 0.25, 0.0, 1.0;
    Transient "transient" Pair, 0.0, -1.0, 1.0;
    TransientSustain "_transientSustain" Num, 0.0, -1.0, 1.0;
    Busgain "busgain" Ignored, 1.0, 0.0, BIG;
    Bus "bus" Ignored, N, -BIG, BIG;
    // Source controls and pitch
    Freq "freq" Num, N, 1.0, 20000.0;
    Unison "unison" Num, N, 1.0, 16.0;
    Detune "detune" Num, 0.2, 0.0, 24.0;
    Spread "spread" Num, 0.6, 0.0, 1.0;
    Pw "pw" Num, 0.5, 0.0, 1.0;
    Pwrate "pwrate" Num, 0.0, 0.0, 100.0;
    Pwsweep "pwsweep" Num, 0.0, 0.0, 1.0;
    Noise "noise" Num, 0.0, 0.0, 1.0;
    Density "density" Num, 0.03, 0.0, 1.0;
    Partials "partials" Array, N, -BIG, BIG;
    Phases "phases" Array, N, -BIG, BIG;
    ByteBeatExpression "byteBeatExpression" Expr, N, -BIG, BIG;
    ByteBeatStartTime "byteBeatStartTime" Num, 0.0, 0.0, 3600.0;
    Speed "speed" Num, 1.0, -32.0, 32.0;
    Accelerate "accelerate" Num, 0.0, -100.0, 100.0;
    Penv "penv" Num, N, -96.0, 96.0;
    Pattack "pattack" Num, N, 0.0, 60.0;
    Pdecay "pdecay" Num, N, 0.0, 60.0;
    Psustain "psustain" Num, N, 0.0, 1.0;
    Prelease "prelease" Num, N, 0.0, 60.0;
    Pcurve "pcurve" Num, 0.0, 0.0, 1.0;
    Panchor "panchor" Num, N, 0.0, 1.0;
    Vib "vib" Num, 0.0, 0.0, 100.0;
    Vibmod "vibmod" Num, 0.5, -48.0, 48.0;
    Stretch "stretch" Num, 0.0, -4.0, 8.0;
    // ZzFX
    Zrand "zrand" Num, 0.0, 0.0, 1.0;
    Curve "curve" Num, 1.0, 0.0, 10.0;
    Slide "slide" Num, 0.0, -1000.0, 1000.0;
    DeltaSlide "deltaSlide" Num, 0.0, -1000.0, 1000.0;
    Zmod "zmod" Num, 0.0, 0.0, 10000.0;
    Zcrush "zcrush" Num, 0.0, 0.0, 10.0;
    Zdelay "zdelay" Num, 0.0, 0.0, 1.0;
    PitchJump "pitchJump" Num, 0.0, -10000.0, 10000.0;
    PitchJumpTime "pitchJumpTime" Num, 0.0, 0.0, 60.0;
    Lfo "lfo" Num, 0.0, 0.0, 60.0;
    Znoise "znoise" Num, 0.0, 0.0, 10.0;
    Zzfx "zzfx" Array, N, -BIG, BIG;
    // Wavetables
    Wt "wt" Num, 0.0, 0.0, 1.0;
    Wtphaserand "wtphaserand" Num, 0.0, 0.0, 1.0;
    Warp "warp" Num, 0.0, 0.0, 1.0;
    Warpmode "warpmode" Named(Names::Warp), 0.0, 0.0, 20.0;
    Wtenv "wtenv" Num, 0.0, -1.0, 1.0;
    Wtattack "wtattack" Num, 0.0, 0.0, 60.0;
    Wtdecay "wtdecay" Num, 0.0, 0.0, 60.0;
    Wtsustain "wtsustain" Num, 1.0, 0.0, 1.0;
    Wtrelease "wtrelease" Num, 0.0, 0.0, 60.0;
    Wtrate "wtrate" Num, 0.0, 0.0, 100.0;
    Wtdepth "wtdepth" Num, 0.0, -1.0, 1.0;
    Wtshape "wtshape" Named(Names::Lfo), 0.0, 0.0, 5.0;
    Wtskew "wtskew" Num, 0.5, 0.0, 1.0;
    Wtdc "wtdc" Num, 0.5, -1.0, 1.0;
    Warpenv "warpenv" Num, 0.0, -1.0, 1.0;
    Warpattack "warpattack" Num, 0.0, 0.0, 60.0;
    Warpdecay "warpdecay" Num, 0.0, 0.0, 60.0;
    Warpsustain "warpsustain" Num, 1.0, 0.0, 1.0;
    Warprelease "warprelease" Num, 0.0, 0.0, 60.0;
    Warprate "warprate" Num, 0.0, 0.0, 100.0;
    Warpdepth "warpdepth" Num, 0.0, -1.0, 1.0;
    Warpshape "warpshape" Named(Names::Lfo), 0.0, 0.0, 5.0;
    Warpskew "warpskew" Num, 0.5, 0.0, 1.0;
    Warpdc "warpdc" Num, 0.5, -1.0, 1.0;
    // Filters
    Cutoff "cutoff" Num, N, 0.0, 20000.0;
    Resonance "resonance" Num, 1.0, 0.0, 50.0;
    Hcutoff "hcutoff" Num, N, 0.0, 20000.0;
    Hresonance "hresonance" Num, 1.0, 0.0, 50.0;
    Bandf "bandf" Num, N, 0.0, 20000.0;
    Bandq "bandq" Num, 1.0, 0.0, 50.0;
    Ftype "ftype" Named(Names::FilterType), 0.0, 0.0, 2.0;
    Drive "drive" Num, 0.0, 0.0, 10.0;
    Fanchor "fanchor" Num, 0.0, 0.0, 1.0;
    Lpenv "lpenv" Num, 0.0, -16.0, 16.0;
    Lpattack "lpattack" Num, 0.005, 0.0, 60.0;
    Lpdecay "lpdecay" Num, 0.1, 0.0, 60.0;
    Lpsustain "lpsustain" Num, 0.0, 0.0, 1.0;
    Lprelease "lprelease" Num, 0.01, 0.0, 60.0;
    Hpenv "hpenv" Num, 0.0, -16.0, 16.0;
    Hpattack "hpattack" Num, 0.005, 0.0, 60.0;
    Hpdecay "hpdecay" Num, 0.1, 0.0, 60.0;
    Hpsustain "hpsustain" Num, 0.0, 0.0, 1.0;
    Hprelease "hprelease" Num, 0.01, 0.0, 60.0;
    Bpenv "bpenv" Num, 0.0, -16.0, 16.0;
    Bpattack "bpattack" Num, 0.005, 0.0, 60.0;
    Bpdecay "bpdecay" Num, 0.1, 0.0, 60.0;
    Bpsustain "bpsustain" Num, 0.0, 0.0, 1.0;
    Bprelease "bprelease" Num, 0.01, 0.0, 60.0;
    Lprate "lprate" Num, 0.0, 0.0, 100.0;
    Lpdepth "lpdepth" Num, 0.0, -8.0, 8.0;
    Lpdepthfrequency "lpdepthfrequency" Num, 0.0, -20000.0, 20000.0;
    Lpshape "lpshape" Named(Names::Lfo), 0.0, 0.0, 5.0;
    Lpskew "lpskew" Num, 0.5, 0.0, 1.0;
    Lpdc "lpdc" Num, 0.5, -1.0, 1.0;
    Hprate "hprate" Num, 0.0, 0.0, 100.0;
    Hpdepth "hpdepth" Num, 0.0, -8.0, 8.0;
    Hpdepthfrequency "hpdepthfrequency" Num, 0.0, -20000.0, 20000.0;
    Hpshape "hpshape" Named(Names::Lfo), 0.0, 0.0, 5.0;
    Hpskew "hpskew" Num, 0.5, 0.0, 1.0;
    Hpdc "hpdc" Num, 0.5, -1.0, 1.0;
    Bprate "bprate" Num, 0.0, 0.0, 100.0;
    Bpdepth "bpdepth" Num, 0.0, -8.0, 8.0;
    Bpdepthfrequency "bpdepthfrequency" Num, 0.0, -20000.0, 20000.0;
    Bpshape "bpshape" Named(Names::Lfo), 0.0, 0.0, 5.0;
    Bpskew "bpskew" Num, 0.5, 0.0, 1.0;
    Bpdc "bpdc" Num, 0.5, -1.0, 1.0;
    Vowel "vowel" Named(Names::Vowel), 0.0, 0.0, 15.0;
    Djf "djf" Num, 0.5, 0.0, 1.0;
    Lbrick "lbrick" Num, 0.0, 0.0, 1.0;
    Hbrick "hbrick" Num, 0.0, 0.0, 1.0;
    // Waveshaping
    Crush "crush" Num, N, 1.0, 16.0;
    Coarse "coarse" Num, 1.0, 1.0, 256.0;
    Shape "shape" Num, 0.0, 0.0, 0.999;
    Shapevol "shapevol" Num, 1.0, 0.0, 10.0;
    Distort "distort" Num, 0.0, 0.0, 50.0;
    Distortvol "distortvol" Num, 1.0, 0.0, 10.0;
    Distorttype "distorttype" Named(Names::Distortion), 0.0, 0.0, 8.0;
    Triode "triode" Num, 0.0, 0.0, 10.0;
    Krush "krush" Num, 0.0, 0.0, 1.0;
    Kcutoff "kcutoff" Num, 1000.0, 20.0, 20000.0;
    Squiz "squiz" Num, 1.0, 1.0, 32.0;
    Waveloss "waveloss" Num, 0.0, 0.0, 100.0;
    Mode "mode" Num, 1.0, 1.0, 2.0;
    Octer "octer" Num, 0.0, 0.0, 1.0;
    Octersub "octersub" Num, 0.0, 0.0, 1.0;
    Octersubsub "octersubsub" Num, 0.0, 0.0, 1.0;
    // Modulation
    Phaserrate "phaserrate" Num, 0.0, 0.0, 100.0;
    Phaserdepth "phaserdepth" Num, 0.75, 0.0, 1.0;
    Phasercenter "phasercenter" Num, 1000.0, 20.0, 20000.0;
    Phasersweep "phasersweep" Num, 2000.0, 0.0, 20000.0;
    Tremolo "tremolo" Num, 0.0, 0.0, 1000.0;
    Tremolodepth "tremolodepth" Num, 1.0, 0.0, 2.0;
    Tremoloskew "tremoloskew" Num, 0.5, 0.0, 1.0;
    Tremolophase "tremolophase" Num, 0.0, -1000.0, 1000.0;
    Tremoloshape "tremoloshape" Named(Names::Lfo), 0.0, 0.0, 5.0;
    Ring "ring" Num, 0.0, 0.0, 1.0;
    Ringf "ringf" Num, 0.0, 0.0, 20000.0;
    Ringdf "ringdf" Num, 0.0, -20000.0, 20000.0;
    Fshift "fshift" Num, 0.0, -10000.0, 10000.0;
    Fshiftnote "fshiftnote" Num, 1.0, -20000.0, 20000.0;
    Fshiftphase "fshiftphase" Num, 0.0, -1000.0, 1000.0;
    Chorus "chorus" Num, 0.0, 0.0, 1.0;
    Leslie "leslie" Num, 0.0, 0.0, 1.0;
    Lrate "lrate" Num, 6.7, 0.0, 100.0;
    Lsize "lsize" Num, 0.3, 0.0, 3.0;
    Comb "comb" Num, 0.0, 0.0, 1.0;
    Smear "smear" Ignored, 0.0, -BIG, BIG;
    Scram "scram" Ignored, 0.0, -BIG, BIG;
    Binshift "binshift" Ignored, 0.0, -BIG, BIG;
    Real "real" Ignored, 0.0, -BIG, BIG;
    Imag "imag" Ignored, 0.0, -BIG, BIG;
    Enhance "enhance" Ignored, 0.0, -BIG, BIG;
    Freeze "freeze" Ignored, 0.0, -BIG, BIG;
    Xsdelay "xsdelay" Ignored, 0.0, -BIG, BIG;
    Tsdelay "tsdelay" Ignored, 0.0, -BIG, BIG;
    // FM
    Fmi "fmi" Num, 0.0, 0.0, 100.0;
    Fmh "fmh" Num, 1.0, 0.001, 100.0;
    Fmattack "fmattack" Num, 0.0, 0.0, 60.0;
    Fmdecay "fmdecay" Num, 0.0, 0.0, 60.0;
    Fmsustain "fmsustain" Num, 1.0, 0.0, 1.0;
    Fmrelease "fmrelease" Num, 0.0, 0.0, 60.0;
    Fmenv "fmenv" Named(Names::FmEnvelope), 1.0, 0.0, 1.0;
    Fmwave "fmwave" Named(Names::Wave), 0.0, 0.0, 6.0;
    // Sample playback
    Begin "begin" Num, 0.0, 0.0, 1.0;
    End "end" Num, 1.0, 0.0, 1.0;
    Loop "loop" Num, 0.0, 0.0, 1.0;
    LoopBegin "loopBegin" Num, 0.0, 0.0, 1.0;
    LoopEnd "loopEnd" Num, 1.0, 0.0, 1.0;
    Cut "cut" Num, N, -BIG, BIG;
    // Orbit sends and duck triggers
    Dry "dry" Num, 1.0, 0.0, 4.0;
    Delay "delay" Num, 0.0, 0.0, 1.0;
    Room "room" Num, 0.0, 0.0, 4.0;
    Duckorbit "duckorbit" Duck, N, 0.0, 15.0;
    Duckdepth "duckdepth" Duck, 1.0, 0.0, 1.0;
    Duckattack "duckattack" Duck, 0.1, 0.0, 10.0;
    Duckonset "duckonset" Duck, 0.003, 0.0, 10.0;
    // Pan
    Pan "pan" Num, 0.5, 0.0, 1.0;
}

/// Index of a name in a control's list of names, or the number as an index.
pub fn named(names: Names, text: &str) -> Option<f32> {
    let list: &[&str] = match names {
        Names::Vowel => return crate::dsp::vowel::index(text).map(f32::from),
        Names::FilterType => &["12db", "ladder", "24db"],
        Names::Distortion => &Curve::NAMES,
        Names::Wave => &[
            "sine", "triangle", "sawtooth", "square", "white", "pink", "brown",
        ],
        Names::Lfo => &["sine", "tri", "square", "saw", "ramp", "random"],
        Names::Warp => &WARP_MODES,
        Names::FmEnvelope => &["lin", "exp"],
    };
    let alias = match (names, text) {
        (Names::Wave, "saw") => "sawtooth",
        (Names::Wave, "tri") => "triangle",
        (Names::Wave, "noise") => "white",
        (Names::Lfo, "triangle") => "tri",
        (Names::Lfo, "sawtooth") => "saw",
        (Names::Lfo, "sh") => "random",
        _ => text,
    };
    list.iter().position(|n| *n == alias).map(|i| i as f32)
}
pub const WARP_MODES: [&str; 21] = [
    "none",
    "asym",
    "bendp",
    "bendm",
    "bendmp",
    "sync",
    "quant",
    "fold",
    "pwm",
    "orbit",
    "spin",
    "chaos",
    "primes",
    "binary",
    "brownian",
    "reciprocal",
    "wormhole",
    "logistic",
    "sigmoid",
    "fractal",
    "flip",
];

/// A voice's resolved parameters: every control, defaults filled in.
#[derive(Clone)]
pub struct Params(pub [f32; COUNT]);
impl Params {
    #[inline]
    pub fn get(&self, c: C) -> f32 {
        self.0[c as usize]
    }
    #[inline]
    pub fn set(&mut self, c: C, value: f32) {
        self.0[c as usize] = value;
    }
    pub fn is_set(&self, c: C) -> bool {
        !self.get(c).is_nan()
    }
    /// The value, or `fallback` when unset.
    pub fn or(&self, c: C, fallback: f32) -> f32 {
        let v = self.get(c);
        if v.is_nan() {
            fallback
        } else {
            v
        }
    }
}
impl Default for Params {
    fn default() -> Self {
        Self(DEFAULTS)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_round_trip_and_ranges_hold_defaults() {
        for (i, name) in NAMES.iter().enumerate() {
            assert_eq!(C::from_name(name).map(|c| c as usize), Some(i), "{name}");
            let (lo, hi) = RANGES[i];
            let d = DEFAULTS[i];
            assert!(lo <= hi, "{name}");
            assert!(d.is_nan() || (lo..=hi).contains(&d), "{name}");
        }
        assert_eq!(named(Names::FilterType, "ladder"), Some(1.0));
        assert_eq!(named(Names::Wave, "saw"), Some(2.0));
        assert_eq!(named(Names::Vowel, "ø"), named(Names::Vowel, "oe"));
    }
}
