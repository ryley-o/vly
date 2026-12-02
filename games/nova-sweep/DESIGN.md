# NOVA SWEEP: design brief

**What it is.** A one-screen vertical shooter, 90 seconds a run, written to show the VLY portable profile (docs portable): the same source runs on VLY-1 and on a Game Boy Color.
**Player fantasy.** Sweep the sky clean: a small ship, a lot of saucers, and a satisfying rhythm of shot, hit, score.
**Controls.** D-PAD moves, A (hold) fires, START starts and restarts.
**Loop.** Saucers fall in three kinds (drifters, zig-zaggers that fire back, fast divers); three lives; the score speeds the spawns up.
**Why it is built the way it is.** Eight saucers, six shots and six bolts are the whole cast, all in std/pool pools (byte positions, one native loop for update, draw and collisions); the HUD uses std/hud (redraws only on change); no annotations. The profile check (`vly check --profile portable`) passes.
**Art.** Four 16x16 sprites and two 8x8 shots on one sheet; a three-colour night sky of stars scrolling on the background layer.
**Sound.** Short tones on the pulse and noise channels: shot, hit, hurt.
