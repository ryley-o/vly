# NOVA SWEEP: the hand port (the small worked example)

A hand port of `../src/main.vly` to the Game Boy Color on the VLY-1 runtime (`runtime/gbc`): **220 lines of C and 675 lines of assembly**. It plays the same game (the same integers, the same random numbers, the same pictures) and `vly port status --hand` passes every check:

```
cd games/nova-sweep && vly port status --hand
  PASS  tests:    the game's own tests on the ROM: 5 passed, 0 failed
  PASS  trace:    600 frames, 8 state words equal on VLY-1 and the ROM every frame
  INFO  speed:    60 frames a second: mean 33 lines of 154, p95 60, worst 84, 0% of frames late
  PASS  pictures: 5 stored states, 0 pixels differ
```
The compiled ROM of the same game (`vly build --target gbc`, no hand work) runs at 39 fps (mean 155 lines, p95 218, 53% of frames late); this is what a hand port of a small game is worth: 60 and a quarter of the work per frame.

Files: `build.sh` (art -> tiles -> ROM layout -> runtime -> your C and assembly -> ROM; read it as the recipe), `src/nova.c` (control flow, the player, the HUD, `game_init` per the checklist in `vgb.h`), `src/nova_a.s` (the loops: move, saucer behaviour, collisions, objects). `GAME_PROF=1 gbc/build.sh <dir>` compiles the profile marks.

## How it was done (the method, in the order that paid)

1. **Start from the runtime API, not from the compiled C.** `build/gbc/gen/*.c` is the compiler's VM-layer code (`vm_*` calls, `g_` names): useful to read for the rules, not a starting point. This port is `vly port init` (the skeleton), the runtime, and `games/star-raptor/gbc` for the style.
2. **Static OAM slots.** NOVA SWEEP has at most 30 objects (ship 2, six shots, eight saucers of 2, six bolts), so every thing owns fixed objects of the shadow OAM at 0xC000 (ship 0-1, shots 2-7, saucers 8-23, bolts 24-29); the assembly loops update their own OAM bytes directly, the hardware clips off-screen objects by byte wrap, and list order is the priority. No builder pass, no `sprite()`. (A game that can ask for more than 40 objects needs the entity-list builder instead; see `docs porting-gbc`.)
3. **Biased bytes.** Positions of things are `pixel + 64` bytes with a fraction byte; velocities signed bytes; the tests of the compiled game (`pool_collide`) become 8-bit compares.
4. **The exact random generator**: VLY-1's xorshift32 and the byte modulo in assembly (`vrand`); the runtime now has the same as `vgb_rnd` / `vgb_rand` / `vgb_mod8`.
5. **HUD spread over frames.** The window row is a *target* row of 20 cell values (`hud_tgt`) and a shadow of what the window holds (`hud_cur`); `hud_flush()` writes at most 5 differing cells a frame. The START frame went from 150 lines (37 cell writes) to a few lines, with the same words (presentation only).
6. **Own digit loop** instead of the runtime's `wprint_u` (16,000 cycles on a score change).

## Numbers (sweep input, 600 frames)

| | fps | mean lines | p95 | worst | late |
|---|---|---|---|---|---|
| compiled (`vly build --target gbc`) | 39 | 155 | 218 | 504 | 53.5% |
| hand port v1 (static slots, assembly loops, runtime HUD) | 60 | 34 | 55 | 150 | 0% |
| + HUD target row, at most 5 cells a frame | 60 | 34-35 | 61-64 | 88-106 | 0% |
| + short path for idle saucers, inner hit loop | 60 | 33 | 60 | 84 | 0% |

Profile by marks (`vly port perf --hand --profile` on a `GAME_PROF=1` build, lines per frame): the runtime before `game_frame` 4.1, input and fire 2.1, shots and bolts 9, saucers 10, the rest under 4.

## Gotchas this port hit (all in `docs porting-gbc`)
The Game Boy boot logo in VRAM (now cleared before `game_init`), writes dropped while the screen is on (`game_init` is now entered with the screen off), variables named exactly as in VLY-1 as 16-bit words (`i16`; the high byte stays 0), a `u16 vm_oam_drop` for the generated tests (optional).
