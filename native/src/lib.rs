//! Portable score renderer. Native game hosts and the browser AudioWorklet call the same engine.
//!
//! Two score formats load through [`Engine`]: v1 (patches, tracks and timed notes, see
//! [`v1`]) and Score v2 (self-describing events with per-voice controls, shared orbit buses
//! and seamless looping). No device is opened here.
use serde::Deserialize;
use std::{collections::HashMap, sync::Arc};

pub mod dsp;
pub mod effects;
mod ffi;
pub mod v1;
pub mod v2;
pub use ffi::*;
pub use v1::{Duck, Event, Patch, Program, Sweep, Track};

#[cfg(feature = "firewheel")]
pub mod firewheel_node;

pub(crate) const MAX_BLOCK: usize = 4096;
pub(crate) const MAX_JSON: usize = 64 * 1024 * 1024;
/// Frames in one recording, and sample values across all recordings of one load.
pub(crate) const MAX_SAMPLE_FRAMES: usize = 48000 * 30;
/// Six minutes of mono audio at 48 kHz, 69 MB once loaded.
pub(crate) const SAMPLE_BUDGET: usize = 48000 * 360;
pub(crate) const OVER_BUDGET: &str = "Sample assets exceed the 17.28 million sample budget";
/// Recordings one handle may stage for a load (the Score v2 asset limit).
pub(crate) const MAX_STAGED: usize = 256;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub sample_rate: f32,
    pub data: Vec<f32>,
    #[serde(default)]
    pub right: Option<Vec<f32>>,
}
/// Recordings by the id their patches (v1) or assets (v2) name. Hosts pass these beside the
/// program JSON, which would otherwise spell out every sample value as text.
pub type Samples = HashMap<String, Arc<Sample>>;
impl Sample {
    /// Decode a mono or stereo PCM16 WAV file, the format of the bundled recordings.
    pub fn from_wav(file: &[u8]) -> Result<Self, String> {
        if file.len() < 44 || &file[..4] != b"RIFF" || &file[8..12] != b"WAVE" {
            return Err("Invalid WAV file".into());
        }
        let (mut format, mut pcm) = (None, None);
        let mut at = 12;
        while at + 8 <= file.len() {
            let size = u32::from_le_bytes(file[at + 4..at + 8].try_into().unwrap()) as usize;
            let end = (at + 8).checked_add(size).filter(|end| *end <= file.len());
            let body = &file[at + 8..end.ok_or("Truncated WAV file")?];
            match &file[at..at + 4] {
                b"fmt " if size >= 16 => format = Some(body),
                b"data" => pcm = Some(body),
                _ => {}
            }
            at += 8 + size + size % 2;
        }
        let (Some(format), Some(pcm)) = (format, pcm) else {
            return Err("Expected mono/stereo PCM16 WAV".into());
        };
        let field = |at: usize| u16::from_le_bytes([format[at], format[at + 1]]);
        let channels = field(2) as usize;
        let rate = u32::from_le_bytes(format[4..8].try_into().unwrap());
        if field(0) != 1 || field(14) != 16 || !(1..=2).contains(&channels) || rate == 0 {
            return Err("Expected mono/stereo PCM16 WAV".into());
        }
        if pcm.len() % (2 * channels) != 0 {
            return Err("Incomplete WAV frame".into());
        }
        let channel = |c: usize| -> Vec<f32> {
            pcm.chunks_exact(2 * channels)
                .map(|frame| i16::from_le_bytes([frame[2 * c], frame[2 * c + 1]]) as f32 / 32768.0)
                .collect()
        };
        Ok(Sample {
            sample_rate: rate as f32,
            data: channel(0),
            right: (channels == 2).then(|| channel(1)),
        })
    }
    pub(crate) fn values(&self) -> usize {
        self.data.len() + self.right.as_ref().map_or(0, |r| r.len())
    }
}

/// Reads only the version field; the rest of the document is skipped without being built.
#[derive(Deserialize)]
struct VersionProbe {
    version: u32,
}

enum Inner {
    V1(Box<v1::Engine>),
    V2(Box<v2::Engine>),
}
/// Calls `$call` on whichever engine is loaded.
macro_rules! each {
    ($self:expr, $e:ident => $call:expr) => {
        match $self {
            Inner::V1($e) => $call,
            Inner::V2($e) => $call,
        }
    };
}

/// A loaded score of either version, ready to render.
pub struct Engine {
    inner: Inner,
}
impl Engine {
    pub fn from_json(json: &str, sample_rate: f64) -> Result<Self, String> {
        Self::from_json_with(json, sample_rate, Samples::new(), None)
    }
    /// A v1 program.
    pub fn new(program: Program, sample_rate: f64) -> Result<Self, String> {
        Self::with_samples(program, sample_rate, Samples::new())
    }
    /// Like `new`, with recordings passed beside the program instead of inside it.
    pub fn with_samples(
        program: Program,
        sample_rate: f64,
        samples: Samples,
    ) -> Result<Self, String> {
        v1::Engine::build(program, sample_rate, samples, None, None).map(Self::v1)
    }
    /// Live-coding reload: like `from_json`, but samples omitted from the program are shared
    /// from a running engine instead of being re-sent and re-parsed, and reverbs with
    /// identical settings copy its prepared impulse response instead of regenerating it.
    pub fn from_json_sharing(
        json: &str,
        sample_rate: f64,
        source: &Engine,
    ) -> Result<Self, String> {
        Self::from_json_with(json, sample_rate, Samples::new(), Some(source))
    }
    /// The general load: `samples` are recordings passed beside the JSON, and `source` is a
    /// running engine (of either version) to share from, as in `from_json_sharing`.
    pub fn from_json_with(
        json: &str,
        sample_rate: f64,
        samples: Samples,
        source: Option<&Engine>,
    ) -> Result<Self, String> {
        if json.len() > MAX_JSON {
            return Err("Program exceeds 64 MiB".into());
        }
        let probe: VersionProbe = serde_json::from_str(json).map_err(|e| e.to_string())?;
        let shared = source.map(|s| s.samples());
        match probe.version {
            1 => {
                let program: Program = serde_json::from_str(json).map_err(|e| e.to_string())?;
                let template = source.and_then(Engine::as_v1);
                v1::Engine::build(program, sample_rate, samples, shared, template).map(Self::v1)
            }
            2 => {
                let template = source.and_then(|s| match &s.inner {
                    Inner::V2(e) => Some(&**e),
                    Inner::V1(_) => None,
                });
                v2::Engine::from_json(json, sample_rate, samples, shared, template).map(|e| Self {
                    inner: Inner::V2(Box::new(e)),
                })
            }
            _ => Err("Unsupported score version".into()),
        }
    }
    fn v1(engine: v1::Engine) -> Self {
        Self {
            inner: Inner::V1(Box::new(engine)),
        }
    }
    fn as_v1(&self) -> Option<&v1::Engine> {
        match &self.inner {
            Inner::V1(e) => Some(e),
            Inner::V2(_) => None,
        }
    }
    fn samples(&self) -> &Samples {
        match &self.inner {
            Inner::V1(e) => &e.samples,
            Inner::V2(e) => e.samples(),
        }
    }
    /// The loaded Score v2 engine, if this is one.
    pub fn as_v2(&self) -> Option<&v2::Engine> {
        match &self.inner {
            Inner::V2(e) => Some(e),
            Inner::V1(_) => None,
        }
    }
    /// The score format: 1 or 2.
    pub fn version(&self) -> u32 {
        match &self.inner {
            Inner::V1(_) => 1,
            Inner::V2(_) => 2,
        }
    }
    /// Frames until the engine falls silent and reports its end; `u64::MAX` while looping.
    pub fn length_frames(&self) -> u64 {
        each!(&self.inner, e => e.length_frames())
    }
    /// The playback position in frames: within the loop for a looping v2 score, else from
    /// the start.
    pub fn position(&self) -> u64 {
        each!(&self.inner, e => e.position())
    }
    /// Frames rendered on the engine's timeline since the start, across loops. `seek`,
    /// `jump` and `cut` take frames on this timeline.
    pub fn timeline_frame(&self) -> u64 {
        match &self.inner {
            Inner::V1(e) => e.frame,
            Inner::V2(e) => e.timeline_frame(),
        }
    }
    /// Completed passes through the loop (0 for v1 and one-shot scores).
    pub fn loop_count(&self) -> u64 {
        match &self.inner {
            Inner::V1(_) => 0,
            Inner::V2(e) => e.loop_count(),
        }
    }
    /// Whether the score wraps forever.
    pub fn is_looping(&self) -> bool {
        match &self.inner {
            Inner::V1(_) => false,
            Inner::V2(e) => e.is_looping(),
        }
    }
    /// Length of one loop (v2) or of the song without its tail (v1), in seconds.
    pub fn loop_seconds(&self) -> f64 {
        match &self.inner {
            Inner::V1(e) => e.seconds(),
            Inner::V2(e) => e.loop_seconds(),
        }
    }
    pub fn sample_rate(&self) -> f32 {
        match &self.inner {
            Inner::V1(e) => e.sample_rate,
            Inner::V2(e) => e.sample_rate(),
        }
    }
    /// Jump an idle engine to `frame` for a live hand-over, starting only events at or after
    /// `first_event`. Notes before it belong to the engine being replaced, so they are never
    /// duplicated. Allocation-free.
    pub fn seek(&mut self, frame: u64, first_event: u64) {
        each!(&mut self.inner, e => e.seek(frame, first_event))
    }
    /// Jump to `frame` and pick up the music there: notes that began earlier and are still
    /// sounding continue from where they would be, fading in over a few milliseconds.
    /// Notes sounding before the jump stop. Allocation-free.
    pub fn jump(&mut self, frame: u64) {
        each!(&mut self.inner, e => e.jump(frame))
    }
    /// Fade every sounding note out over a few milliseconds; echoes and reverberation ring on.
    pub fn fade_voices(&mut self) {
        each!(&mut self.inner, e => e.fade_voices())
    }
    /// Stop starting events at or after `frame`; sounding notes and effect tails continue.
    pub fn cut(&mut self, frame: u64) {
        each!(&mut self.inner, e => e.cut(frame))
    }
    /// Play `loops` more passes from the start of the current one (at least the current
    /// pass), then let `tail` seconds ring out and end. For v1 and one-shot scores only the
    /// tail changes.
    pub fn finish_after(&mut self, loops: u64, tail: f64) {
        match &mut self.inner {
            Inner::V1(e) => e.set_tail(tail),
            Inner::V2(e) => e.finish_after(loops, tail),
        }
    }
    pub fn active_voices(&self) -> usize {
        each!(&self.inner, e => e.active_voices())
    }
    pub fn set_intensity(&mut self, value: f32) {
        each!(&mut self.inner, e => e.set_intensity(value))
    }
    /// Scale track `index` live, like a mixer fader (1 plays it as written). Score v2 only;
    /// v1 programs ignore it.
    pub fn set_track_trim(&mut self, index: usize, value: f32) {
        if let Inner::V2(e) = &mut self.inner {
            e.set_track_trim(index, value)
        }
    }
    /// Interleaved stereo output; allocation-free after program load. A host may supply any
    /// block size.
    pub fn process(&mut self, output: &mut [f32]) {
        each!(&mut self.inner, e => e.process(output))
    }
    pub(crate) fn render_block(&mut self, frames: usize) -> *const f32 {
        each!(&mut self.inner, e => e.render_block(frames))
    }
}
