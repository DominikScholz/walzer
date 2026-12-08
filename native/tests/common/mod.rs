/// A two-second loop of one sine note on a track that comes in above intensity 0.5.
pub fn score() -> String {
    serde_json::json!({
        "version": 2, "cps": 0.5, "cycles": 1, "seconds": 2, "loop": true, "seed": 42,
        "tracks": [{"name": "lead", "intensity": 0.5}],
        "orbits": [{}],
        "events": [
            {"t": 0, "d": 1.8, "track": 0, "src": {"wave": "sine"}, "note": 60}
        ]
    })
    .to_string()
}
