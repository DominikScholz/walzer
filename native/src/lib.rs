//! Portable score renderer. Native game hosts and the browser AudioWorklet call the same engine.
//!
//! [`Engine`] loads a Score v2 (see [`v2`]): self-describing events with per-voice controls,
//! shared orbit buses and seamless looping. No device is opened here.
use serde::Deserialize;
use std::{collections::HashMap, sync::Arc};

pub mod dsp;
pub mod effects;
mod ffi;
pub mod v2;
pub use ffi::*;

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
/// Recordings by the id the score's assets name. Hosts pass these beside the score JSON,
/// which would otherwise spell out every sample value as text.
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

/// A loaded score, ready to render.
pub struct Engine {
    inner: Box<v2::Engine>,
}
impl Engine {
    pub fn from_json(json: &str, sample_rate: f64) -> Result<Self, String> {
        Self::from_json_with(json, sample_rate, Samples::new(), None)
    }
    /// Live-coding reload: like `from_json`, but samples omitted from the score are shared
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
    /// running engine to share from, as in `from_json_sharing`.
    pub fn from_json_with(
        json: &str,
        sample_rate: f64,
        samples: Samples,
        source: Option<&Engine>,
    ) -> Result<Self, String> {
        if json.len() > MAX_JSON {
            return Err("Score exceeds 64 MiB".into());
        }
        let probe: VersionProbe = serde_json::from_str(json).map_err(|e| e.to_string())?;
        if probe.version != 2 {
            return Err("Unsupported score version".into());
        }
        let shared = source.map(|s| s.inner.samples());
        let template = source.map(|s| &*s.inner);
        v2::Engine::from_json(json, sample_rate, samples, shared, template).map(|e| Self {
            inner: Box::new(e),
        })
    }
    /// The loaded score.
    pub fn score(&self) -> &v2::score::Score {
        self.inner.score()
    }
    /// The score format: 2.
    pub fn version(&self) -> u32 {
        2
    }
    /// Frames until the engine falls silent and reports its end; `u64::MAX` while looping.
    pub fn length_frames(&self) -> u64 {
        self.inner.length_frames()
    }
    /// The playback position in frames: within the loop for a looping score, else from the
    /// start.
    pub fn position(&self) -> u64 {
        self.inner.position()
    }
    /// Frames rendered on the engine's timeline since the start, across loops. `seek`,
    /// `jump` and `cut` take frames on this timeline.
    pub fn timeline_frame(&self) -> u64 {
        self.inner.timeline_frame()
    }
    /// Completed passes through the loop (0 for one-shot scores).
    pub fn loop_count(&self) -> u64 {
        self.inner.loop_count()
    }
    /// Whether the score wraps forever.
    pub fn is_looping(&self) -> bool {
        self.inner.is_looping()
    }
    /// Length of one loop in seconds.
    pub fn loop_seconds(&self) -> f64 {
        self.inner.loop_seconds()
    }
    pub fn sample_rate(&self) -> f32 {
        self.inner.sample_rate()
    }
    /// Jump an idle engine to `frame` for a live hand-over, starting only events at or after
    /// `first_event`. Notes before it belong to the engine being replaced, so they are never
    /// duplicated. Allocation-free.
    pub fn seek(&mut self, frame: u64, first_event: u64) {
        self.inner.seek(frame, first_event)
    }
    /// Jump to `frame` and pick up the music there: notes that began earlier and are still
    /// sounding continue from where they would be, fading in over a few milliseconds.
    /// Notes sounding before the jump stop. Allocation-free.
    pub fn jump(&mut self, frame: u64) {
        self.inner.jump(frame)
    }
    /// Fade every sounding note out over a few milliseconds; echoes and reverberation ring on.
    pub fn fade_voices(&mut self) {
        self.inner.fade_voices()
    }
    /// Stop starting events at or after `frame`; sounding notes and effect tails continue.
    pub fn cut(&mut self, frame: u64) {
        self.inner.cut(frame)
    }
    /// Play `loops` more passes from the start of the current one (at least the current
    /// pass), then let `tail` seconds ring out and end. For one-shot scores only the tail
    /// changes.
    pub fn finish_after(&mut self, loops: u64, tail: f64) {
        self.inner.finish_after(loops, tail)
    }
    pub fn active_voices(&self) -> usize {
        self.inner.active_voices()
    }
    pub fn set_intensity(&mut self, value: f32) {
        self.inner.set_intensity(value)
    }
    /// Scale track `index` live, like a mixer fader (1 plays it as written).
    pub fn set_track_trim(&mut self, index: usize, value: f32) {
        self.inner.set_track_trim(index, value)
    }
    /// Interleaved stereo output; allocation-free after the score is loaded. A host may
    /// supply any block size.
    pub fn process(&mut self, output: &mut [f32]) {
        self.inner.process(output)
    }
    pub(crate) fn render_block(&mut self, frames: usize) -> *const f32 {
        self.inner.render_block(frames)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wav_files_decode_to_the_channels_they_hold() {
        let frames: [[i16; 2]; 3] = [[0, 0], [16384, -16384], [-32768, 32767]];
        let mut file = b"RIFF\0\0\0\0WAVEfmt ".to_vec();
        file.extend(16u32.to_le_bytes());
        for field in [1u16, 2] {
            file.extend(field.to_le_bytes());
        }
        file.extend(24000u32.to_le_bytes());
        file.extend(96000u32.to_le_bytes());
        for field in [4u16, 16] {
            file.extend(field.to_le_bytes());
        }
        file.extend(b"data");
        file.extend(12u32.to_le_bytes());
        file.extend(frames.iter().flatten().flat_map(|v| v.to_le_bytes()));
        let sample = Sample::from_wav(&file).unwrap();
        assert_eq!(sample.sample_rate, 24000.0);
        assert_eq!(sample.data, [0.0, 0.5, -1.0]);
        assert_eq!(sample.right.unwrap(), [0.0, -0.5, 32767.0 / 32768.0]);
        assert!(Sample::from_wav(&file[..file.len() - 1]).is_err());
        file[20] = 3; // not PCM
        assert!(Sample::from_wav(&file).is_err());
    }
}
