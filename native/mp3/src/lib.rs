//! MP3 decoding for Walzer's Node scripts: `npm run render -- --fetch-samples` decodes the MP3
//! zones of soundfonts with it, where the browser uses `decodeAudioData`. Built to
//! `scripts/mp3.wasm` by `scripts/build-mp3.sh`; not part of the engine, and the browser
//! never loads it.
//!
//! One decode at a time: `mp3_decode` returns the frames per channel and keeps the result
//! until the next call, which `mp3_rate`, `mp3_left` and `mp3_right` read.

use std::cell::RefCell;

/// Mono or stereo PCM at the stream's own rate, encoder delay and padding trimmed when the
/// stream says how much there is (LAME/Lavc tag). `None` without audio.
///
/// Values are clamped to -1..1, the range the engine accepts: MP3 decoding can overshoot a
/// little. The bundled soundfont zones were clamped the same way when they were imported.
pub fn decode(bytes: &[u8]) -> Option<(u32, Vec<f32>, Option<Vec<f32>>)> {
    let mut decoded = nanomp3::decode_all::<f32>(bytes);
    let channels = usize::from(decoded.channels?.num());
    if decoded.samples.len() < channels || decoded.sample_rate == 0 {
        return None;
    }
    for v in &mut decoded.samples {
        *v = v.clamp(-1.0, 1.0);
    }
    if channels == 1 {
        return Some((decoded.sample_rate, decoded.samples, None));
    }
    let (left, right) = decoded
        .samples
        .chunks_exact(2)
        .map(|pair| (pair[0], pair[1]))
        .unzip();
    Some((decoded.sample_rate, left, Some(right)))
}

#[derive(Default)]
struct Output {
    rate: u32,
    left: Vec<f32>,
    right: Option<Vec<f32>>,
}

thread_local! {
    static OUTPUT: RefCell<Output> = RefCell::default();
}

#[no_mangle]
pub extern "C" fn mp3_alloc(len: usize) -> *mut u8 {
    let mut v = vec![0u8; len];
    let ptr = v.as_mut_ptr();
    std::mem::forget(v);
    ptr
}

/// # Safety
/// `ptr` must be null or a live allocation returned by `mp3_alloc(len)` with exactly the
/// same length.
#[no_mangle]
pub unsafe extern "C" fn mp3_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        drop(Vec::from_raw_parts(ptr, len, len));
    }
}

/// Decodes `len` bytes at `ptr`; returns the frames per channel, 0 when there is no audio.
///
/// # Safety
/// `ptr` must point to `len` readable bytes (an allocation from `mp3_alloc`).
#[no_mangle]
pub unsafe extern "C" fn mp3_decode(ptr: *const u8, len: usize) -> u32 {
    let bytes = std::slice::from_raw_parts(ptr, len);
    let output = match decode(bytes) {
        Some((rate, left, right)) => Output { rate, left, right },
        None => Output::default(),
    };
    let frames = output.left.len() as u32;
    OUTPUT.with(|o| *o.borrow_mut() = output);
    frames
}

#[no_mangle]
pub extern "C" fn mp3_rate() -> u32 {
    OUTPUT.with(|o| o.borrow().rate)
}

/// The left (or mono) channel of the last decode, `mp3_decode`'s count of f32 values.
#[no_mangle]
pub extern "C" fn mp3_left() -> *const f32 {
    OUTPUT.with(|o| o.borrow().left.as_ptr())
}

/// The right channel of the last decode, or null for mono.
#[no_mangle]
pub extern "C" fn mp3_right() -> *const f32 {
    OUTPUT.with(|o| {
        o.borrow()
            .right
            .as_ref()
            .map_or(std::ptr::null(), |r| r.as_ptr())
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn no_audio_is_none() {
        assert!(super::decode(b"").is_none());
        assert!(super::decode(b"RIFF....WAVE").is_none());
    }
}
