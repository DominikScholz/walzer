//! Optional Firewheel integration: the same portable score becomes a stereo graph node.
use crate::{Engine, Samples};
use firewheel::{
    channel_config::{ChannelConfig, ChannelCount},
    diff::{Diff, Patch},
    event::ProcEvents,
    node::{
        AudioNode, AudioNodeInfo, AudioNodeProcessor, ConstructProcessorContext, NodeError,
        ProcBuffers, ProcExtra, ProcInfo, ProcStreamCtx, ProcessStatus,
    },
    StreamInfo,
};
use std::sync::Arc;

#[derive(Diff, Patch, Debug, Clone, Copy, PartialEq)]
pub struct MusicNode {
    pub intensity: f32,
}
impl Default for MusicNode {
    fn default() -> Self {
        Self { intensity: 0.7 }
    }
}

#[derive(Clone, Debug, Default)]
pub struct MusicConfig {
    /// The score as JSON.
    pub score: Arc<str>,
    /// Recordings the score names but does not carry.
    pub samples: Samples,
}

impl AudioNode for MusicNode {
    type Configuration = MusicConfig;
    fn info(&self, _config: &MusicConfig) -> Result<AudioNodeInfo, NodeError> {
        Ok(AudioNodeInfo::new()
            .debug_name("walzer")
            .channel_config(ChannelConfig {
                num_inputs: ChannelCount::ZERO,
                num_outputs: ChannelCount::STEREO,
            }))
    }
    fn construct_processor(
        &self,
        config: &MusicConfig,
        cx: ConstructProcessorContext,
    ) -> Result<impl AudioNodeProcessor, NodeError> {
        let mut engine = Engine::from_json_with(
            &config.score,
            cx.stream_info.sample_rate.get() as f64,
            config.samples.clone(),
            None,
        )
        .map_err(std::io::Error::other)?;
        engine.set_intensity(self.intensity);
        Ok(MusicProcessor {
            engine: Some(engine),
            score: config.score.clone(),
            samples: config.samples.clone(),
            intensity: self.intensity,
            scratch: vec![0.0; cx.stream_info.max_block_frames.get() as usize * 2],
        })
    }
}

pub struct MusicProcessor {
    engine: Option<Engine>,
    score: Arc<str>,
    samples: Samples,
    intensity: f32,
    scratch: Vec<f32>,
}
impl AudioNodeProcessor for MusicProcessor {
    fn events(&mut self, _info: &ProcInfo, events: &mut ProcEvents, _extra: &mut ProcExtra) {
        for patch in events.drain_patches::<MusicNode>() {
            match patch {
                MusicNodePatch::Intensity(value) => {
                    if value.is_finite() {
                        self.intensity = value;
                        if let Some(engine) = &mut self.engine {
                            engine.set_intensity(value);
                        }
                    }
                }
            }
        }
    }
    fn process(
        &mut self,
        info: &ProcInfo,
        buffers: ProcBuffers,
        _extra: &mut ProcExtra,
    ) -> ProcessStatus {
        let Some(engine) = &mut self.engine else {
            for channel in buffers.outputs {
                channel[..info.frames].fill(0.0);
            }
            return ProcessStatus::OutputsModified;
        };
        // Chunking also handles hosts increasing their block size without reallocating here.
        let capacity = self.scratch.len() / 2;
        for offset in (0..info.frames).step_by(capacity) {
            let count = (info.frames - offset).min(capacity);
            engine.process(&mut self.scratch[..count * 2]);
            for i in 0..count {
                buffers.outputs[0][offset + i] = self.scratch[i * 2];
                buffers.outputs[1][offset + i] = self.scratch[i * 2 + 1];
            }
        }
        ProcessStatus::OutputsModified
    }
    fn new_stream(&mut self, info: &StreamInfo, _context: &mut ProcStreamCtx) {
        // Firewheel invokes this on the main thread. Device changes restart the score.
        // An unsupported sample rate yields silence until a supported stream returns.
        let rate = info.sample_rate.get() as f64;
        self.engine = Engine::from_json_with(&self.score, rate, self.samples.clone(), None).ok();
        if let Some(engine) = &mut self.engine {
            engine.set_intensity(self.intensity);
        }
        self.scratch
            .resize(info.max_block_frames.get() as usize * 2, 0.0);
    }
}
