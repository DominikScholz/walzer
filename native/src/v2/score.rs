//! Score v2 JSON: parsing, validation and compilation into the
//! compact form the engine plays. Values outside a control's range are clamped; malformed
//! values (wrong type, broken references, exceeded limits) reject the score.
use super::controls::{named, Kind, Params, C, KINDS, RANGES};
use crate::dsp::bytebeat;
use crate::effects::{ConvolutionReverb, MasterSettings};
use crate::{Sample, Samples, MAX_SAMPLE_FRAMES, OVER_BUDGET, SAMPLE_BUDGET};
use serde::Deserialize;
use serde_json::Value;
use std::{collections::HashMap, sync::Arc};

pub const MAX_EVENTS: usize = 100_000;
pub const MAX_TRACKS: usize = 32;
pub const MAX_ORBITS: usize = 16;
pub const MAX_CHANGES: usize = 1024;
pub const MAX_REVERBS: usize = 16;
pub const MAX_ROOM_SECONDS: f64 = 40.0;
pub const MAX_ASSETS: usize = 256;
pub const MAX_KEYS: usize = 64;
pub const MAX_ARRAY: usize = 64;
pub const MAX_STRING: usize = 200;

fn yes() -> bool {
    true
}
fn one() -> u32 {
    1
}
fn one_f() -> f64 {
    1.0
}
fn polyphony() -> u32 {
    128
}
fn four() -> u32 {
    4
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawScore {
    #[serde(default)]
    title: String,
    cps: f64,
    cycles: f64,
    seconds: f64,
    #[serde(default = "yes", rename = "loop")]
    looping: bool,
    #[serde(default)]
    tail: f64,
    #[serde(default = "one")]
    seed: u32,
    #[serde(default = "polyphony")]
    max_polyphony: u32,
    #[serde(default = "four")]
    beats_per_cycle: u32,
    master: Option<MasterSettings>,
    tracks: Vec<RawTrack>,
    orbits: Vec<RawOrbit>,
    #[serde(default)]
    assets: HashMap<String, RawAsset>,
    events: Vec<RawEvent>,
}
#[derive(Deserialize)]
struct RawTrack {
    name: String,
    #[serde(default)]
    intensity: f64,
    #[serde(default = "one_f")]
    gain: f64,
}
#[derive(Deserialize, Default, Clone)]
struct OrbitFields {
    delaytime: Option<f64>,
    delayfeedback: Option<f64>,
    roomsize: Option<f64>,
    roomfade: Option<f64>,
    roomlp: Option<f64>,
    roomdim: Option<f64>,
    roompredelay: Option<f64>,
    roomseed: Option<u32>,
    roomtype: Option<String>,
    ir: Option<String>,
    irbegin: Option<f64>,
    irspeed: Option<f64>,
}
#[derive(Deserialize)]
struct RawOrbit {
    #[serde(default)]
    label: Option<Value>,
    #[serde(flatten)]
    fields: OrbitFields,
    #[serde(default)]
    changes: Vec<RawChange>,
}
#[derive(Deserialize)]
struct RawChange {
    t: f64,
    #[serde(flatten)]
    fields: OrbitFields,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawAsset {
    sample_rate: f64,
    frames: u64,
    #[serde(default = "one")]
    channels: u32,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    license: Option<String>,
    #[serde(default)]
    data: Option<Vec<f32>>,
    #[serde(default)]
    right: Option<Vec<f32>>,
}
#[derive(Deserialize)]
struct RawEvent {
    t: f64,
    d: f64,
    track: usize,
    #[serde(default)]
    orbit: usize,
    src: RawSource,
    #[serde(default)]
    note: Option<f64>,
    #[serde(default)]
    p: serde_json::Map<String, Value>,
}
#[derive(Deserialize)]
struct RawSource {
    wave: Option<String>,
    sample: Option<String>,
    root: Option<f64>,
    gated: Option<bool>,
    #[serde(rename = "loop")]
    looping: Option<[f64; 2]>,
    wavetable: Option<String>,
    frame: Option<u32>,
}

/// Synth sources.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Wave {
    Sine,
    Triangle,
    Sawtooth,
    Square,
    Pulse,
    Supersaw,
    User,
    White,
    Pink,
    Brown,
    Crackle,
    ZSine,
    ZSawtooth,
    ZSquare,
    ZTan,
    ZNoise,
    Bytebeat,
    Kick,
    Snare,
    Hat,
    Clap,
    Zzfx,
}
impl Wave {
    pub fn from_name(name: &str) -> Option<Self> {
        Some(match name {
            "sine" | "sin" => Self::Sine,
            "triangle" | "tri" => Self::Triangle,
            "sawtooth" | "saw" => Self::Sawtooth,
            "square" | "sqr" => Self::Square,
            "pulse" => Self::Pulse,
            "supersaw" => Self::Supersaw,
            "user" => Self::User,
            "white" => Self::White,
            "pink" => Self::Pink,
            "brown" => Self::Brown,
            "crackle" => Self::Crackle,
            "z_sine" => Self::ZSine,
            "z_sawtooth" => Self::ZSawtooth,
            "z_square" => Self::ZSquare,
            "z_tan" => Self::ZTan,
            "z_noise" => Self::ZNoise,
            "bytebeat" => Self::Bytebeat,
            "kick" => Self::Kick,
            "snare" => Self::Snare,
            "hat" => Self::Hat,
            "clap" => Self::Clap,
            "zzfx" => Self::Zzfx,
            _ => return None,
        })
    }
    pub fn is_zzfx(self) -> bool {
        matches!(
            self,
            Self::ZSine | Self::ZSawtooth | Self::ZSquare | Self::ZTan | Self::ZNoise
        )
    }
    pub fn is_drum(self) -> bool {
        matches!(self, Self::Kick | Self::Snare | Self::Hat | Self::Clap)
    }
    /// Output level before `gain`: oscillators and noises peak at 0.3; band-limited sawtooth
    /// and square waves have ~1.179 Gibbs overshoot, so they sit 1.4 dB lower than a naive wave unless
    /// `partials` replace them (the pulse is also normalized to its peak, see
    /// `osc::pulse_peak`); pink and brown noise are 6.6 dB and 11.7 dB below white.
    /// The other sources (ZzFX, bytebeat, Walzer drums) play at full level.
    pub fn level(self, partials: bool) -> f32 {
        const GIBBS: f32 = 1.178_98;
        match self {
            Self::Sawtooth | Self::Square if !partials => 0.3 / GIBBS,
            Self::Pulse => 0.3 / GIBBS,
            Self::Sine
            | Self::Triangle
            | Self::Sawtooth
            | Self::Square
            | Self::Supersaw
            | Self::User
            | Self::White => 0.3,
            // The reference's crackle is sparse and faint: 29 dB below these clicks at full scale.
            Self::Crackle => 0.3 * 0.036,
            Self::Pink => 0.3 * 0.468,
            Self::Brown => 0.3 * 0.26,
            _ => 1.0,
        }
    }
    /// The `decay` a Walzer drum model uses when the event sets none (seconds).
    pub fn drum_decay(self) -> f32 {
        match self {
            Self::Snare => 0.16,
            Self::Hat => 0.045,
            Self::Clap => 0.13,
            _ => 0.35,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Source {
    Wave(Wave),
    Sample {
        asset: u16,
        root: f32,
        gated: bool,
        /// Sustain loop, seconds from the start of the asset.
        looping: Option<(f64, f64)>,
    },
    Wavetable {
        asset: u16,
        frame: u32,
    },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DuckTrigger {
    pub orbit: u16,
    pub depth: f32,
    pub attack: f32,
    pub onset: f32,
}

#[derive(Clone, Debug)]
pub struct Event {
    pub t: f64,
    pub d: f64,
    pub track: u16,
    pub orbit: u16,
    pub src: Source,
    /// MIDI; NaN when the event gives none.
    pub note: f32,
    /// Range in `Score::params`.
    pub params: (u32, u16),
    /// Range in `Score::ducks`.
    pub ducks: (u32, u16),
    /// Whether the voice can be heard at all (gain, velocity and postgain above 0).
    pub audible: bool,
    pub cut: Option<i64>,
    pub sends_delay: bool,
    pub sends_room: bool,
}

/// One reverb configuration.
#[derive(Clone, Debug, PartialEq)]
pub enum Reverb {
    Generated(ConvolutionReverb),
    Algorithmic {
        size: f32,
        lowpass: f32,
    },
    Impulse {
        asset: u16,
        begin: f32,
        speed: f32,
        predelay: f32,
    },
}
#[derive(Clone, Debug, PartialEq)]
pub struct OrbitState {
    pub delaytime: f32,
    pub delayfeedback: f32,
    pub reverb: Reverb,
}
#[derive(Clone, Debug)]
pub struct Orbit {
    /// State at t = 0 first, then each change: (seconds into the loop, state from then on).
    pub states: Vec<(f64, OrbitState)>,
    pub ducked: bool,
    pub has_delay: bool,
    pub has_reverb: bool,
}
#[derive(Clone, Debug)]
pub struct TrackConfig {
    pub intensity: f32,
    pub gain: f32,
}

pub struct Score {
    pub title: String,
    pub cps: f64,
    pub cycles: f64,
    pub seconds: f64,
    pub looping: bool,
    pub tail: f64,
    pub seed: u32,
    pub max_polyphony: usize,
    pub beats_per_cycle: u32,
    pub master: Option<MasterSettings>,
    pub tracks: Vec<TrackConfig>,
    pub orbits: Vec<Orbit>,
    pub events: Vec<Event>,
    pub params: Vec<(C, f32)>,
    pub ducks: Vec<DuckTrigger>,
    pub arrays: Vec<Vec<f32>>,
    pub programs: Vec<bytebeat::Program>,
    pub assets: Vec<Arc<Sample>>,
    pub samples: Samples,
}
impl Score {
    pub fn event_params(&self, e: &Event) -> &[(C, f32)] {
        &self.params[e.params.0 as usize..e.params.0 as usize + e.params.1 as usize]
    }
    pub fn event_ducks(&self, e: &Event) -> &[DuckTrigger] {
        &self.ducks[e.ducks.0 as usize..e.ducks.0 as usize + e.ducks.1 as usize]
    }
    /// The event's parameters with defaults filled in (before source-dependent defaults).
    pub fn resolve(&self, e: &Event) -> Params {
        let mut p = Params::default();
        for &(c, v) in self.event_params(e) {
            p.set(c, v);
        }
        p
    }
}

fn finite(x: f64, what: &str) -> Result<f64, String> {
    if x.is_finite() {
        Ok(x)
    } else {
        Err(format!("Invalid {what}"))
    }
}
fn clampf(x: f64, lo: f64, hi: f64) -> f32 {
    x.clamp(lo, hi) as f32
}

struct Builder<'a> {
    asset_ids: HashMap<String, u16>,
    assets: Vec<Arc<Sample>>,
    arrays: Vec<Vec<f32>>,
    array_ids: HashMap<Vec<u32>, u32>,
    programs: Vec<bytebeat::Program>,
    program_ids: HashMap<String, u32>,
    partials: HashMap<(u8, u32, u32), u32>,
    pcm: &'a Samples,
    metadata: &'a HashMap<String, RawAsset>,
}
impl Builder<'_> {
    /// The index of an asset, loading it on first use.
    fn asset(&mut self, id: &str) -> Result<u16, String> {
        if let Some(i) = self.asset_ids.get(id) {
            return Ok(*i);
        }
        let sample = self
            .pcm
            .get(id)
            .cloned()
            .ok_or_else(|| format!("Missing sample {id}"))?;
        if let Some(meta) = self.metadata.get(id) {
            let channels = if sample.right.is_some() { 2 } else { 1 };
            if meta.frames as usize != sample.data.len()
                || meta.channels != channels
                || (meta.sample_rate - sample.sample_rate as f64).abs() > 0.5
            {
                return Err(format!("Asset {id} disagrees with its PCM"));
            }
        }
        if self.assets.len() >= MAX_ASSETS {
            return Err("Score exceeds 256 assets".into());
        }
        self.assets.push(sample);
        let index = (self.assets.len() - 1) as u16;
        self.asset_ids.insert(id.to_string(), index);
        Ok(index)
    }
    fn array(&mut self, values: Vec<f32>) -> u32 {
        let key: Vec<u32> = values.iter().map(|v| v.to_bits()).collect();
        if let Some(i) = self.array_ids.get(&key) {
            return *i;
        }
        self.arrays.push(values);
        let i = (self.arrays.len() - 1) as u32;
        self.array_ids.insert(key, i);
        i
    }
    fn program(&mut self, text: &str) -> Result<u32, String> {
        if let Some(i) = self.program_ids.get(text) {
            return Ok(*i);
        }
        let program = bytebeat::Program::compile(text)?;
        self.programs.push(program);
        let i = (self.programs.len() - 1) as u32;
        self.program_ids.insert(text.to_string(), i);
        Ok(i)
    }
    /// Harmonic coefficients for `partials` (and `phases`) on a waveform, normalized to a
    /// peak of 1 (as Web Audio normalizes custom waves): interleaved (sin, cos) amplitudes.
    fn harmonics(&mut self, wave: Wave, partials: u32, phases: Option<u32>) -> u32 {
        let key = (wave as u8, partials, phases.unwrap_or(u32::MAX));
        if let Some(i) = self.partials.get(&key) {
            return *i;
        }
        let magnitudes = self.arrays[partials as usize].clone();
        let phases = phases.map(|i| self.arrays[i as usize].clone());
        let mut coefficients = Vec::with_capacity(magnitudes.len() * 2);
        for (k, m) in magnitudes.iter().enumerate() {
            let n = (k + 1) as f32;
            // The waveform's own spectrum, shaped by the partials.
            let natural = match wave {
                Wave::Sawtooth | Wave::Supersaw => 1.0 / n,
                Wave::Square => {
                    if (k + 1) % 2 == 1 {
                        1.0 / n
                    } else {
                        0.0
                    }
                }
                Wave::Triangle => {
                    if (k + 1) % 2 == 1 {
                        (if k % 4 == 0 { 1.0 } else { -1.0 }) / (n * n)
                    } else {
                        0.0
                    }
                }
                _ => 1.0,
            };
            let phase = phases
                .as_ref()
                .and_then(|p| p.get(k).copied())
                .unwrap_or(0.0);
            let a = m * natural;
            let (s, c) = (std::f32::consts::TAU * phase).sin_cos();
            coefficients.push(a * c);
            coefficients.push(a * s);
        }
        let mut peak = 0f32;
        for i in 0..512 {
            let v = crate::dsp::osc::harmonics(i as f32 / 512.0, 0.0, &coefficients, 1.0);
            peak = peak.max(v.abs());
        }
        if peak > 1e-9 {
            for c in &mut coefficients {
                *c /= peak;
            }
        }
        let i = self.array(coefficients);
        self.partials.insert(key, i);
        i
    }
}

fn number(value: &Value, key: &str) -> Result<f64, String> {
    value
        .as_f64()
        .filter(|v| v.is_finite())
        .ok_or_else(|| format!("Control {key} expects a number"))
}
fn numbers(value: &Value, key: &str) -> Result<Vec<f64>, String> {
    match value {
        Value::Array(items) => {
            if items.len() > MAX_ARRAY {
                return Err(format!("Control {key} holds more than 64 values"));
            }
            items.iter().map(|v| number(v, key)).collect()
        }
        other => Ok(vec![number(other, key)?]),
    }
}

/// Fills in orbit fields from `fields` over `base`.
fn apply_fields(
    base: &OrbitState,
    fields: &OrbitFields,
    seed: u32,
    builder: &mut Builder,
) -> Result<OrbitState, String> {
    let mut state = base.clone();
    if let Some(v) = fields.delaytime {
        state.delaytime = clampf(finite(v, "delaytime")?, 0.001, 4.0);
    }
    if let Some(v) = fields.delayfeedback {
        state.delayfeedback = clampf(finite(v, "delayfeedback")?, 0.0, 0.98);
    }
    // The reverb fields form one configuration; keep every value so a later change of the
    // type keeps the others.
    let (mut generated, mut algorithmic_lp, mut impulse) = match &state.reverb {
        Reverb::Generated(g) => (g.clone(), None, None),
        Reverb::Algorithmic { size, lowpass } => (
            ConvolutionReverb {
                size: *size as f64,
                ..default_room(seed)
            },
            Some(*lowpass),
            None,
        ),
        Reverb::Impulse {
            asset,
            begin,
            speed,
            predelay,
        } => (
            ConvolutionReverb {
                pre_delay: *predelay as f64,
                ..default_room(seed)
            },
            None,
            Some((*asset, *begin, *speed)),
        ),
    };
    if let Some(v) = fields.roomsize {
        generated.size = finite(v, "roomsize")?.clamp(0.1, 10.0);
    }
    if let Some(v) = fields.roomfade {
        generated.fade = finite(v, "roomfade")?.clamp(0.0, 5.0);
    }
    if let Some(v) = fields.roomlp {
        generated.lowpass = finite(v, "roomlp")?.clamp(30.0, 20000.0);
        algorithmic_lp = None;
    }
    if let Some(v) = fields.roomdim {
        generated.damping = finite(v, "roomdim")?.clamp(30.0, 20000.0);
    }
    if let Some(v) = fields.roompredelay {
        generated.pre_delay = finite(v, "roompredelay")?.clamp(0.0, 1.0);
    }
    if let Some(v) = fields.roomseed {
        generated.seed = v;
    }
    let mut kind = match &state.reverb {
        Reverb::Generated(_) => "generated",
        Reverb::Algorithmic { .. } => "algorithmic",
        Reverb::Impulse { .. } => "impulse",
    };
    if let Some(t) = &fields.roomtype {
        kind = match t.as_str() {
            "generated" => "generated",
            "algorithmic" => "algorithmic",
            _ => return Err(format!("Unknown roomtype {t}")),
        };
        if kind == "generated" && impulse.is_some() && fields.ir.is_none() {
            impulse = None;
        }
    }
    if let Some(id) = &fields.ir {
        if id.len() > MAX_STRING {
            return Err("ir name too long".into());
        }
        let asset = builder.asset(id)?;
        let (begin, speed) = impulse.map_or((0.0, 1.0), |(_, b, s)| (b, s));
        impulse = Some((asset, begin, speed));
        kind = "impulse";
    }
    if let Some((asset, begin, speed)) = &mut impulse {
        if let Some(v) = fields.irbegin {
            *begin = clampf(finite(v, "irbegin")?, 0.0, 1.0);
        }
        if let Some(v) = fields.irspeed {
            let v = clampf(finite(v, "irspeed")?, -4.0, 4.0);
            *speed = if v.abs() < 0.05 {
                0.05f32.copysign(if v == 0.0 { 1.0 } else { v })
            } else {
                v
            };
        }
        let _ = asset;
    }
    state.reverb = match kind {
        "algorithmic" => Reverb::Algorithmic {
            size: generated.size as f32,
            lowpass: algorithmic_lp.unwrap_or(generated.lowpass as f32),
        },
        "impulse" => {
            let (asset, begin, speed) = impulse.unwrap();
            Reverb::Impulse {
                asset,
                begin,
                speed,
                predelay: generated.pre_delay as f32,
            }
        }
        _ => Reverb::Generated(generated),
    };
    Ok(state)
}
fn default_room(seed: u32) -> ConvolutionReverb {
    ConvolutionReverb {
        mode: "convolution".into(),
        size: 1.8,
        fade: 0.1,
        lowpass: 15000.0,
        damping: 1000.0,
        pre_delay: 0.0,
        seed,
    }
}

/// Parse, validate and compile a Score v2 document. `provided` are recordings passed beside
/// the JSON; `shared` those held by a running engine (live reloads may omit them).
pub fn parse(json: &str, provided: Samples, shared: Option<&Samples>) -> Result<Score, String> {
    let raw: RawScore = serde_json::from_str(json).map_err(|e| e.to_string())?;
    if raw.title.chars().count() > MAX_STRING {
        return Err("Title too long".into());
    }
    if !(0.01..=10.0).contains(&raw.cps)
        || !(1.0..=1024.0).contains(&raw.cycles)
        || !raw.seconds.is_finite()
        || raw.seconds <= 0.0
        || raw.seconds > 2048.0
        || (raw.seconds - raw.cycles / raw.cps).abs() > 1e-6
    {
        return Err("Invalid tempo or loop length".into());
    }
    if !(0.0..=15.0).contains(&raw.tail) {
        return Err("Invalid tail".into());
    }
    if !(1..=256).contains(&raw.max_polyphony) || !(1..=32).contains(&raw.beats_per_cycle) {
        return Err("Invalid maxPolyphony or beatsPerCycle".into());
    }
    if raw.master.as_ref().is_some_and(|m| !m.valid()) {
        return Err("Invalid master settings".into());
    }
    if raw.tracks.is_empty() || raw.tracks.len() > MAX_TRACKS {
        return Err("Score needs 1–32 tracks".into());
    }
    if raw.orbits.is_empty() || raw.orbits.len() > MAX_ORBITS {
        return Err("Score needs 1–16 orbits".into());
    }
    if raw.events.len() > MAX_EVENTS {
        return Err("Score exceeds 100000 events".into());
    }
    if raw.assets.len() > MAX_ASSETS {
        return Err("Score exceeds 256 assets".into());
    }
    let mut names = std::collections::HashSet::new();
    let mut tracks = Vec::new();
    for t in &raw.tracks {
        let length = t.name.chars().count();
        if !(1..=60).contains(&length) || !names.insert(t.name.as_str()) {
            return Err("Track names must be 1–60 characters and unique".into());
        }
        if !(0.0..=1.0).contains(&t.intensity) || !(0.0..=2.0).contains(&t.gain) {
            return Err("Invalid track intensity or gain".into());
        }
        tracks.push(TrackConfig {
            intensity: t.intensity as f32,
            gain: t.gain as f32,
        });
    }
    // Recordings: inline ones join those passed beside the JSON, under the same limits.
    let mut pcm = provided;
    for (id, asset) in &raw.assets {
        if id.chars().count() > MAX_STRING
            || asset
                .name
                .as_ref()
                .is_some_and(|n| n.chars().count() > MAX_STRING)
            || asset
                .license
                .as_ref()
                .is_some_and(|n| n.chars().count() > MAX_STRING)
        {
            return Err("Asset strings must be at most 200 characters".into());
        }
        if !(8000.0..=192000.0).contains(&asset.sample_rate)
            || !(2..=MAX_SAMPLE_FRAMES as u64).contains(&asset.frames)
            || !(1..=2).contains(&asset.channels)
        {
            return Err(format!("Invalid asset {id}"));
        }
        if let Some(data) = &asset.data {
            if (asset.channels == 2) != asset.right.is_some() {
                return Err(format!("Asset {id} disagrees with its PCM"));
            }
            pcm.insert(
                id.clone(),
                Arc::new(Sample {
                    sample_rate: asset.sample_rate as f32,
                    data: data.clone(),
                    right: asset.right.clone(),
                }),
            );
        }
    }
    if pcm.len() > MAX_ASSETS {
        return Err("Score exceeds 256 assets".into());
    }
    if pcm.values().map(|s| s.values()).sum::<usize>() > SAMPLE_BUDGET {
        return Err(OVER_BUDGET.into());
    }
    for sample in pcm.values() {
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
    // Recordings held by the running engine stay available to later reloads.
    let mut samples = shared.cloned().unwrap_or_default();
    samples.extend(pcm);
    let mut builder = Builder {
        asset_ids: HashMap::new(),
        assets: Vec::new(),
        arrays: Vec::new(),
        array_ids: HashMap::new(),
        programs: Vec::new(),
        program_ids: HashMap::new(),
        partials: HashMap::new(),
        pcm: &samples,
        metadata: &raw.assets,
    };
    // Every asset the table names must have its PCM.
    let mut declared: Vec<&String> = raw.assets.keys().collect();
    declared.sort();
    for id in declared {
        builder.asset(id)?;
    }

    // Orbits.
    let mut orbits = Vec::new();
    for raw_orbit in &raw.orbits {
        if raw_orbit.changes.len() > MAX_CHANGES {
            return Err("An orbit exceeds 1024 changes".into());
        }
        let base = OrbitState {
            delaytime: 0.25,
            delayfeedback: 0.5,
            reverb: Reverb::Generated(default_room(raw.seed)),
        };
        let initial = apply_fields(&base, &raw_orbit.fields, raw.seed, &mut builder)?;
        let mut changes: Vec<&RawChange> = raw_orbit.changes.iter().collect();
        for c in &changes {
            if !c.t.is_finite() || c.t < 0.0 || c.t >= raw.seconds {
                return Err("Orbit change outside the loop".into());
            }
        }
        changes.sort_by(|a, b| a.t.total_cmp(&b.t));
        let mut states = vec![(0.0, initial)];
        for c in changes {
            let previous = &states.last().unwrap().1;
            let next = apply_fields(previous, &c.fields, raw.seed, &mut builder)?;
            states.push((c.t, next));
        }
        let _ = &raw_orbit.label;
        orbits.push(Orbit {
            states,
            ducked: false,
            has_delay: false,
            has_reverb: false,
        });
    }

    // Events.
    let mut order: Vec<usize> = (0..raw.events.len()).collect();
    order.sort_by(|a, b| raw.events[*a].t.total_cmp(&raw.events[*b].t));
    let mut events = Vec::with_capacity(raw.events.len());
    let mut params: Vec<(C, f32)> = Vec::new();
    let mut ducks = Vec::new();
    for index in order {
        let e = &raw.events[index];
        if !e.t.is_finite() || e.t < 0.0 || e.t >= raw.seconds + 1e-9 {
            return Err("Event onset outside the loop".into());
        }
        if !e.d.is_finite() || e.d <= 0.0 || e.d > 2048.0 {
            return Err("Invalid event gate length".into());
        }
        if e.track >= tracks.len() || e.orbit >= orbits.len() {
            return Err("Event names a missing track or orbit".into());
        }
        if e.p.len() > MAX_KEYS {
            return Err("An event holds more than 64 controls".into());
        }
        let src = match (&e.src.wave, &e.src.sample, &e.src.wavetable) {
            (Some(w), None, None) => {
                Source::Wave(Wave::from_name(w).ok_or_else(|| format!("Unknown wave {w}"))?)
            }
            (None, Some(id), None) => {
                if id.chars().count() > MAX_STRING {
                    return Err("Sample name too long".into());
                }
                let asset = builder.asset(id)?;
                let sample = &builder.assets[asset as usize];
                let duration = sample.data.len() as f64 / sample.sample_rate as f64;
                let looping = match e.src.looping {
                    Some([a, b]) => {
                        if !a.is_finite() || !b.is_finite() || a < 0.0 || b <= a || b > duration {
                            return Err("Invalid sample loop".into());
                        }
                        Some((a, b))
                    }
                    None => None,
                };
                let root = finite(e.src.root.unwrap_or(48.0), "root")?.clamp(0.0, 127.0);
                Source::Sample {
                    asset,
                    root: root as f32,
                    gated: e.src.gated.unwrap_or(false) || looping.is_some(),
                    looping,
                }
            }
            (None, None, Some(id)) => {
                let asset = builder.asset(id)?;
                let frames = builder.assets[asset as usize].data.len() as u32;
                let frame = e.src.frame.unwrap_or(frames);
                if frame < 2 || frame > frames {
                    return Err("Invalid wavetable frame size".into());
                }
                Source::Wavetable { asset, frame }
            }
            _ => return Err("An event source needs exactly one of wave, sample, wavetable".into()),
        };
        let note = match e.note {
            Some(n) => finite(n, "note")?.clamp(0.0, 127.0) as f32,
            None => f32::NAN,
        };
        let start = params.len();
        let mut duck_targets: Option<Vec<f64>> = None;
        let mut duck_values: [Option<Vec<f64>>; 3] = [None, None, None];
        let mut partials = None;
        let mut phases = None;
        // Keys in a stable order so equal events compile identically.
        let mut keys: Vec<&String> = e.p.keys().collect();
        keys.sort();
        for key in keys {
            let value = &e.p[key];
            if let Value::String(s) = value {
                if s.chars().count() > MAX_STRING {
                    return Err(format!("Control {key} is longer than 200 characters"));
                }
            }
            let Some(c) = C::from_name(key) else {
                continue;
            };
            let (lo, hi) = RANGES[c as usize];
            match KINDS[c as usize] {
                Kind::Num => {
                    let v = number(value, key)?;
                    let v = match c {
                        C::Coarse => v.round(),
                        C::Cut => v.floor(),
                        _ => v,
                    };
                    params.push((c, clampf(v, lo as f64, hi as f64)));
                }
                Kind::Named(names) => {
                    let v = match value {
                        Value::String(s) => named(names, s),
                        other => Some(number(other, key)?.floor() as f32),
                    };
                    if let Some(v) = v {
                        params.push((c, v.clamp(lo, hi)));
                    }
                }
                Kind::Array => {
                    let values = numbers(value, key)?;
                    if !values.is_empty() {
                        let values: Vec<f32> = values.iter().map(|v| *v as f32).collect();
                        let i = builder.array(values);
                        match c {
                            C::Partials => partials = Some(i),
                            C::Phases => phases = Some(i),
                            _ => params.push((c, i as f32)),
                        }
                    }
                }
                Kind::Duck => {
                    let values = numbers(value, key)?;
                    match c {
                        C::Duckorbit => duck_targets = Some(values),
                        C::Duckdepth => duck_values[0] = Some(values),
                        C::Duckattack => duck_values[1] = Some(values),
                        _ => duck_values[2] = Some(values),
                    }
                }
                Kind::Pair => {
                    let values = numbers(value, key)?;
                    params.push((c, clampf(values[0], lo as f64, hi as f64)));
                    if let Some(s) = values.get(1) {
                        params.push((C::TransientSustain, clampf(*s, -1.0, 1.0)));
                    }
                }
                Kind::Expr => {
                    let Value::String(text) = value else {
                        return Err(format!("Control {key} expects an expression"));
                    };
                    let i = builder.program(text)?;
                    params.push((c, i as f32));
                }
                Kind::Ignored => {}
            }
        }
        if let Some(partials) = partials {
            let wave = match src {
                Source::Wave(w) => w,
                _ => Wave::User,
            };
            let i = builder.harmonics(wave, partials, phases);
            params.push((C::Partials, i as f32));
        }
        let duck_start = ducks.len();
        if let Some(targets) = duck_targets {
            for (i, target) in targets.iter().enumerate() {
                let orbit = *target as usize;
                if target.fract() != 0.0 || *target < 0.0 || orbit >= orbits.len() {
                    return Err("duckorbit names a missing orbit".into());
                }
                let pick = |values: &Option<Vec<f64>>, default: f64| -> f64 {
                    values
                        .as_ref()
                        .and_then(|v| v.get(i).or(v.last()).copied())
                        .unwrap_or(default)
                };
                ducks.push(DuckTrigger {
                    orbit: orbit as u16,
                    depth: clampf(pick(&duck_values[0], 1.0), 0.0, 1.0),
                    attack: clampf(pick(&duck_values[1], 0.1), 0.0, 10.0),
                    onset: clampf(pick(&duck_values[2], 0.003), 0.0, 10.0),
                });
                orbits[orbit].ducked = true;
            }
        }
        let mut event = Event {
            t: e.t.min(raw.seconds),
            d: e.d,
            track: e.track as u16,
            orbit: e.orbit as u16,
            src,
            note,
            params: (start as u32, (params.len() - start) as u16),
            ducks: (duck_start as u32, (ducks.len() - duck_start) as u16),
            audible: true,
            cut: None,
            sends_delay: false,
            sends_room: false,
        };
        let p = {
            let mut p = Params::default();
            for &(c, v) in &params[start..] {
                p.set(c, v);
            }
            p
        };
        event.audible = p.get(C::Gain) * p.get(C::Velocity) * p.get(C::Postgain) > 0.0
            && p.or(C::Amp, 1.0) > 0.0;
        event.cut = p.is_set(C::Cut).then(|| p.get(C::Cut) as i64);
        event.sends_delay = event.audible && p.get(C::Delay) > 0.0;
        event.sends_room = event.audible && p.get(C::Room) > 0.0;
        if event.sends_delay {
            orbits[e.orbit].has_delay = true;
        }
        if event.sends_room {
            orbits[e.orbit].has_reverb = true;
        }
        events.push(event);
    }

    // Reverb budget: distinct configurations among the orbits that use a reverb.
    let mut distinct: Vec<&Reverb> = Vec::new();
    for orbit in orbits.iter().filter(|o| o.has_reverb) {
        for (_, state) in &orbit.states {
            if !distinct.contains(&&state.reverb) {
                distinct.push(&state.reverb);
            }
        }
    }
    let total: f64 = distinct
        .iter()
        .map(|r| match r {
            Reverb::Generated(g) => g.size,
            Reverb::Algorithmic { size, .. } => *size as f64,
            Reverb::Impulse { asset, speed, .. } => {
                let s = &builder.assets[*asset as usize];
                s.data.len() as f64 / s.sample_rate as f64 / speed.abs() as f64
            }
        })
        .sum();
    if distinct.len() > MAX_REVERBS || total > MAX_ROOM_SECONDS {
        return Err("Reverb budget: 16 reverbs and 40 seconds in total".into());
    }
    let Builder {
        assets,
        arrays,
        programs,
        ..
    } = builder;
    Ok(Score {
        title: raw.title,
        cps: raw.cps,
        cycles: raw.cycles,
        seconds: raw.seconds,
        looping: raw.looping,
        tail: raw.tail,
        seed: raw.seed,
        max_polyphony: raw.max_polyphony as usize,
        beats_per_cycle: raw.beats_per_cycle,
        master: raw.master,
        tracks,
        orbits,
        events,
        params,
        ducks,
        arrays,
        programs,
        assets,
        samples,
    })
}
