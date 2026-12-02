---
name: vly-gbc-port
description: Port a finished VLY-1 game to a Game Boy Color ROM (opt-in). Use when asked for a Game Boy / GBC version of a VLY game, when a vly.json has "targets": ["vly1","gbc"], or when `vly build --target gbc` / `vly port` come up. Covers the decision path (compile first, measure, hand port only if too slow), the vly port tools, the hand-port method and the gotchas.
---

# Porting a finished VLY-1 game to the Game Boy Color

Opt-in. A VLY-1 game never needs a port, and the store never requires a speed number or a hand port. Read `vly docs porting-gbc` (the full guide) and `vly docs portable` (the limits of both machines and the std primitives); this skill is the short route.

## Two ways to develop (per project, `vly.json`)
- `"targets": ["vly1"]` (default): nothing about the Game Boy is ever flagged.
- `"targets": ["vly1", "gbc"]`: `vly check` / `vly test` also run the portable-profile checks. Sprites (40 objects, 10 a line), RAM (8 KB), tile / palette / map-cell writes and constructs a ROM cannot express **fail**; the frame rate **only warns**, with an estimate and a rating (easy / moderate / hard). `vly test` also runs your tests on the ROM when SDCC 4.2 and PyBoy are installed (else it skips them and says so). Turn it on from the start when a Game Boy version is wanted.

## The route
1. **Compile first**: `vly build --target gbc` (needs SDCC 4.2, Python 3; `pip install pyboy` for the emulator). Fix refusals (file:line); a game that builds is a port.
2. **Measure**: `vly port status`. It builds the ROM (build/gbc), runs the game's own tests on it, traces the longest recorded input against VLY-1 frame by frame, compares pictures at the states the tests end in, and reports size and speed. All PASS except speed, which is INFO with a RECOMMENDED note: **30 fps or more is a good port, 45 or more very good; slower is still valid**.
3. **Fast enough: ship the compiled ROM** (`build/gbc/<name>.gbc`, with the map next to it).
4. **Too slow: hand port.** `vly port init` makes `gbc/` (build.sh, a C skeleton that builds and boots, an assembly stub); `vly port status --hand` builds and checks it. Start from the runtime API (`runtime/gbc/vgb.h`) and `games/nova-sweep/gbc` (the small worked example: 220 lines of C, 675 of assembly, 60 fps) then `games/star-raptor/gbc`; `build/gbc/gen/*.c` is the compiler's VM-layer code, not a starting point. One change at a time, `vly port status --hand` after each. Profile first: `vly port perf --profile` (compiled ROM) or, for a hand ROM, marks (`GAME_PROF=1`, `--rom/--map --profile`).

## The tools (all take --json; the ROM starts from a clean start so frame 0 = frame 0; `--hand` or `--rom r.gbc --map r.map` run them on a hand-made ROM)
- `vly port trace [--watch a,b] [--input-file f]`: first divergence frame, both values, picture of both, the lines that write the variable.
- `vly port diff [--at 100,300]`: side-by-side pictures with the pixel difference. A good port is 0 px; hundreds of px is a bug.
- `vly port perf [--profile]`: fps, mean/p50/p95/worst lines (154 = one video frame), late %, worst frames with state.
- `vly port status`: everything in one PASS/FAIL list.
`vly port init` writes the hand-port skeleton. When a word differs: it is real (counters and the boot offset are aligned). When only a picture differs: late frame, >10 objects on a line, palette, missing blank partner tile, text order.

## Hand-port method (what took STAR RAPTOR 22.7 to 56 fps and ECHO to about 50)
Entity lists with an assembly OAM builder (`std/pool` is the portable form; +8 fps), positions as **biased bytes** (pixel + 64), the bullet-vs-enemy test as a box scan in assembly (+10), **redraw only on change** (a cell write is about 1,000 cycles even when nothing changed), **step-cached drawing** with a lerp table for games that move in steps, the **window layer** for static screens and long strips (no objects), **no software division in per-frame code** (HUD digits by table, sweep tables built at start, `%` by a byte constant in assembly), set-up moved to state entry, assembly only where the profile points.

## Gotchas (the short list; the guide has all of them)
VRAM and palette writes are DROPPED while the screen is on: `game_init` is entered with the screen off and maps blank, do `screen_off; clear_maps; load_tiles; font_base; text_pal; palettes; first screen; screen_on` in that order (the runtime's boot clears the boot logo); VRAM is locked while drawing (queue, screen_off for bulk); variables named exactly as in VLY, as 16-bit words; `vgb_rnd/vgb_rand/vgb_mod8` are VLY-1's exact generator; static OAM slots when you have at most 40 objects, entity lists above; 8x16 objects need a blank partner under every 8x8 sprite and even starting tiles; 10 objects a line (crowd rule flickers), 40 in all; tile tables and strings in bank 0, bank_call costs 260; RAM 8,160 bytes with the stack (builds refuse over 7,900); `frames()` counts boot frames on a ROM, seed `srand` with a constant; 40 cells a VBlank means big screens appear over frames; late frames show the previous frame's objects; power-on VRAM holds the boot logo (the runtime clears it); no divide/multiply; save and font windows moved; `tone` volume changes restart pulse notes (use `tone_env`); WX is x + 7; no readable window map.

## Write the VLY-1 game so it ports easily (optional advice to give the author)
<=40 objects and <=10 a line; things in `byte` arrays or `std/pool`; redraw on change (`std/hud`, `std/dcache`); no tile writes after `init()`; no `/ % *` by variables per frame; `"watch"` in vly.json; tests with `expect.words` and a recorded `inputFile`.

## Store
A listing may state platforms (vly1 and/or gbc) with the ROM and an optional note such as "hand port" or the measured fps. Notes are never required; recommend the creator says so, do not insist.
