// Minimal C host: prepare a score, then feed stereo blocks into a game mixer.
// This executable tests embedding; the host game owns its audio device.
#include "../music_engine.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void audio_callback(MusicHandle* music, float* output, size_t frames) {
    while (frames > 0) {
        const size_t count = frames > 4096 ? 4096 : frames;
        const float* rendered = music_render(music, count);
        if (rendered) memcpy(output, rendered, count * 2 * sizeof(float));
        else memset(output, 0, count * 2 * sizeof(float));
        output += count * 2;
        frames -= count;
    }
}

int main(int argc, char** argv) {
    if (argc != 2) { fprintf(stderr, "Usage: music-host program.json\n"); return 2; }
    FILE* file = fopen(argv[1], "rb");
    if (!file) { perror("program"); return 1; }
    fseek(file, 0, SEEK_END);
    long length = ftell(file);
    if (length <= 0 || length > 64 * 1024 * 1024) { fclose(file); return 1; }
    rewind(file);
    uint8_t* json = malloc((size_t)length);
    if (!json) { fclose(file); return 1; }
    if (fread(json, 1, (size_t)length, file) != (size_t)length) { fclose(file); free(json); return 1; }
    fclose(file);
    MusicHandle* music = music_new();
    int result = music_load(music, json, (size_t)length, 48000.0);
    free(json);
    if (result != 0) {
        fprintf(stderr, "%.*s\n", (int)music_error_len(music), music_error_ptr(music));
        music_destroy(music); return 1;
    }
    // In a game, deliver control values via your audio command queue.
    music_intensity(music, 0.9f);
    double energy = 0.0;
    float output[256 * 2];
    for (int block = 0; block < 938; ++block) {
        audio_callback(music, output, 256);
        for (size_t i = 0; i < 512; ++i) energy += output[i] * output[i];
    }
    printf("C host: rendered %.3f seconds, stereo energy %.4f\n", music_position(music), energy);
    music_destroy(music);
    return energy > 0.01 ? 0 : 1;
}
