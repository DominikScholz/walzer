//! The Score v2 engine: events scheduled loop after loop on one timeline, a shared voice pool
//! with a polyphony cap, orbit buses, track fades and the master stage.
pub mod controls;
mod orbit;
pub mod score;
mod voice;

use crate::dsp::convolution::FX_BLOCK;
use crate::effects::MasterProcessor;
use crate::{Samples, MAX_BLOCK};
use fundsp::prelude32::{highpass_hz, AudioUnit};
use orbit::{Change, DelayLine, Duck, OrbitBus, ReverbUnit};
use score::{Score, TrackConfig};
use voice::{Layout, Scratch, Shared, Voice};

pub use voice::PICKUP_FADE;

/// Voices beyond the cap that may still be fading out.
const FADE_RESERVE: usize = 32;
/// Duck triggers one block can hold; more are dropped.
const MAX_TRIGGERS: usize = 1024;
/// Event occurrences a jump looks back through for notes still sounding.
const MAX_LOOKBACK: usize = 200_000;

/// Where each loop pass starts on the timeline. Pass k starts at round(k · seconds · rate),
/// so long playback never drifts from the score's tempo.
#[derive(Clone, Copy)]
struct Timeline {
    frames: f64,
    looping: bool,
}
impl Timeline {
    fn start(&self, pass: u64) -> u64 {
        (pass as f64 * self.frames).round() as u64
    }
    fn pass_of(&self, frame: u64) -> u64 {
        if !self.looping {
            return 0;
        }
        let mut k = (frame as f64 / self.frames).floor() as u64;
        while k > 0 && self.start(k) > frame {
            k -= 1;
        }
        while self.start(k + 1) <= frame {
            k += 1;
        }
        k
    }
}

/// Frame of an orbit's next change.
fn next_change(timeline: &Timeline, looping: bool, orbit: &OrbitBus) -> u64 {
    let (pass, index) = orbit.cursor;
    if index >= orbit.changes.len() || (!looping && pass > 0) {
        u64::MAX
    } else {
        timeline.start(pass) + orbit.changes[index].offset
    }
}

struct TrackState {
    config: TrackConfig,
    /// Live multiplier on the written gain (a mixer fader), 1 unless a host sets one.
    trim: f32,
    gain: f32,
    target: f32,
}

#[derive(Clone, Copy)]
struct Trigger {
    offset: u32,
    orbit: u16,
    depth: f32,
    attack: f32,
    onset: f32,
}

pub struct Engine {
    sr: f32,
    score: Score,
    layout: Layout,
    /// Per event: onset within the loop, and how long it sounds (frames).
    offsets: Vec<u64>,
    extents: Vec<u64>,
    max_extent: u64,
    timeline: Timeline,
    voices: Vec<Voice>,
    cap: usize,
    frame: u64,
    length: u64,
    cut: u64,
    /// Next event to start: (loop pass, index).
    cursor: (u64, usize),
    tracks: Vec<TrackState>,
    track_gains: Vec<[f32; FX_BLOCK]>,
    orbits: Vec<OrbitBus>,
    units: Vec<ReverbUnit>,
    triggers: Vec<Trigger>,
    scratch: Box<Scratch>,
    mix: [[f32; 2]; FX_BLOCK],
    master: Option<MasterProcessor>,
    dc_filters: [Box<dyn AudioUnit>; 2],
    output: Vec<f32>,
    pickups: Vec<(u64, u32)>,
    intensity: f32,
    smoothing: f32,
}

impl Engine {
    /// Load a Score v2 document. `shared` are recordings of a running engine (either
    /// version); `template` a running v2 engine whose prepared reverbs may be copied.
    pub fn from_json(
        json: &str,
        sample_rate: f64,
        samples: Samples,
        shared: Option<&Samples>,
        template: Option<&Engine>,
    ) -> Result<Self, String> {
        if !(1000.0..=96000.0).contains(&sample_rate) {
            return Err("Sample rate must be between 1000 and 96000".into());
        }
        let score = score::parse(json, samples, shared)?;
        Ok(Self::build(score, sample_rate as f32, template))
    }

    fn build(score: Score, sr: f32, template: Option<&Engine>) -> Self {
        let timeline = Timeline {
            frames: score.seconds * sr as f64,
            looping: score.looping,
        };
        let offsets: Vec<u64> = score
            .events
            .iter()
            .map(|e| (e.t * sr as f64).round() as u64)
            .collect();
        let extents: Vec<u64> = score
            .events
            .iter()
            .map(|e| (Voice::extent(&score, e, sr) * sr as f64).ceil() as u64 + 1)
            .collect();
        let max_extent = extents.iter().copied().max().unwrap_or(0);
        let layout = Layout::for_score(&score, sr);
        let pool = score.max_polyphony + FADE_RESERVE;
        let voices = (0..pool).map(|_| Voice::new(layout.total())).collect();

        // Reverbs: one unit per distinct configuration, shared by unducked orbits; a ducked
        // orbit gets its own units so ducking does not reach other orbits.
        let mut units: Vec<ReverbUnit> = Vec::new();
        let mut orbits = Vec::new();
        for (index, plan) in score.orbits.iter().enumerate() {
            let owner = plan.ducked.then_some(index);
            let mut changes = Vec::new();
            for (t, state) in &plan.states {
                let unit = plan.has_reverb.then(|| {
                    units
                        .iter()
                        .position(|u| u.config == state.reverb && u.owner == owner)
                        .unwrap_or_else(|| {
                            let source = template.and_then(|t| {
                                (t.sr == sr)
                                    .then(|| t.units.iter().find(|u| u.shares(&state.reverb)))
                                    .flatten()
                            });
                            let mut unit =
                                ReverbUnit::new(&state.reverb, &score.assets, sr, source);
                            unit.owner = owner;
                            units.push(unit);
                            units.len() - 1
                        })
                });
                changes.push(Change {
                    offset: (t * sr as f64).round() as u64,
                    delaytime: state.delaytime,
                    delayfeedback: state.delayfeedback,
                    unit,
                });
            }
            let delay = plan.has_delay.then(|| {
                let max = plan
                    .states
                    .iter()
                    .map(|(_, s)| s.delaytime)
                    .fold(0.0, f32::max);
                let first = &plan.states[0].1;
                DelayLine::new(max, sr, first.delaytime, first.delayfeedback)
            });
            let used = score.events.iter().any(|e| e.orbit as usize == index);
            let mut bus = OrbitBus {
                dry: [[0.0; 2]; FX_BLOCK],
                delay_send: [[0.0; 2]; FX_BLOCK],
                room_send: [[0.0; 2]; FX_BLOCK],
                duck_gain: [1.0; FX_BLOCK],
                delay,
                duck: Duck::default(),
                changes,
                cursor: (0, 1),
                next_change: u64::MAX,
                unit: None,
                previous: None,
                crossfade: 1.0,
                crossfade_step: 0.0,
                used: used || plan.ducked,
            };
            bus.apply(0, sr, true);
            bus.next_change = next_change(&timeline, score.looping, &bus);
            orbits.push(bus);
        }
        let mut dc_filters: [Box<dyn AudioUnit>; 2] = [
            Box::new(highpass_hz(5.0, 0.707)),
            Box::new(highpass_hz(5.0, 0.707)),
        ];
        for filter in &mut dc_filters {
            filter.set_sample_rate(sr as f64);
            filter.allocate();
        }
        let length = if score.looping {
            u64::MAX
        } else {
            ((score.seconds + score.tail) * sr as f64) as u64
        };
        let tracks: Vec<TrackState> = score
            .tracks
            .iter()
            .map(|c| TrackState {
                config: c.clone(),
                trim: 1.0,
                gain: c.gain,
                target: c.gain,
            })
            .collect();
        let mut engine = Self {
            sr,
            layout,
            offsets,
            extents,
            max_extent,
            timeline,
            voices,
            cap: score.max_polyphony,
            frame: 0,
            length,
            cut: u64::MAX,
            cursor: (0, 0),
            track_gains: vec![[0.0; FX_BLOCK]; tracks.len()],
            tracks,
            orbits,
            units,
            triggers: Vec::with_capacity(MAX_TRIGGERS),
            scratch: Box::default(),
            mix: [[0.0; 2]; FX_BLOCK],
            master: score
                .master
                .clone()
                .map(|m| MasterProcessor::new(m, sr as f64)),
            dc_filters,
            output: vec![0.0; MAX_BLOCK * 2],
            pickups: Vec::with_capacity(pool),
            intensity: 0.7,
            smoothing: 1.0 - (-1.0 / (0.02 * sr)).exp(),
            score,
        };
        engine.set_intensity(0.7);
        for t in &mut engine.tracks {
            t.gain = t.target;
        }
        engine
    }

    pub fn samples(&self) -> &Samples {
        &self.score.samples
    }
    pub fn sample_rate(&self) -> f32 {
        self.sr
    }
    pub fn score(&self) -> &Score {
        &self.score
    }
    pub fn length_frames(&self) -> u64 {
        self.length
    }
    pub fn timeline_frame(&self) -> u64 {
        self.frame
    }
    pub fn is_looping(&self) -> bool {
        self.score.looping
    }
    pub fn loop_seconds(&self) -> f64 {
        self.score.seconds
    }
    /// Frames into the current loop (or from the start of a one-shot score).
    pub fn position(&self) -> u64 {
        self.frame - self.timeline.start(self.timeline.pass_of(self.frame))
    }
    pub fn loop_count(&self) -> u64 {
        self.timeline.pass_of(self.frame)
    }
    pub fn active_voices(&self) -> usize {
        self.voices.iter().filter(|v| v.active).count()
    }
    pub fn set_intensity(&mut self, value: f32) {
        if !value.is_finite() {
            return;
        }
        self.intensity = value.clamp(0.0, 1.0);
        self.retarget();
    }
    /// Scale track `index`'s level live, like a mixer fader (0–4, 1 plays it as written).
    /// The change glides over about 20 ms; notes already sounding follow it.
    pub fn set_track_trim(&mut self, index: usize, value: f32) {
        if let Some(t) = self.tracks.get_mut(index) {
            if value.is_finite() {
                t.trim = value.clamp(0.0, 4.0);
                self.retarget();
            }
        }
    }
    fn retarget(&mut self) {
        for t in &mut self.tracks {
            let threshold = t.config.intensity;
            let x = ((self.intensity - threshold + 0.12) / 0.24).clamp(0.0, 1.0);
            t.target = t.config.gain
                * t.trim
                * if threshold == 0.0 {
                    1.0
                } else {
                    x * x * (3.0 - 2.0 * x)
                };
            if self.frame == 0 {
                t.gain = t.target;
            }
        }
    }
    pub fn cut(&mut self, frame: u64) {
        self.cut = frame;
    }
    /// Play until the end of pass `current + loops − 1`, then ring for `tail` seconds.
    pub fn finish_after(&mut self, loops: u64, tail: f64) {
        let tail = if tail.is_finite() {
            tail.clamp(0.0, 15.0)
        } else {
            return;
        };
        let tail = (tail * self.sr as f64) as u64;
        if self.score.looping {
            let end = self
                .timeline
                .start(self.timeline.pass_of(self.frame) + loops.max(1));
            self.cut = self.cut.min(end);
            self.length = end + tail;
        } else {
            self.length = (self.score.seconds * self.sr as f64) as u64 + tail;
        }
    }
    pub fn fade_voices(&mut self) {
        for v in &mut self.voices {
            if v.active {
                v.fade_out(self.frame, self.sr);
            }
        }
    }

    fn event_frame(&self, (pass, index): (u64, usize)) -> u64 {
        self.timeline.start(pass) + self.offsets[index]
    }
    /// The first event occurrence at or after `frame`.
    fn first_at(&self, frame: u64) -> (u64, usize) {
        let count = self.offsets.len();
        if count == 0 {
            return (0, 0);
        }
        let pass = self.timeline.pass_of(frame);
        let start = self.timeline.start(pass);
        let index = self.offsets.partition_point(|o| start + o < frame);
        if index == count && self.score.looping {
            (pass + 1, 0)
        } else {
            (pass, index)
        }
    }
    fn next_frame(&self) -> u64 {
        let (pass, index) = self.cursor;
        if index >= self.offsets.len() || (!self.score.looping && pass > 0) {
            return u64::MAX;
        }
        self.event_frame(self.cursor)
    }
    fn advance(&mut self) {
        self.cursor.1 += 1;
        if self.cursor.1 >= self.offsets.len() && self.score.looping {
            self.cursor = (self.cursor.0 + 1, 0);
        }
    }

    /// Move an idle engine to `frame` for a hand-over, starting only events at or after
    /// `first_event`. Orbit settings and track gains snap to that position.
    pub fn seek(&mut self, frame: u64, first_event: u64) {
        self.frame = frame;
        self.cursor = self.first_at(first_event);
        for t in &mut self.tracks {
            t.gain = t.target;
        }
        let pass = self.timeline.pass_of(frame);
        let start = self.timeline.start(pass);
        let looping = self.score.looping;
        let sr = self.sr;
        for orbit in &mut self.orbits {
            let within = frame - start;
            let current = orbit
                .changes
                .partition_point(|c| c.offset <= within)
                .saturating_sub(1);
            orbit.apply(current, sr, true);
            orbit.cursor = if current + 1 < orbit.changes.len() {
                (pass, current + 1)
            } else if looping {
                (pass + 1, 0)
            } else {
                (pass, orbit.changes.len())
            };
            orbit.duck = Duck::default();
            orbit.next_change = next_change(&self.timeline, looping, orbit);
        }
    }

    /// Jump to `frame` and pick up the notes sounding there, as straight playback from the
    /// start of the timeline would have them (on the first pass, notes from a previous pass
    /// do not exist; jump to `frame + loop` to hear those as well). Allocation-free.
    pub fn jump(&mut self, frame: u64) {
        for v in &mut self.voices {
            v.active = false;
        }
        self.seek(frame, frame);
        if self.offsets.is_empty() {
            return;
        }
        // Walk back through earlier occurrences while they can still sound.
        self.pickups.clear();
        let (mut pass, mut index) = self.cursor;
        let mut scanned = 0;
        loop {
            if index == 0 {
                if pass == 0 || !self.score.looping {
                    break;
                }
                pass -= 1;
                index = self.offsets.len();
            }
            index -= 1;
            scanned += 1;
            let onset = self.event_frame((pass, index));
            if onset >= frame {
                continue;
            }
            if onset + self.max_extent <= frame || scanned > MAX_LOOKBACK {
                break;
            }
            if onset + self.extents[index] > frame && self.pickups.len() < self.pickups.capacity() {
                self.pickups.push((onset, index as u32));
            }
        }
        // Start them in playing order so cut groups and the voice cap act as they would have.
        let mut pickups = std::mem::take(&mut self.pickups);
        for &(onset, index) in pickups.iter().rev() {
            if let Some(slot) = self.start_event(index as usize, onset, true, false) {
                let shared = Shared {
                    sr: self.sr,
                    score: &self.score,
                    layout: &self.layout,
                };
                self.voices[slot].pick_up(&shared, frame - onset);
            }
        }
        pickups.clear();
        self.pickups = pickups;
    }

    /// Start event `index` at `frame`: duck triggers, cut groups, the voice cap, then a voice.
    fn start_event(
        &mut self,
        index: usize,
        frame: u64,
        pickup: bool,
        silent: bool,
    ) -> Option<usize> {
        let e = &self.score.events[index];
        if !pickup {
            let offset = frame.saturating_sub(self.frame) as u32;
            for d in self.score.event_ducks(e) {
                if self.triggers.len() < MAX_TRIGGERS {
                    self.triggers.push(Trigger {
                        offset,
                        orbit: d.orbit,
                        depth: d.depth,
                        attack: d.attack,
                        onset: d.onset,
                    });
                }
            }
        }
        if let Some(group) = e.cut {
            for v in &mut self.voices {
                if v.active && v.cut == Some(group) && v.onset <= frame {
                    v.choke(frame);
                }
            }
        }
        if !e.audible || silent {
            return None;
        }
        let sounding = self.voices.iter().filter(|v| v.active && !v.fading).count();
        if sounding >= self.cap {
            let oldest = self
                .voices
                .iter_mut()
                .filter(|v| v.active && !v.fading)
                .min_by_key(|v| v.onset);
            if let Some(v) = oldest {
                v.fade_out(frame, self.sr);
            }
        }
        let slot = match self.voices.iter().position(|v| !v.active) {
            Some(slot) => slot,
            // Every slot is busy: take the voice that is furthest into its fade.
            None => self
                .voices
                .iter()
                .enumerate()
                .min_by_key(|(_, v)| (!v.fading, v.onset))
                .map(|(i, _)| i)?,
        };
        let shared = Shared {
            sr: self.sr,
            score: &self.score,
            layout: &self.layout,
        };
        self.voices[slot].start(&shared, index, frame);
        Some(slot)
    }

    /// Interleaved stereo output; allocation-free after load. Any block size.
    pub fn process(&mut self, output: &mut [f32]) {
        let (frames, remainder) = output.as_chunks_mut::<2>();
        remainder.fill(0.0);
        for chunk in frames.chunks_mut(FX_BLOCK) {
            let count = self
                .length
                .saturating_sub(self.frame)
                .min(chunk.len() as u64) as usize;
            chunk[count..].fill([0.0; 2]);
            if count > 0 {
                self.render_chunk(&mut chunk[..count]);
            }
        }
    }

    fn render_chunk(&mut self, out: &mut [[f32; 2]]) {
        let n = out.len();
        let f0 = self.frame;
        let end = f0 + n as u64;
        let sr = self.sr;
        // Track gains, smoothed towards their intensity targets.
        for (t, gains) in self.tracks.iter_mut().zip(&mut self.track_gains) {
            for g in &mut gains[..n] {
                t.gain += (t.target - t.gain) * self.smoothing;
                *g = t.gain;
            }
        }
        // Events starting in this block. Each block starts at most as many voices as the pool
        // holds (more would only steal each other); the rest still duck and choke.
        self.triggers.clear();
        let mut started = 0;
        loop {
            let at = self.next_frame();
            if at >= end || at >= self.cut {
                break;
            }
            let index = self.cursor.1;
            self.advance();
            let silent = started >= self.voices.len();
            if self.start_event(index, at.max(f0), false, silent).is_some() {
                started += 1;
            }
        }
        for orbit in &mut self.orbits {
            orbit.dry[..n].fill([0.0; 2]);
            orbit.delay_send[..n].fill([0.0; 2]);
            orbit.room_send[..n].fill([0.0; 2]);
        }
        // Voices into their orbits' sums and sends.
        let shared = Shared {
            sr,
            score: &self.score,
            layout: &self.layout,
        };
        for voice in &mut self.voices {
            if !voice.active {
                continue;
            }
            let (a, b) = voice.render(&shared, f0, n, &mut self.scratch);
            if a >= b {
                continue;
            }
            let gains = &self.track_gains[voice.track as usize];
            let orbit = &mut self.orbits[voice.orbit as usize];
            let [dry, delay, room] = voice.sends;
            let out = &self.scratch.out;
            for (k, (bus, send)) in [
                (&mut orbit.dry, dry),
                (&mut orbit.delay_send, delay),
                (&mut orbit.room_send, room),
            ]
            .into_iter()
            .enumerate()
            {
                if send == 0.0
                    || (k == 1 && orbit.delay.is_none())
                    || (k == 2 && orbit.unit.is_none() && orbit.previous.is_none())
                {
                    continue;
                }
                for i in a..b {
                    let g = gains[i] * send;
                    bus[i][0] += out[0][i] * g;
                    bus[i][1] += out[1][i] * g;
                }
            }
        }
        // Orbit changes, ducking, delays and reverb sends, frame by frame.
        let timeline = self.timeline;
        let looping = self.score.looping;
        for (index, orbit) in self.orbits.iter_mut().enumerate() {
            if !orbit.used {
                continue;
            }
            let mut next_trigger = 0;
            for i in 0..n {
                let frame = f0 + i as u64;
                while orbit.next_change <= frame {
                    let change = orbit.cursor.1;
                    orbit.apply(change, sr, false);
                    orbit.cursor.1 += 1;
                    if orbit.cursor.1 >= orbit.changes.len() && looping {
                        orbit.cursor = (orbit.cursor.0 + 1, 0);
                    }
                    orbit.next_change = next_change(&timeline, looping, orbit);
                }
                // Triggers are in time order.
                while next_trigger < self.triggers.len()
                    && self.triggers[next_trigger].offset as usize <= i
                {
                    let t = self.triggers[next_trigger];
                    if t.orbit as usize == index {
                        orbit.duck.trigger(t.depth, t.onset, t.attack, sr);
                    }
                    next_trigger += 1;
                }
                orbit.duck_gain[i] = orbit.duck.tick();
                if let Some(delay) = &mut orbit.delay {
                    let echo = delay.tick(orbit.delay_send[i]);
                    orbit.dry[i][0] += echo[0];
                    orbit.dry[i][1] += echo[1];
                }
                let send = orbit.room_send[i];
                if send != [0.0; 2] || orbit.previous.is_some() {
                    let x = orbit.crossfade;
                    if let Some(u) = orbit.unit {
                        let unit = &mut self.units[u];
                        unit.input[i][0] += send[0] * x;
                        unit.input[i][1] += send[1] * x;
                    }
                    if let Some(p) = orbit.previous {
                        let unit = &mut self.units[p];
                        unit.input[i][0] += send[0] * (1.0 - x);
                        unit.input[i][1] += send[1] * (1.0 - x);
                    }
                }
                if orbit.crossfade_step != 0.0 {
                    orbit.crossfade = (orbit.crossfade + orbit.crossfade_step).min(1.0);
                    if orbit.crossfade >= 1.0 {
                        orbit.crossfade_step = 0.0;
                        orbit.previous = None;
                    }
                }
            }
        }
        for unit in &mut self.units {
            unit.process(n);
        }
        // Orbit sums (with their own reverbs) through the duck stage, shared reverbs direct.
        self.mix[..n].fill([0.0; 2]);
        for (index, orbit) in self.orbits.iter_mut().enumerate() {
            if !orbit.used {
                continue;
            }
            for unit in self.units.iter().filter(|u| u.owner == Some(index)) {
                for i in 0..n {
                    orbit.dry[i][0] += unit.output[i][0];
                    orbit.dry[i][1] += unit.output[i][1];
                }
            }
            for i in 0..n {
                let g = orbit.duck_gain[i];
                self.mix[i][0] += orbit.dry[i][0] * g;
                self.mix[i][1] += orbit.dry[i][1] * g;
            }
        }
        for unit in self.units.iter().filter(|u| u.owner.is_none()) {
            for i in 0..n {
                self.mix[i][0] += unit.output[i][0];
                self.mix[i][1] += unit.output[i][1];
            }
        }
        // Master.
        for (frame, mixed) in out.iter_mut().zip(&self.mix[..n]) {
            if let Some(master) = &mut self.master {
                *frame = master.tick(*mixed);
            } else {
                for ch in 0..2 {
                    let mut filtered = [0.0];
                    self.dc_filters[ch].tick(&[mixed[ch] * 0.65], &mut filtered);
                    frame[ch] = filtered[0].tanh();
                }
            }
        }
        self.frame = end;
    }

    pub(crate) fn render_block(&mut self, frames: usize) -> *const f32 {
        let mut output = std::mem::take(&mut self.output);
        self.process(&mut output[..frames.min(MAX_BLOCK) * 2]);
        self.output = output;
        self.output.as_ptr()
    }
}
