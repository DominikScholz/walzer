#ifndef MUSIC_ENGINE_H
#define MUSIC_ENGINE_H
#include <stddef.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef struct MusicHandle MusicHandle;
MusicHandle* music_new(void);
void music_destroy(MusicHandle* handle);
// Stage one recording for the next music_load/music_load_live on this handle, which consumes
// it. A v1 patch or a Score v2 asset names it by `id` (UTF-8). `left` and `right` hold `frames` floats within -1..1;
// `right` is NULL for mono. Long recordings belong here: inside the JSON they are text, and
// JSON over 64 MiB is refused.
int32_t music_sample(MusicHandle* handle, const uint8_t* id, size_t id_length, float sample_rate,
                     const float* left, const float* right, size_t frames);
// Prepare off the audio thread. Every sample a patch names must be staged or inside the JSON.
int32_t music_load(MusicHandle* handle, const uint8_t* json, size_t length, double sample_rate);
// Render 0..4096 frames; returns engine-owned interleaved stereo f32 data.
// Copy into the game's output buffer before the next call. NULL indicates invalid state/size.
const float* music_render(MusicHandle* handle, size_t frames);
void music_intensity(MusicHandle* handle, float value);
// Scale track `index` (score order) live like a mixer fader: 1 plays it as written,
// 0 silences it, up to 4. Glides there over about 20 ms. Score v2 only.
void music_track_trim(MusicHandle* handle, uint32_t index, float value);
// Live replacement: load like music_load, but samples omitted from the JSON (and convolution
// rooms with identical settings) are shared from the running `source` handle.
int32_t music_load_live(MusicHandle* handle, const MusicHandle* source, const uint8_t* json,
                        size_t length, double sample_rate);
// Jump to `frame`, starting only events at or after `first_event` (frames as doubles).
void music_seek(MusicHandle* handle, double frame, double first_event);
// Start no events at or after `frame`; sounding notes and effect tails continue.
void music_cut(MusicHandle* handle, double frame);
// Jump to `frame` and pick up the notes already sounding there (fading in over 5 ms).
void music_jump(MusicHandle* handle, double frame);
// Fade the sounding notes out over 5 ms; echoes and reverberation ring on.
void music_fade_voices(MusicHandle* handle);
uint32_t music_active_voices(const MusicHandle* handle);
// Seconds into the song, or into the current loop of a looping Score v2.
double music_position(const MusicHandle* handle);
// Frames on the engine's timeline since the start, across loops: what seek, jump and cut take.
double music_frame(const MusicHandle* handle);
// Completed passes through the loop of a looping Score v2 (0 otherwise).
double music_loop_count(const MusicHandle* handle);
// 1 if the loaded score wraps forever, else 0.
int32_t music_looping(const MusicHandle* handle);
// Seconds in one loop (v2) or in the song without its tail (v1).
double music_loop_seconds(const MusicHandle* handle);
// Score format of the loaded score: 1 or 2 (0 without a score).
uint32_t music_version(const MusicHandle* handle);
// 1 once the last frame has been rendered; a looping score ends only after music_finish_after.
int32_t music_ended(const MusicHandle* handle);
// Play `loops` passes counted from the start of the current one, then ring out for `tail`
// seconds and end. For v1 and one-shot scores only the tail changes.
void music_finish_after(MusicHandle* handle, double loops, double tail);
const uint8_t* music_error_ptr(const MusicHandle* handle);
size_t music_error_len(const MusicHandle* handle);
// All access to a handle must be serialized. Enqueue controls from the game thread;
// consume them on the audio thread between calls to music_render. Never lock in the callback.
#ifdef __cplusplus
}
#endif
#endif
