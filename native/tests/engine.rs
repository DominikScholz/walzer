mod common;
use music_engine::*;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

thread_local! { static COUNT: Cell<Option<usize>> = const { Cell::new(None) }; }
struct CountingAllocator;
fn count() {
    COUNT.with(|c| {
        if let Some(v) = c.get() {
            c.set(Some(v + 1));
        }
    });
}
unsafe impl GlobalAlloc for CountingAllocator {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        count();
        System.alloc(l)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        count();
        System.dealloc(p, l)
    }
    unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 {
        count();
        System.realloc(p, l, n)
    }
    unsafe fn alloc_zeroed(&self, l: Layout) -> *mut u8 {
        count();
        System.alloc_zeroed(l)
    }
}
#[global_allocator]
static ALLOCATOR: CountingAllocator = CountingAllocator;

#[test]
fn rendering_and_controls_do_not_allocate_or_free() {
    let mut engine = Engine::from_json(&common::program(), 48000.0).unwrap();
    let mut buffer = [0.0; 256];
    COUNT.with(|c| c.set(Some(0)));
    for block in 0..850 {
        engine.set_intensity(if block < 100 { 0.7 } else { 0.9 });
        engine.process(&mut buffer);
    }
    let allocations = COUNT.with(|c| c.replace(None).unwrap());
    assert_eq!(
        allocations, 0,
        "Audio callback allocated or freed heap memory"
    );
}

#[test]
fn output_is_independent_of_block_size_and_stops_at_the_end() {
    for sr in [32000.0, 44100.0, 48000.0, 96000.0] {
        let mut a = Engine::from_json(&common::program(), sr).unwrap();
        let mut b = Engine::from_json(&common::program(), sr).unwrap();
        let len = a.length_frames() as usize * 2 + 128;
        let mut large = vec![0.0; len];
        let mut small = vec![0.0; len];
        a.process(&mut large);
        for block in small.chunks_mut(254) {
            b.process(block);
        }
        assert_eq!(large, small);
        assert!(large.iter().any(|v| v.abs() > 0.01));
        assert!(large.iter().all(|v| v.is_finite() && v.abs() < 1.0));
        assert!(large[len - 128..].iter().all(|v| *v == 0.0));
    }
}

#[test]
fn controls_handle_silence_and_non_finite_values() {
    let mut engine = Engine::from_json(&common::program(), 48000.0).unwrap();
    engine.set_intensity(0.0);
    engine.set_intensity(f32::NAN);
    let mut output = [1.0; 1024];
    engine.process(&mut output);
    assert!(output.iter().all(|v| *v == 0.0));
    engine.set_intensity(1.0);
    engine.process(&mut output);
    assert!(output.iter().any(|v| v.abs() > 0.01));
}

#[test]
fn invalid_assets_and_parameters_fail_before_rendering() {
    let original: serde_json::Value = serde_json::from_str(&common::program()).unwrap();
    for (pointer, value) in [
        ("/patches/fm/decay", serde_json::json!(0)),
        ("/patches/fm/wave", serde_json::json!("typo")),
        ("/tracks/0/slice/1", serde_json::json!(2)),
        ("/events/0/track", serde_json::json!(5)),
        ("/samples/click/data/2", serde_json::json!(2)),
    ] {
        let mut bad = original.clone();
        *bad.pointer_mut(pointer).unwrap() = value;
        assert!(
            Engine::from_json(&bad.to_string(), 48000.0).is_err(),
            "{pointer}"
        );
    }
}

#[test]
fn independent_c_handles_load_render_report_errors_and_destroy() {
    unsafe {
        let a = music_new();
        let b = music_new();
        let json = common::program();
        assert_eq!(music_load(a, json.as_ptr(), json.len(), 48000.0), 0);
        assert_eq!(music_load(b, json.as_ptr(), json.len(), 48000.0), 0);
        assert!(!music_render(a, 128).is_null());
        assert!(music_position(a) > 0.0);
        assert_eq!(music_position(b), 0.0);
        assert!(music_render(a, 4097).is_null());
        assert_eq!(music_load(b, b"{}".as_ptr(), 2, 48000.0), -1);
        assert!(music_error_len(b) > 0);
        music_destroy(a);
        music_destroy(b);
        music_destroy(std::ptr::null_mut());
    }
}

fn render_json(value: &serde_json::Value, sr: f64) -> Vec<f32> {
    let mut engine = Engine::from_json(&value.to_string(), sr).unwrap();
    let mut output = vec![0.0; engine.length_frames() as usize * 2];
    engine.process(&mut output);
    output
}
fn energy(samples: &[f32]) -> f32 {
    samples.iter().map(|x| x * x).sum::<f32>() / samples.len() as f32
}
fn plain_program() -> serde_json::Value {
    let mut p: serde_json::Value = serde_json::from_str(&common::program()).unwrap();
    p["tracks"][0] = serde_json::json!({
        "gain":0.5,"pan":0.0,"cutoff":0.0,"attack":null,"release":null,
        "reverb":0.0,"delay":0.0,"feedback":0.3,"delayTime":0.05,
        "intensity":0.0,"sampleRate":1.0,"reverse":false,"slice":[0.0,1.0]
    });
    p["patches"]["fm"]["wave"] = serde_json::json!("sine");
    p["patches"]["fm"]["detune"] = serde_json::json!(0.0);
    p["patches"]["fm"]["sustain"] = serde_json::json!(1.0);
    p["patches"]["fm"]["cutoff"] = serde_json::json!(20000.0);
    p["events"] = serde_json::json!([
        {"track":0,"sound":"fm","midi":60.0,"time":0.0,"duration":1.8,"velocity":1.0}
    ]);
    p
}

#[test]
fn one_shots_keep_their_tail_and_opposite_phase_stereo() {
    let mut p = plain_program();
    let left: Vec<f32> = (0..4800)
        .map(|i| (i as f32 * std::f32::consts::TAU * 220.0 / 24000.0).sin() * 0.6)
        .collect();
    let right: Vec<f32> = left.iter().map(|x| -x).collect();
    p["samples"]["click"] = serde_json::json!({"sampleRate":24000.0,"data":left,"right":right});
    p["events"] = serde_json::json!([
        {"track":0,"sound":"sample","midi":60.0,"time":0.0,"duration":0.001,"velocity":1.0}
    ]);
    let output = render_json(&p, 48000.0);
    assert!(
        energy(&output[4800..9600]) > 0.001,
        "Short gate must not cut the natural tail"
    );
    assert!(
        output
            .as_chunks::<2>()
            .0
            .iter()
            .all(|f| (f[0] + f[1]).abs() < 1e-5),
        "Stereo must not collapse to mono"
    );
    assert!(
        energy(&output[24000..30000]) < 1e-6,
        "Only the subsonic output-filter tail may remain after the recording"
    );
    assert!(
        energy(&output[48000..60000]) < 1e-10,
        "Output filter must settle after the one-shot ends"
    );
    p["samples"]["click"]["right"] = serde_json::json!([0.0]);
    assert!(Engine::from_json(&p.to_string(), 48000.0).is_err());
}

#[test]
fn kick_triggered_duck_dips_then_recovers() {
    let mut p = plain_program();
    p["samples"]["click"] = serde_json::json!({"sampleRate":24000.0,"data":[0.0,0.0,0.0]});
    p["events"].as_array_mut().unwrap().push(serde_json::json!(
        {"track":0,"sound":"sample","midi":60.0,"time":0.5,"duration":0.01,"velocity":1.0}
    ));
    let dry = render_json(&p, 48000.0);
    p["tracks"][0]["duck"] = serde_json::json!({"amount":0.8,"release":0.1});
    let wet = render_json(&p, 48000.0);
    assert_eq!(&dry[..48000], &wet[..48000]);
    assert!(energy(&wet[49000..52000]) < energy(&dry[49000..52000]) * 0.3);
    assert!(energy(&wet[110000..120000]) > energy(&dry[110000..120000]) * 0.98);
}

#[test]
fn a_slow_filter_sweep_opens_and_reverb_is_finite_at_low_sample_rates() {
    let mut p = plain_program();
    p["events"][0]["midi"] = serde_json::json!(108.0);
    p["tracks"][0]["sweep"] =
        serde_json::json!({"from":200.0,"to":9000.0,"start":0.0,"duration":1.5});
    let output = render_json(&p, 48000.0);
    assert!(energy(&output[144000..160000]) > energy(&output[24000..40000]) * 100.0);
    p["tracks"][0]["reverb"] = serde_json::json!(0.5);
    for sr in [8000.0, 16000.0] {
        let output = render_json(&p, sr);
        assert!(output.iter().all(|v| v.is_finite() && v.abs() < 1.0));
    }
}

#[test]
fn sustain_loops_outlive_recordings_and_root_pitch_is_respected() {
    let mut p = plain_program();
    let patch = &mut p["patches"]["fm"];
    patch["kind"] = serde_json::json!("sample");
    patch["sample"] = serde_json::json!("loop");
    patch["root"] = serde_json::json!(60);
    patch["loopStart"] = serde_json::json!(0.01);
    patch["loopEnd"] = serde_json::json!(0.05);
    patch["linearEnvelope"] = serde_json::json!(true);
    p["samples"]["loop"] = serde_json::json!({"sampleRate":48000,
        "data": (0..2880).map(|i| (i as f32 * std::f32::consts::TAU * 200.0 / 48000.0).sin() * 0.4).collect::<Vec<_>>()});
    let looped = render_json(&p, 48000.0);
    assert!(energy(&looped[48000..96000]) > 0.001);
    let crossings = |x: &[f32]| {
        x.as_chunks::<2>()
            .0
            .iter()
            .map(|f| f[0])
            .collect::<Vec<_>>()
            .windows(2)
            .filter(|w| w[0] < 0.0 && w[1] >= 0.0)
            .count()
    };
    let count = crossings(&looped[48000..96000]);
    assert!((99..=101).contains(&count));
    p["events"][0]["midi"] = serde_json::json!(72);
    let higher = render_json(&p, 48000.0);
    assert!((199..=201).contains(&crossings(&higher[48000..96000])));
    p["patches"]["fm"]["loopEnd"] = serde_json::json!(0);
    let one = render_json(&p, 48000.0);
    assert!(energy(&one[48000..96000]) < 1e-10);
    p["patches"]["fm"]["loopEnd"] = serde_json::json!(10);
    assert!(Engine::from_json(&p.to_string(), 48000.0).is_err());
}

#[test]
fn modulated_supersaw_is_stereo_deterministic_and_allocation_free() {
    let mut p = plain_program();
    p["patches"]["fm"]["wave"] = serde_json::json!("supersaw");
    p["patches"]["fm"]["unison"] = serde_json::json!(5);
    p["patches"]["fm"]["linearEnvelope"] = serde_json::json!(true);
    p["events"][0]["cutoff"] = serde_json::json!(200);
    p["events"][0]["filterDepth"] = serde_json::json!(4);
    p["tracks"][0]["vibrato"] = serde_json::json!([2, 0.25]);
    p["tracks"][0]["distortion"] = serde_json::json!(0.7);
    p["tracks"][0]["roomSize"] = serde_json::json!(5);
    p["tracks"][0]["reverb"] = serde_json::json!(0.5);
    let a = render_json(&p, 48000.0);
    assert_eq!(a, render_json(&p, 48000.0));
    assert!(a
        .as_chunks::<2>()
        .0
        .iter()
        .any(|f| (f[0] - f[1]).abs() > 0.001));
    assert!(energy(&a) > 0.0001);
    let mut engine = Engine::from_json(&p.to_string(), 48000.0).unwrap();
    let mut block = [0.0; 256];
    COUNT.with(|c| c.set(Some(0)));
    for _ in 0..800 {
        engine.process(&mut block);
    }
    assert_eq!(COUNT.with(|c| c.replace(None).unwrap()), 0);
    p["events"][0]["filterDepth"] = serde_json::json!(0);
    p["tracks"][0]["vibrato"] = serde_json::json!([0, 0]);
    let b = render_json(&p, 48000.0);
    assert!(a.iter().zip(b).map(|(x, y)| (x - y).abs()).sum::<f32>() > 1.0);
}

fn convolution_program() -> serde_json::Value {
    let mut p = plain_program();
    p["tracks"][0]["convolution"] = serde_json::json!({"mode":"convolution","size":2.0,"fade":0.01,"lowpass":15000.0,"damping":1000.0,"preDelay":0.013,"seed":42});
    p["tracks"][0]["reverb"] = serde_json::json!(1);
    p["master"] = serde_json::json!({"gain":0.8,"dc":5,"limiter":"soft","ceiling":-1,"compressor":{"threshold":-12,"ratio":4,"knee":6,"attack":0.001,"release":0.03,"makeup":2}});
    p["events"][0]["duration"] = serde_json::json!(0.05);
    p["tail"] = serde_json::json!(1);
    p
}
#[test]
fn convolution_and_master_are_allocation_free_with_audible_tails() {
    let p = convolution_program();
    let output = render_json(&p, 48000.0);
    assert!(energy(&output[48000..96000]) > 1e-9);
    let mut engine = Engine::from_json(&p.to_string(), 48000.0).unwrap();
    let mut buffer = [0.0; 254];
    COUNT.with(|c| c.set(Some(0)));
    for _ in 0..1200 {
        engine.process(&mut buffer);
    }
    assert_eq!(COUNT.with(|c| c.replace(None).unwrap()), 0);
}
#[test]
fn convolution_is_independent_of_host_block_size() {
    let p = convolution_program();
    for rate in [8000.0, 48000.0] {
        let full = render_json(&p, rate);
        for block in [2, 254, 1022, 2048] {
            let mut engine = Engine::from_json(&p.to_string(), rate).unwrap();
            let mut output = vec![0.0; full.len() + 256];
            for chunk in output.chunks_mut(block) {
                engine.process(chunk);
            }
            let error = output
                .iter()
                .zip(&full)
                .map(|(a, b)| (a - b).abs())
                .fold(0_f32, f32::max);
            assert!(error < 1e-6, "block={block},rate={rate},error={error}");
            assert!(output[full.len()..].iter().all(|x| *x == 0.0));
        }
    }
}
#[test]
fn soft_limiter_passes_ordinary_levels_and_rounds_off_peaks() {
    for x in [0.0, 0.1, -0.3, 0.5, -0.5] {
        assert_eq!(effects::soft_limit(x, 1.0), x);
    }
    let mut last = 0.5;
    for i in 1..200 {
        let y = effects::soft_limit(0.5 + i as f64 * 0.05, 1.0);
        assert!(y >= last && y <= 1.0, "monotonic, never above the ceiling");
        last = y;
    }
    // Continuous slope at the knee.
    let slope = (effects::soft_limit(0.5001, 1.0) - 0.5) / 0.0001;
    assert!((slope - 1.0).abs() < 1e-3);
    assert!((effects::soft_limit(-4.0, 0.5) + 0.5).abs() < 1e-3);
}
#[test]
fn invalid_effects_fail_before_allocating_the_audio_graph() {
    for (pointer, value) in [
        ("/tracks/0/convolution/size", serde_json::json!(100)),
        ("/tracks/0/convolution/fade", serde_json::json!(-1)),
        ("/tracks/0/convolution/seed", serde_json::json!(1.5)),
        ("/master/limiter", serde_json::json!("invalid")),
        ("/master/compressor/attack", serde_json::json!(0)),
    ] {
        let mut p = convolution_program();
        *p.pointer_mut(pointer).unwrap() = value;
        assert!(
            Engine::from_json(&p.to_string(), 48000.0).is_err(),
            "{pointer}"
        );
    }
    let mut p = convolution_program();
    let original = p["tracks"][0].clone();
    p["tracks"] = serde_json::json!((0..5)
        .map(|seed| {
            let mut t = original.clone();
            t["convolution"]["seed"] = serde_json::json!(seed);
            t
        })
        .collect::<Vec<_>>());
    assert!(Engine::from_json(&p.to_string(), 48000.0).is_err());
}

/// A looping Score v2 using every stage that keeps state: all must render, wrap, jump and
/// hand over without touching the heap.
fn rich_v2() -> String {
    let mut events = Vec::new();
    let controls = [
        serde_json::json!({"cutoff": 800, "lpenv": 2, "lprate": 3, "lpdepth": 1, "resonance": 8, "delay": 0.4, "room": 0.3}),
        serde_json::json!({"hcutoff": 300, "bandf": 1200, "ftype": "ladder", "drive": 2, "vowel": "o", "cut": 1}),
        serde_json::json!({"crush": 5, "coarse": 3, "shape": 0.5, "distort": 2, "distorttype": "fold", "triode": 1, "krush": 0.5}),
        serde_json::json!({"squiz": 3, "waveloss": 20, "octer": 0.5, "octersub": 0.5, "ring": 0.5, "ringf": 300, "fshift": 1, "fshiftnote": 50}),
        serde_json::json!({"comb": 0.4, "chorus": 0.5, "leslie": 0.6, "stretch": 1, "transient": [0.5, 0.2], "tremolo": 5, "compressor": -20, "phaserrate": 1}),
        serde_json::json!({"penv": 7, "pdecay": 0.1, "vib": 5, "fmi": 2, "fmh": 1.5, "accelerate": 0.5, "djf": 0.3, "lbrick": 0.2, "hbrick": 0.05}),
    ];
    let waves = [
        "supersaw", "pulse", "z_square", "bytebeat", "pink", "kick", "user", "crackle",
    ];
    for i in 0..48 {
        let mut p = controls[i % controls.len()].clone();
        p["partials"] = serde_json::json!([1, 0.5, 0.3]);
        p["byteBeatExpression"] = serde_json::json!("t*(t>>9|t>>11)&63");
        p["zdelay"] = serde_json::json!(0.05);
        if i % 8 == 5 {
            p["duckorbit"] = serde_json::json!([1]);
            p["duckdepth"] = serde_json::json!([0.5]);
        }
        events.push(serde_json::json!({
            "t": i as f64 * 0.04, "d": 0.3 + (i % 5) as f64 * 0.2, "track": i % 2, "orbit": i % 3,
            "src": {"wave": waves[i % waves.len()]}, "note": 40 + (i % 30), "p": p
        }));
    }
    events.push(
        serde_json::json!({"t": 0.5, "d": 1.5, "track": 0, "orbit": 2,
        "src": {"sample": "tone", "loop": [0.01, 0.04]}, "note": 60, "p": {"room": 0.5}}),
    );
    events.push(serde_json::json!({"t": 0.7, "d": 0.2, "track": 1,
        "src": {"wavetable": "table", "frame": 64}, "note": 50,
        "p": {"wt": 0.3, "wtenv": 0.5, "wtattack": 0.2, "warp": 0.4, "warpmode": "bendp", "warprate": 2, "warpdepth": 0.3}}));
    let tone: Vec<f32> = (0..2400).map(|i| (i as f32 * 0.05).sin() * 0.5).collect();
    let table: Vec<f32> = (0..256)
        .map(|i| ((i % 64) as f32 / 32.0 - 1.0) * 0.5)
        .collect();
    serde_json::json!({
        "version": 2, "cps": 0.5, "cycles": 1, "seconds": 2, "loop": true, "seed": 3,
        "maxPolyphony": 24,
        "master": {"gain": 0.6, "dc": 5, "limiter": "soft", "ceiling": -1,
            "compressor": {"threshold": -12, "ratio": 4, "knee": 6, "attack": 0.003, "release": 0.1, "makeup": 0}},
        "tracks": [{"name": "a"}, {"name": "b", "intensity": 0.5, "gain": 0.8}],
        "orbits": [
            {"delaytime": 0.2, "changes": [{"t": 1.0, "delaytime": 0.3, "roomsize": 0.8}]},
            {"roomtype": "algorithmic", "roomsize": 2},
            {"ir": "tone", "irspeed": -1}
        ],
        "assets": {
            "tone": {"sampleRate": 48000, "frames": 2400, "data": tone},
            "table": {"sampleRate": 48000, "frames": 256, "data": table}
        },
        "events": events
    })
    .to_string()
}

#[test]
fn score_v2_renders_loops_jumps_and_hands_over_without_allocating() {
    let json = rich_v2();
    let mut engine = Engine::from_json(&json, 48000.0).unwrap();
    let mut buffer = [0.0; 256];
    for _ in 0..10 {
        engine.process(&mut buffer);
    }
    COUNT.with(|c| c.set(Some(0)));
    for block in 0..2000 {
        engine.set_intensity(if block < 300 { 0.4 } else { 0.9 });
        if block == 900 {
            engine.jump(150_000);
        }
        if block == 1400 {
            engine.fade_voices();
            engine.cut(engine.timeline_frame() + 1000);
        }
        if block == 1600 {
            engine.seek(400_000, 400_000);
            engine.finish_after(2, 1.0);
        }
        engine.process(&mut buffer);
    }
    let allocations = COUNT.with(|c| c.replace(None).unwrap());
    assert_eq!(
        allocations, 0,
        "Score v2 rendering allocated or freed heap memory"
    );
    assert!(buffer.iter().all(|v| v.is_finite()));
    // And it makes sound.
    let mut engine = Engine::from_json(&json, 48000.0).unwrap();
    let mut out = vec![0.0; 96000 * 2];
    engine.process(&mut out);
    assert!(energy(&out) > 1e-5);
}
