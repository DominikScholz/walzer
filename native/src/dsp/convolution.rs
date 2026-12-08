//! Zero-latency stereo FFT convolution in blocks of up to `FX_BLOCK` frames.
use crate::effects::{reverb_impulse, ConvolutionReverb};
use fft_convolver::TwoStageFFTConvolver;

/// Frames per effect block: the convolution head and the engines' internal chunking.
pub const FX_BLOCK: usize = 128;
pub struct Convolution {
    engines: [TwoStageFFTConvolver<f32>; 2],
    pub input: [[f32; FX_BLOCK]; 2],
    output: [[f32; FX_BLOCK]; 2],
}
impl Convolution {
    pub fn new(settings: &ConvolutionReverb, rate: f64) -> Self {
        let response = reverb_impulse(settings, rate);
        let mut engines = [
            TwoStageFFTConvolver::default(),
            TwoStageFFTConvolver::default(),
        ];
        for (engine, ir) in engines.iter_mut().zip(&response) {
            engine
                .init(FX_BLOCK, 2048, ir)
                .expect("validated convolution geometry");
        }
        Self {
            engines,
            input: [[0.0; FX_BLOCK]; 2],
            output: [[0.0; FX_BLOCK]; 2],
        }
    }
    /// Same prepared impulse response, silent state.
    pub fn fresh_copy(&self) -> Self {
        let mut engines = self.engines.clone();
        for engine in &mut engines {
            engine.reset();
        }
        Self {
            engines,
            input: [[0.0; FX_BLOCK]; 2],
            output: [[0.0; FX_BLOCK]; 2],
        }
    }
    pub fn mix(&mut self, output: &mut [[f32; 2]]) {
        let n = output.len();
        for ch in 0..2 {
            self.engines[ch]
                .process(&self.input[ch][..n], &mut self.output[ch][..n])
                .expect("equal convolution buffers");
            for (i, frame) in output.iter_mut().enumerate() {
                frame[ch] += self.output[ch][i];
            }
        }
    }
}
impl Convolution {
    /// Convolution with a given stereo impulse response. Long responses use longer tail
    /// partitions, which cost less per frame.
    pub fn from_response(response: &[Vec<f32>; 2]) -> Self {
        let length = response[0].len().max(response[1].len());
        let tail = if length > 65536 { 4096 } else { 2048 };
        let mut engines = [
            TwoStageFFTConvolver::default(),
            TwoStageFFTConvolver::default(),
        ];
        for (engine, ir) in engines.iter_mut().zip(response) {
            engine
                .init(FX_BLOCK, tail, ir)
                .expect("validated convolution geometry");
        }
        Self {
            engines,
            input: [[0.0; FX_BLOCK]; 2],
            output: [[0.0; FX_BLOCK]; 2],
        }
    }
}
