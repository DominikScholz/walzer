//! Orbits: the shared buses of Score v2. Each sums the dry signal of its voices, runs one
//! feedback delay and feeds one reverb (crossfading when the reverb changes), and ducks the
//! sum when a trigger event asks it to.
use super::score::Reverb;
use crate::dsp::convolution::{Convolution, FX_BLOCK};
use crate::effects::reverb_impulse;
use crate::Sample;
use fundsp::prelude32::{highpass_hz, lowpass_hz, reverb_stereo, AudioUnit};

/// Seconds over which a delay-time change glides.
pub const DELAY_GLIDE: f32 = 0.05;
/// Seconds over which a reverb change crossfades.
pub const REVERB_FADE: f32 = 0.1;

/// Frames the recirculated signal waits in addition to the delay time: Web Audio runs a
/// feedback cycle one 128-frame block late, so in the reference every echo after the first comes
/// that much later (measured); Walzer repeats the same way so pasted delays line up.
const FEEDBACK_LATENCY: usize = 128;

/// Stereo feedback delay whose time glides to new values (like a tape delay).
pub struct DelayLine {
    buffer: Vec<[f32; 2]>,
    write: usize,
    /// The last `FEEDBACK_LATENCY` echoes, on their way back into the line.
    returning: Vec<[f32; 2]>,
    turn: usize,
    time: f32,
    target: f32,
    step: f32,
    feedback: f32,
    feedback_target: f32,
    feedback_step: f32,
}
impl DelayLine {
    /// `max` is the longest delay time (seconds) the orbit ever uses.
    pub fn new(max: f32, sr: f32, time: f32, feedback: f32) -> Self {
        let frames = (max * sr).ceil() as usize + 4;
        let time = (time * sr).max(1.0);
        Self {
            buffer: vec![[0.0; 2]; frames],
            write: 0,
            returning: vec![[0.0; 2]; FEEDBACK_LATENCY],
            turn: 0,
            time,
            target: time,
            step: 0.0,
            feedback,
            feedback_target: feedback,
            feedback_step: 0.0,
        }
    }
    /// Glide to a new time and feedback over `DELAY_GLIDE`.
    pub fn set(&mut self, time: f32, feedback: f32, sr: f32) {
        let frames = DELAY_GLIDE * sr;
        self.target = (time * sr).clamp(1.0, (self.buffer.len() - 3) as f32);
        self.step = (self.target - self.time) / frames;
        self.feedback_target = feedback;
        self.feedback_step = (feedback - self.feedback) / frames;
    }
    pub fn snap(&mut self, time: f32, feedback: f32, sr: f32) {
        self.target = (time * sr).clamp(1.0, (self.buffer.len() - 3) as f32);
        self.time = self.target;
        self.step = 0.0;
        self.feedback = feedback;
        self.feedback_target = feedback;
        self.feedback_step = 0.0;
    }
    /// Feed one frame; returns the echo.
    #[inline]
    pub fn tick(&mut self, input: [f32; 2]) -> [f32; 2] {
        if self.step != 0.0 {
            self.time += self.step;
            if (self.step > 0.0 && self.time >= self.target)
                || (self.step < 0.0 && self.time <= self.target)
            {
                self.time = self.target;
                self.step = 0.0;
            }
        }
        if self.feedback_step != 0.0 {
            self.feedback += self.feedback_step;
            if (self.feedback_step > 0.0 && self.feedback >= self.feedback_target)
                || (self.feedback_step < 0.0 && self.feedback <= self.feedback_target)
            {
                self.feedback = self.feedback_target;
                self.feedback_step = 0.0;
            }
        }
        let n = self.buffer.len();
        let back = self.time as usize;
        let frac = self.time - back as f32;
        let i0 = if self.write >= back {
            self.write - back
        } else {
            self.write + n - back
        };
        let i1 = if i0 == 0 { n - 1 } else { i0 - 1 };
        let mut echo = [0.0; 2];
        for (ch, value) in echo.iter_mut().enumerate() {
            *value = self.buffer[i0][ch] * (1.0 - frac) + self.buffer[i1][ch] * frac;
        }
        let back = std::mem::replace(&mut self.returning[self.turn], echo);
        self.turn = (self.turn + 1) % FEEDBACK_LATENCY;
        self.buffer[self.write] = [
            input[0] + back[0] * self.feedback,
            input[1] + back[1] * self.feedback,
        ];
        self.write += 1;
        if self.write == n {
            self.write = 0;
        }
        echo
    }
}

/// Sidechain ducking: down to `1 − depth` over `onset`, back to 1 over `attack`.
#[derive(Clone, Copy, Debug)]
pub struct Duck {
    pub gain: f32,
    stage: u8,
    from: f32,
    floor: f32,
    position: u32,
    down: u32,
    up: u32,
}
impl Default for Duck {
    fn default() -> Self {
        Self {
            gain: 1.0,
            stage: 0,
            from: 1.0,
            floor: 1.0,
            position: 0,
            down: 1,
            up: 1,
        }
    }
}
impl Duck {
    pub fn trigger(&mut self, depth: f32, onset: f32, attack: f32, sr: f32) {
        self.from = self.gain;
        self.floor = (1.0 - depth).min(self.gain);
        self.down = ((onset * sr) as u32).max(1);
        self.up = ((attack * sr) as u32).max(1);
        self.position = 0;
        self.stage = 1;
    }
    #[inline]
    pub fn tick(&mut self) -> f32 {
        match self.stage {
            1 => {
                self.position += 1;
                let x = self.position as f32 / self.down as f32;
                self.gain = self.from + (self.floor - self.from) * x.min(1.0);
                if self.position >= self.down {
                    self.stage = 2;
                    self.position = 0;
                }
            }
            2 => {
                self.position += 1;
                let x = self.position as f32 / self.up as f32;
                self.gain = self.floor + (1.0 - self.floor) * x.min(1.0);
                if self.position >= self.up {
                    self.stage = 0;
                    self.gain = 1.0;
                }
            }
            _ => {}
        }
        self.gain
    }
}

enum Room {
    Convolution {
        convolution: Box<Convolution>,
        /// Frames of silence after which the output is exactly zero.
        ring: usize,
    },
    Algorithmic {
        node: Box<dyn AudioUnit>,
        filters: [Box<dyn AudioUnit>; 2],
    },
}
/// One reverb, fed by one orbit (or several identical, unducked ones).
pub struct ReverbUnit {
    pub config: Reverb,
    room: Room,
    predelay: Vec<[f32; 2]>,
    cursor: usize,
    pub input: [[f32; 2]; FX_BLOCK],
    pub output: [[f32; 2]; FX_BLOCK],
    idle: usize,
    /// The orbit whose duck stage the output passes through; `None` goes to the master.
    pub owner: Option<usize>,
}
/// Resample an impulse-response recording from `begin` at `speed`, scaled like Web Audio's
/// normalized convolver.
pub fn impulse_from_sample(sample: &Sample, begin: f32, speed: f32, sr: f32) -> [Vec<f32>; 2] {
    let len = sample.data.len();
    let start = (begin as f64 * len as f64).floor();
    let step = speed.abs() as f64 * sample.sample_rate as f64 / sr as f64;
    let region = (len as f64 - start).max(0.0);
    let frames = ((region / step) as usize).clamp(1, (sr * 10.0) as usize);
    let read = |data: &[f32], i: usize| -> f32 {
        let offset = i as f64 * step;
        let at = if speed < 0.0 {
            len as f64 - 1.0 - offset
        } else {
            start + offset
        };
        if at < start || at > (len - 1) as f64 {
            return 0.0;
        }
        let j = at.floor() as usize;
        let k = (j + 1).min(len - 1);
        let f = (at - j as f64) as f32;
        data[j] + (data[k] - data[j]) * f
    };
    let left: Vec<f32> = (0..frames).map(|i| read(&sample.data, i)).collect();
    let right: Vec<f32> = match &sample.right {
        Some(r) => (0..frames).map(|i| read(r, i)).collect(),
        None => left.clone(),
    };
    let energy: f64 = left.iter().chain(&right).map(|v| (*v as f64).powi(2)).sum();
    let rms = (energy / (2 * frames) as f64).sqrt().max(0.000125);
    let scale = (0.00125 * 44100.0 / sr as f64 / rms) as f32;
    [
        left.iter().map(|v| v * scale).collect(),
        right.iter().map(|v| v * scale).collect(),
    ]
}
impl ReverbUnit {
    pub fn new(
        config: &Reverb,
        assets: &[std::sync::Arc<Sample>],
        sr: f32,
        template: Option<&ReverbUnit>,
    ) -> Self {
        let (room, predelay) = match config {
            Reverb::Generated(settings) => {
                let (convolution, frames) = match template.map(|t| &t.room) {
                    Some(Room::Convolution { convolution, ring }) => {
                        (convolution.fresh_copy(), ring.saturating_sub(4096))
                    }
                    _ => {
                        let response = reverb_impulse(settings, sr as f64);
                        let frames = response[0].len();
                        (Convolution::from_response(&response), frames)
                    }
                };
                (
                    Room::Convolution {
                        convolution: Box::new(convolution),
                        ring: frames + 4096,
                    },
                    settings.pre_delay as f32,
                )
            }
            Reverb::Impulse {
                asset,
                begin,
                speed,
                predelay,
            } => {
                let convolution = match template.map(|t| &t.room) {
                    Some(Room::Convolution { convolution, .. }) => convolution.fresh_copy(),
                    _ => {
                        let response =
                            impulse_from_sample(&assets[*asset as usize], *begin, *speed, sr);
                        Convolution::from_response(&response)
                    }
                };
                (
                    Room::Convolution {
                        convolution: Box::new(convolution),
                        ring: (sr * 10.0) as usize + 4096,
                    },
                    *predelay,
                )
            }
            Reverb::Algorithmic { size, lowpass } => {
                // The v1 room: band-limited input into FunDSP's stereo reverb.
                let mut node: Box<dyn AudioUnit> = Box::new(reverb_stereo(10.0, *size, 0.65));
                node.set_sample_rate(sr as f64);
                node.allocate();
                let hz = lowpass.min(sr * 0.44);
                let mut filters: [Box<dyn AudioUnit>; 2] = [
                    Box::new(highpass_hz(180.0, 0.707) >> lowpass_hz(hz, 0.707)),
                    Box::new(highpass_hz(180.0, 0.707) >> lowpass_hz(hz, 0.707)),
                ];
                for f in &mut filters {
                    f.set_sample_rate(sr as f64);
                    f.allocate();
                }
                (Room::Algorithmic { node, filters }, 0.018)
            }
        };
        Self {
            config: config.clone(),
            room,
            predelay: vec![[0.0; 2]; (predelay * sr).round() as usize],
            cursor: 0,
            input: [[0.0; 2]; FX_BLOCK],
            output: [[0.0; 2]; FX_BLOCK],
            idle: usize::MAX / 2,
            owner: None,
        }
    }
    /// Whether this unit's prepared impulse can be copied for `config` at this rate.
    pub fn shares(&self, config: &Reverb) -> bool {
        &self.config == config && matches!(self.room, Room::Convolution { .. })
    }
    /// Turn the block's input into output; the input is cleared for the next block.
    pub fn process(&mut self, n: usize) {
        let silent = self.input[..n].iter().all(|f| f[0] == 0.0 && f[1] == 0.0);
        self.idle = if silent {
            self.idle.saturating_add(n)
        } else {
            0
        };
        self.output[..n].fill([0.0; 2]);
        match &mut self.room {
            Room::Convolution { convolution, ring } => {
                // After the impulse has rung out the output is exactly zero: skip the work.
                if self.idle > *ring + self.predelay.len() {
                    return;
                }
                for i in 0..n {
                    let delayed = if self.predelay.is_empty() {
                        self.input[i]
                    } else {
                        let value = self.predelay[self.cursor];
                        self.predelay[self.cursor] = self.input[i];
                        self.cursor = (self.cursor + 1) % self.predelay.len();
                        value
                    };
                    convolution.input[0][i] = delayed[0];
                    convolution.input[1][i] = delayed[1];
                }
                convolution.mix(&mut self.output[..n]);
            }
            Room::Algorithmic { node, filters } => {
                for i in 0..n {
                    let mut x = self.input[i];
                    for ch in 0..2 {
                        let mut out = [0.0];
                        filters[ch].tick(&[x[ch]], &mut out);
                        x[ch] = out[0];
                    }
                    let delayed = self.predelay[self.cursor];
                    self.predelay[self.cursor] = x;
                    self.cursor = (self.cursor + 1) % self.predelay.len();
                    let mut wet = [0.0; 2];
                    node.tick(&delayed, &mut wet);
                    self.output[i] = wet;
                }
            }
        }
        self.input[..n].fill([0.0; 2]);
    }
}

/// The orbit's settings over the loop, in frames.
pub struct Change {
    pub offset: u64,
    pub delaytime: f32,
    pub delayfeedback: f32,
    /// Index of the reverb unit, if the orbit has a reverb.
    pub unit: Option<usize>,
}

pub struct OrbitBus {
    pub dry: [[f32; 2]; FX_BLOCK],
    pub delay_send: [[f32; 2]; FX_BLOCK],
    pub room_send: [[f32; 2]; FX_BLOCK],
    pub duck_gain: [f32; FX_BLOCK],
    pub delay: Option<DelayLine>,
    pub duck: Duck,
    pub changes: Vec<Change>,
    /// Next change: (loop pass, index in `changes`), and its frame (`u64::MAX`: none).
    pub cursor: (u64, usize),
    pub next_change: u64,
    pub unit: Option<usize>,
    pub previous: Option<usize>,
    pub crossfade: f32,
    pub crossfade_step: f32,
    pub used: bool,
}
impl OrbitBus {
    pub fn apply(&mut self, change: usize, sr: f32, snap: bool) {
        let c = &self.changes[change];
        if let Some(delay) = &mut self.delay {
            if snap {
                delay.snap(c.delaytime, c.delayfeedback, sr);
            } else {
                delay.set(c.delaytime, c.delayfeedback, sr);
            }
        }
        if c.unit != self.unit {
            if snap {
                self.previous = None;
                self.crossfade = 1.0;
                self.crossfade_step = 0.0;
            } else {
                self.previous = self.unit;
                self.crossfade = 0.0;
                self.crossfade_step = 1.0 / (REVERB_FADE * sr);
            }
            self.unit = c.unit;
        } else if snap {
            self.previous = None;
            self.crossfade = 1.0;
            self.crossfade_step = 0.0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn delay_echoes_at_its_time_with_decaying_feedback() {
        let sr = 1000.0;
        let mut d = DelayLine::new(1.0, sr, 0.1, 0.5);
        let mut out = Vec::new();
        for i in 0..400 {
            out.push(d.tick(if i == 0 { [1.0, 1.0] } else { [0.0; 2] })[0]);
        }
        // The first echo comes after the delay time, each later one a 128-frame block
        // later as well (Web Audio's feedback latency, as in the reference).
        assert!((out[100] - 1.0).abs() < 1e-6);
        assert!(out[200].abs() < 1e-6);
        assert!((out[328] - 0.5).abs() < 1e-6);
        assert!(out[150].abs() < 1e-6);
    }
    #[test]
    fn delay_time_glides() {
        let sr = 1000.0;
        let mut d = DelayLine::new(1.0, sr, 0.1, 0.0);
        d.set(0.2, 0.0, sr);
        for _ in 0..25 {
            d.tick([0.0; 2]);
        }
        assert!((d.time - 150.0).abs() < 1.0, "{}", d.time);
        for _ in 0..50 {
            d.tick([0.0; 2]);
        }
        assert_eq!(d.time, 200.0);
    }
    #[test]
    fn duck_dips_then_recovers() {
        let mut duck = Duck::default();
        duck.trigger(0.8, 0.01, 0.1, 1000.0);
        let values: Vec<f32> = (0..120).map(|_| duck.tick()).collect();
        assert!((values[9] - 0.2).abs() < 1e-5);
        assert!((values[59] - 0.6).abs() < 1e-5);
        assert_eq!(values[115], 1.0);
    }
}
