//! Zero-latency stereo FFT convolution in blocks of up to `FX_BLOCK` frames.
use fft_convolver::TwoStageFFTConvolver;

/// Frames per effect block: the convolution head and the engines' internal chunking.
pub const FX_BLOCK: usize = 128;
pub struct Convolution {
    engines: [TwoStageFFTConvolver<f32>; 2],
    pub input: [[f32; FX_BLOCK]; 2],
    output: [[f32; FX_BLOCK]; 2],
}
impl Convolution {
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::effects::{reverb_impulse, ConvolutionReverb};
    #[test]
    fn fft_convolution_has_no_added_latency_and_matches_direct_impulse() {
        let settings = ConvolutionReverb {
            size: 0.5,
            fade: 0.0,
            lowpass: 7000.0,
            damping: 1000.0,
            pre_delay: 0.0,
            seed: 42,
        };
        let response = reverb_impulse(&settings, 16000.0);
        let mut convolution = Convolution::from_response(&response);
        let mut output = vec![[0.0; 2]; response[0].len() + 4096];
        for (block, chunk) in output.chunks_mut(127).enumerate() {
            convolution.input = [[0.0; FX_BLOCK]; 2];
            if block == 0 {
                convolution.input[0][0] = 1.0;
                convolution.input[1][0] = 0.5;
            }
            convolution.mix(chunk);
        }
        for (i, frame) in output.iter().enumerate() {
            for ch in 0..2 {
                let expected =
                    response[ch].get(i).copied().unwrap_or(0.0) * if ch == 0 { 1.0 } else { 0.5 };
                assert!(
                    (frame[ch] - expected).abs() < 1e-8,
                    "sample={i},channel={ch}"
                );
            }
        }
    }
}
