//! C ABI over [`Engine`], used by native hosts and by the browser AudioWorklet (WASM).
use crate::{
    Engine, Sample, Samples, MAX_BLOCK, MAX_JSON, MAX_SAMPLE_FRAMES, MAX_STAGED, OVER_BUDGET,
    SAMPLE_BUDGET,
};
use std::sync::Arc;

/// Opaque C ABI handle. Hosts must serialize access to each handle (including controls).
/// Create/load outside the audio callback. Rendering is allocation-free.
pub struct MusicHandle {
    engine: Option<Engine>,
    error: Vec<u8>,
    /// Recordings staged by `music_sample` for the next load.
    samples: Samples,
}
#[no_mangle]
pub extern "C" fn music_new() -> *mut MusicHandle {
    Box::into_raw(Box::new(MusicHandle {
        engine: None,
        error: Vec::new(),
        samples: Samples::new(),
    }))
}
#[no_mangle]
/// # Safety
/// `handle` must be null or a live pointer returned by `music_new`, with no concurrent
/// access or outstanding references to its buffers. Destroy each handle only once.
pub unsafe extern "C" fn music_destroy(handle: *mut MusicHandle) {
    if !handle.is_null() {
        drop(Box::from_raw(handle));
    }
}
#[no_mangle]
pub extern "C" fn music_alloc(len: usize) -> *mut u8 {
    let mut v = vec![0u8; len];
    let ptr = v.as_mut_ptr();
    std::mem::forget(v);
    ptr
}
#[no_mangle]
/// # Safety
/// `ptr` must be null or a live allocation returned by `music_alloc(len)` with exactly
/// the same length. Do not retain references to the allocation after this call.
pub unsafe extern "C" fn music_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        drop(Vec::from_raw_parts(ptr, len, len));
    }
}
/// Load JSON into `state`, consuming its staged recordings whether or not the load succeeds.
unsafe fn load(
    state: &mut MusicHandle,
    source: Option<&Engine>,
    ptr: *const u8,
    len: usize,
    sample_rate: f64,
) -> i32 {
    let samples = std::mem::take(&mut state.samples);
    let result = std::str::from_utf8(std::slice::from_raw_parts(ptr, len))
        .map_err(|e| e.to_string())
        .and_then(|s| Engine::from_json_with(s, sample_rate, samples, source));
    match result {
        Ok(engine) => {
            state.engine = Some(engine);
            state.error.clear();
            0
        }
        Err(e) => {
            state.error = e.into_bytes();
            -1
        }
    }
}
#[no_mangle]
/// Stage one recording for the next `music_load` or `music_load_live` on this handle, which
/// consumes it. Programs name it by `id` (UTF-8) in a patch's `sample`. `left` and `right`
/// each hold `frames` native-endian f32 values within -1..1; `right` is null for mono.
/// # Safety
/// `handle` must be a live, exclusively accessed engine handle. `id` must point to `id_len`
/// readable bytes, and each non-null channel to `frames` readable f32 values (any alignment).
pub unsafe extern "C" fn music_sample(
    handle: *mut MusicHandle,
    id: *const u8,
    id_len: usize,
    sample_rate: f32,
    left: *const f32,
    right: *const f32,
    frames: usize,
) -> i32 {
    let Some(state) = handle.as_mut() else {
        return -1;
    };
    let staged: usize = state.samples.values().map(|s| s.values()).sum();
    let values = frames.saturating_mul(if right.is_null() { 1 } else { 2 });
    let result = if id.is_null() || left.is_null() || id_len > 256 {
        Err("Invalid sample asset".to_string())
    } else if frames > MAX_SAMPLE_FRAMES || staged + values > SAMPLE_BUDGET {
        // Bound what a handle holds before a load validates the rest.
        Err(OVER_BUDGET.to_string())
    } else if state.samples.len() >= MAX_STAGED {
        Err("Score exceeds instrument/sample limits".to_string())
    } else {
        std::str::from_utf8(std::slice::from_raw_parts(id, id_len)).map_err(|e| e.to_string())
    };
    match result {
        Ok(id) => {
            let channel = |ptr: *const f32| -> Vec<f32> {
                (0..frames).map(|i| ptr.add(i).read_unaligned()).collect()
            };
            let sample = Sample {
                sample_rate,
                data: channel(left),
                right: (!right.is_null()).then(|| channel(right)),
            };
            state.samples.insert(id.to_string(), Arc::new(sample));
            0
        }
        Err(e) => {
            state.error = e.into_bytes();
            -1
        }
    }
}
#[no_mangle]
/// # Safety
/// `handle` must be a live, exclusively accessed engine handle. `ptr` must point to
/// at least `len` initialized readable bytes for this call. Load off the audio thread.
pub unsafe extern "C" fn music_load(
    handle: *mut MusicHandle,
    ptr: *const u8,
    len: usize,
    sample_rate: f64,
) -> i32 {
    if handle.is_null() || ptr.is_null() || len > MAX_JSON {
        return -1;
    }
    load(&mut *handle, None, ptr, len, sample_rate)
}
#[no_mangle]
/// Load a live replacement that shares samples (omitted from the JSON) with `source`.
/// # Safety
/// As `music_load`; `source` must be null or a live handle distinct from `handle`.
pub unsafe extern "C" fn music_load_live(
    handle: *mut MusicHandle,
    source: *const MusicHandle,
    ptr: *const u8,
    len: usize,
    sample_rate: f64,
) -> i32 {
    if handle.is_null() || ptr.is_null() || len > MAX_JSON || std::ptr::eq(handle, source) {
        return -1;
    }
    let shared = source.as_ref().and_then(|s| s.engine.as_ref());
    load(&mut *handle, shared, ptr, len, sample_rate)
}
#[no_mangle]
/// # Safety
/// `handle` must be null or a live handle with exclusive access for this call.
/// Frames are passed as f64 so JavaScript hosts avoid BigInt; fractions are truncated.
/// Frames count on the engine's timeline (see `music_frame`).
pub unsafe extern "C" fn music_seek(handle: *mut MusicHandle, frame: f64, first_event: f64) {
    if let Some(e) = handle.as_mut().and_then(|h| h.engine.as_mut()) {
        if frame.is_finite() && first_event.is_finite() {
            e.seek(frame.max(0.0) as u64, first_event.max(0.0) as u64);
        }
    }
}
#[no_mangle]
/// # Safety
/// `handle` must be null or a live handle with exclusive access for this call.
/// Jumps to `frame` and picks up the notes sounding there; see `Engine::jump`.
pub unsafe extern "C" fn music_jump(handle: *mut MusicHandle, frame: f64) {
    if let Some(e) = handle.as_mut().and_then(|h| h.engine.as_mut()) {
        if frame.is_finite() {
            e.jump(frame.max(0.0) as u64);
        }
    }
}
#[no_mangle]
/// # Safety
/// `handle` must be null or a live handle with exclusive access for this call.
/// Fades the sounding notes out, leaving echoes and reverberation; see `Engine::fade_voices`.
pub unsafe extern "C" fn music_fade_voices(handle: *mut MusicHandle) {
    if let Some(e) = handle.as_mut().and_then(|h| h.engine.as_mut()) {
        e.fade_voices();
    }
}
#[no_mangle]
/// # Safety
/// `handle` must be null or a live handle with exclusive access for this call.
pub unsafe extern "C" fn music_cut(handle: *mut MusicHandle, frame: f64) {
    if let Some(e) = handle.as_mut().and_then(|h| h.engine.as_mut()) {
        if !frame.is_nan() {
            e.cut(frame.max(0.0) as u64);
        }
    }
}
#[no_mangle]
/// # Safety
/// `handle` must be null or a live handle with no concurrent mutation or destruction.
pub unsafe extern "C" fn music_active_voices(handle: *const MusicHandle) -> u32 {
    handle
        .as_ref()
        .and_then(|h| h.engine.as_ref())
        .map_or(0, |e| e.active_voices() as u32)
}
#[no_mangle]
/// # Safety
/// `handle` must be a live, exclusively accessed engine handle. Read or copy the
/// returned buffer before rendering, loading or destroying this handle again.
pub unsafe extern "C" fn music_render(handle: *mut MusicHandle, frames: usize) -> *const f32 {
    if handle.is_null() || frames > MAX_BLOCK {
        return std::ptr::null();
    }
    (*handle)
        .engine
        .as_mut()
        .map_or(std::ptr::null(), |e| e.render_block(frames))
}
#[no_mangle]
/// # Safety
/// `handle` must be null or a live handle with exclusive access for this call.
pub unsafe extern "C" fn music_intensity(handle: *mut MusicHandle, value: f32) {
    if !handle.is_null() && value.is_finite() {
        if let Some(e) = (*handle).engine.as_mut() {
            e.set_intensity(value);
        }
    }
}
#[no_mangle]
/// Scale track `index` (in score order) live, like a mixer fader: 1 plays it as written,
/// 0 silences it, up to 4. The level glides there over about 20 ms.
/// # Safety
/// `handle` must be null or a live handle with exclusive access for this call.
pub unsafe extern "C" fn music_track_trim(handle: *mut MusicHandle, index: u32, value: f32) {
    if !handle.is_null() && value.is_finite() {
        if let Some(e) = (*handle).engine.as_mut() {
            e.set_track_trim(index as usize, value);
        }
    }
}
#[no_mangle]
/// Seconds into the song, or into the current loop of a looping v2 score.
/// # Safety
/// `handle` must be null or a live handle with no concurrent mutation or destruction.
pub unsafe extern "C" fn music_position(handle: *const MusicHandle) -> f64 {
    if handle.is_null() {
        return 0.0;
    }
    (*handle)
        .engine
        .as_ref()
        .map_or(0.0, |e| e.position() as f64 / e.sample_rate() as f64)
}
#[no_mangle]
/// # Safety
/// `handle` must be null or a live handle with no concurrent mutation. The error
/// bytes remain valid only until the next load or destruction of this handle.
pub unsafe extern "C" fn music_error_ptr(handle: *const MusicHandle) -> *const u8 {
    if handle.is_null() {
        return std::ptr::null();
    }
    (*handle).error.as_ptr()
}
#[no_mangle]
/// # Safety
/// `handle` must be null or a live handle with no concurrent mutation or destruction.
pub unsafe extern "C" fn music_error_len(handle: *const MusicHandle) -> usize {
    if handle.is_null() {
        return 0;
    }
    (*handle).error.len()
}

unsafe fn engine<'a>(handle: *const MusicHandle) -> Option<&'a Engine> {
    handle.as_ref().and_then(|h| h.engine.as_ref())
}
#[no_mangle]
/// Frames rendered since the start of the engine's timeline, across loops: the frame that
/// `music_seek`, `music_jump` and `music_cut` address. Equal to `music_position` × rate for
/// v1 and one-shot scores.
/// # Safety
/// `handle` must be null or a live handle with no concurrent mutation or destruction.
pub unsafe extern "C" fn music_frame(handle: *const MusicHandle) -> f64 {
    engine(handle).map_or(0.0, |e| e.timeline_frame() as f64)
}
#[no_mangle]
/// Completed passes through the loop of a looping v2 score; 0 otherwise.
/// # Safety
/// `handle` must be null or a live handle with no concurrent mutation or destruction.
pub unsafe extern "C" fn music_loop_count(handle: *const MusicHandle) -> f64 {
    engine(handle).map_or(0.0, |e| e.loop_count() as f64)
}
#[no_mangle]
/// 1 when the loaded score wraps forever, 0 otherwise (also without a score).
/// # Safety
/// `handle` must be null or a live handle with no concurrent mutation or destruction.
pub unsafe extern "C" fn music_looping(handle: *const MusicHandle) -> i32 {
    engine(handle).map_or(0, |e| e.is_looping() as i32)
}
#[no_mangle]
/// Seconds in one loop (v2) or in the song without its tail (v1).
/// # Safety
/// `handle` must be null or a live handle with no concurrent mutation or destruction.
pub unsafe extern "C" fn music_loop_seconds(handle: *const MusicHandle) -> f64 {
    engine(handle).map_or(0.0, |e| e.loop_seconds())
}
#[no_mangle]
/// Score format of the loaded score (1 or 2), 0 without a score.
/// # Safety
/// `handle` must be null or a live handle with no concurrent mutation or destruction.
pub unsafe extern "C" fn music_version(handle: *const MusicHandle) -> u32 {
    engine(handle).map_or(0, |e| e.version())
}
#[no_mangle]
/// 1 once the engine has rendered its last frame (a looping score never ends unless
/// `music_finish_after` was called).
/// # Safety
/// `handle` must be null or a live handle with no concurrent mutation or destruction.
pub unsafe extern "C" fn music_ended(handle: *const MusicHandle) -> i32 {
    engine(handle).map_or(1, |e| (e.timeline_frame() >= e.length_frames()) as i32)
}
#[no_mangle]
/// Play `loops` passes counted from the start of the current one, then ring out for `tail`
/// seconds and end. For v1 and one-shot scores only the tail changes.
/// # Safety
/// `handle` must be null or a live handle with exclusive access for this call.
pub unsafe extern "C" fn music_finish_after(handle: *mut MusicHandle, loops: f64, tail: f64) {
    if let Some(e) = handle.as_mut().and_then(|h| h.engine.as_mut()) {
        if loops.is_finite() && tail.is_finite() {
            e.finish_after(loops.max(1.0) as u64, tail);
        }
    }
}
