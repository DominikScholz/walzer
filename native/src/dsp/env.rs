//! Attack–hold–decay–sustain–release envelopes as closed-form functions of time, so a voice
//! picked up partway through (a jump) is exactly where straight playback would have it.

/// Times in seconds, sustain as a level 0–1.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Adsr {
    pub attack: f32,
    pub hold: f32,
    pub decay: f32,
    pub sustain: f32,
    pub release: f32,
    /// Exponential segments (fast at first) instead of straight lines.
    pub curved: bool,
}
impl Default for Adsr {
    fn default() -> Self {
        Self {
            attack: 0.0,
            hold: 0.0,
            decay: 0.0,
            sustain: 1.0,
            release: 0.0,
            curved: false,
        }
    }
}
/// Progress 0..1 along a segment, bent for exponential segments.
#[inline]
fn bend(x: f32, curved: bool) -> f32 {
    if curved {
        // 1 − e^(−5x), normalized to reach 1 at the end of the segment.
        (1.0 - (-5.0 * x).exp()) * (1.0 / (1.0 - (-5.0f32).exp()))
    } else {
        x
    }
}
impl Adsr {
    /// Level while the gate is open, `t` seconds after the onset.
    #[inline]
    pub fn held(&self, t: f32) -> f32 {
        if t < self.attack {
            return bend(t / self.attack, self.curved);
        }
        let t = t - self.attack - self.hold;
        if t < 0.0 {
            1.0
        } else if t < self.decay {
            1.0 + (self.sustain - 1.0) * bend(t / self.decay, self.curved)
        } else {
            self.sustain
        }
    }
    /// Level `t` seconds after the onset of a note whose gate closed after `gate` seconds
    /// (`f32::INFINITY` while it is open). The release starts from the level reached at
    /// the gate, so notes released during their attack or decay do not jump.
    #[inline]
    pub fn level(&self, t: f32, gate: f32) -> f32 {
        if t < gate {
            return self.held(t);
        }
        let from = self.held(gate);
        let x = t - gate;
        if x >= self.release {
            0.0
        } else {
            from * (1.0 - bend(x / self.release, self.curved))
        }
    }
    /// Seconds from the onset to silence for a gate of `gate` seconds.
    pub fn length(&self, gate: f32) -> f32 {
        gate + self.release
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn linear_segments_at_sampled_times() {
        let e = Adsr {
            attack: 0.1,
            hold: 0.05,
            decay: 0.2,
            sustain: 0.5,
            release: 0.4,
            curved: false,
        };
        let gate = 1.0;
        let close = |a: f32, b: f32| (a - b).abs() < 1e-5;
        assert!(close(e.level(0.0, gate), 0.0));
        assert!(close(e.level(0.05, gate), 0.5));
        assert!(close(e.level(0.12, gate), 1.0)); // hold
        assert!(close(e.level(0.25, gate), 0.75)); // halfway through the decay
        assert!(close(e.level(0.8, gate), 0.5)); // sustain
        assert!(close(e.level(1.2, gate), 0.25)); // halfway through the release
        assert!(close(e.level(1.4, gate), 0.0));
        // A gate closing during the attack releases from the level reached.
        assert!(close(e.level(0.05, 0.05), 0.5));
        assert!(close(e.level(0.25, 0.05), 0.25));
    }
    #[test]
    fn curved_segments_start_fast_and_meet_the_same_points() {
        let e = Adsr {
            attack: 0.0,
            decay: 1.0,
            sustain: 0.0,
            curved: true,
            ..Adsr::default()
        };
        assert!(e.held(0.2) < 0.5);
        assert!(e.held(1.0).abs() < 1e-6);
        assert!((e.held(0.0) - 1.0).abs() < 1e-6);
    }
}
