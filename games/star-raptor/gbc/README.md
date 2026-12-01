# STAR RAPTOR on the Game Boy Color (second proof of concept: a real-time, sprite-heavy game; stage 2: hand-tuned to 56 game frames a second)

`src/star.c` is the whole of `games/star-raptor/src/main.vly` ported **by hand** to C on the VLY-1 Game Boy Color runtime (`runtime/gbc`): title, stage cards,
all three stages with their scripts, rocks, UFO snakes, pterodactyls, cyborg raptors, three different bosses, items, bombs, shield, lives, scoring, pause, game over, stage clear,
the ending, sound effects. **Not ported**: music (`std/tunes`), loading a save file in the tests (the save itself is written and read), the HUD's padding of numbers
(it uses VLY-1's `utoa` behaviour, so it is the same). Tested only in PyBoy 2.9.0.

```
bash build.sh                                       # converters + SDCC + ROM -> build/star-raptor.gbc, build/star-raptor.map     (needs SDCC 4.2, Python, Node)
node ../../../cli/vly.js test --target gbc star-raptor-gbc.test.json     # the game's own tests on the ROM (13 tests, about 90 s)
python3 tools/measure.py build/star-raptor.gbc ../tests/full.input 15870 measure_full.txt      # frame time, objects, flicker, WRAM over the whole recorded run
tools/profbuild.sh 15870                                                                        # where the time goes: a build with in-ROM section timers (profile.txt)
tools/step.sh "<label>" 15870                                                                   # build, play the whole bot run, append one row to opt_log.tsv
python3 tools/compare_pixels.py <dir>                                                            # after compare_shots.py: 4-bit exact pixel comparison of the 11 states
python3 tools/compare_shots.py build/star-raptor.gbc <dir>                                      # same game frames on the VLY-1 cartridge and the ROM, side by side (shots/)
```
`tools/features.mjs` + `tools/calibrate.py` fit the frame-cost model of `vly check --target gbc` (`evidence/calibration.txt`).
`tools/mk_tests.py` writes `star-raptor-gbc.test.json` from the game's own `vly.json`.

## What was verified (and how)

* **The port is logic-exact.** The 13 tests of the game's `vly.json` that can run on a ROM (the 2 left out look only at a picture hash or the number of save requests) **pass on the ROM**, among them
  *"a bot plays stage 1 to 3 from the title and wins (full run, 15,870 frames)"* with the bot's recorded input (`tests/full.input`), the two stage-2 / stage-3 bot runs, and "doing nothing on stage 3 ends in GAME OVER".
  That is the same 16-bit integer arithmetic (arithmetic shifts, signed divide, the same xorshift32 seeded by `frames()`), so the whole game, three bosses included, plays frame for frame as on VLY-1.
  Input is counted in *game* frames (`"clock": true`, see `vly docs cli`): the ROM runs at 56, not 60, game frames a second (below), and without that the recorded bot desynchronises after a few seconds.
* **The picture is the same.** `shots/side_*.png`: the VLY-1 frame and the ROM frame at 11 points of the bot run (title, card, stage starts, bosses, ending) look identical (sprites, HUD, boss bar, scroll); `tools/compare_pixels.py` makes it exact: 0 of 23,040 pixels differ at each of the 11 states, after both sides are reduced to 4-bit colour (`evidence/pixels_final.txt`), and it was run after every optimisation step.
* **Per-frame variables match the VLY-1 machine** (a trace of 16 variables for 2,500 frames of `stage2.input` was compared frame by frame while debugging; the one real divergence it found was the fade state at the start of a test, which the test now sets).

## Measured, after stage 2 (`measure_full.txt`; the whole 15,870-frame bot run from the title through the ending; every number is from the ROM itself)

| | stage 1 (first port) | stage 2 (this folder) |
|---|---|---|
| Speed | 22.7 game frames a second | **56.0** (console 59.7) |
| Frame work, lines of 154 | mean 327.5 (213 %), p50 309, p95 575, p99 740, worst 1,116 | mean 106.1 (69 %), p50 101, p95 155, p99 191, worst 382 |
| Frames over one frame (a dropped 60 Hz frame) | 97.3 % | **5.1 %** (all in gameplay; stage 1 3.2 %, stage 2 3.2 %, stage 3 8.8 %); over two frames: 2 |
| Objects | up to 40 of 40; 14 on one line in 1.1 % of the video frames | up to 38 of 40; more than 10 on a line in 15 video frames (0.1 %); the crowd rule draws the THIN lists at half rate for 12 frames when three adjacent 8-line bands hold more than 10: 1,625 frames (10 %) |
| Work RAM | 6.6 KB | 7.2 KB (of 8 KB) |
| ROM code | 30.8 KB | 31.0 KB of the 32.6 KB the two code banks allow |
| Pictures | | **identical at all 11 compared states** (`evidence/pixels_final.txt`: 0 of 23,040 pixels differ at each, after 4-bit colour reduction; `shots/side_*.png`) |
| Logic | 13 of 13 tests | **13 of 13**, including the 15,870-frame bot run through three bosses (clock mode) |

**Every optimisation, in the order it was done** (`opt_log.tsv` has all columns; each row is the whole recorded run on the ROM, without profiling code):

| # | Step | fps | gain | mean lines | p95 | p99 | worst |
|---|---|---|---|---|---|---|---|
| 0 | stage 1 port (runtime `sprite()` per sprite, C game code) | 22.7 | | 327.5 | 575 | 740 | 1,116 |
| 1 | entity lists + assembly OAM builder: records in arrays, one pass writes the objects, exact VLY-1 priority = list order | 30.9 | +8.2 | 206.8 | 324 | 479 | 678 |
| 2 | bullet-vs-enemy test as byte boxes with pointer walking (typing pass) | 32.5 | +1.6 | 185.8 | 280 | 447 | 595 |
| 3 | the same test in assembly (box build + bullet scan, early out) | 42.3 | +9.8 | 150.6 | 233 | 409 | 546 |
| 4 | emitter rewritten with low-byte positions (**slower**, 39.7: kept as a negative result) | 39.7 | -2.6 | 159.7 | 244 | 418 | 554 |
| 5 | positions kept as biased bytes (`xb`, `yb` = pixel + 64) wherever a thing moves: the emitter does only 8-bit compares | 42.0 | +2.3 over 4 | 152.2 | 239 | 411 | 551 |
| 6 | `draw_play` and `world_update` with bytes, tables, pointer walking, one-time set-up; streak state lives in the header bytes | 47.2 | +5.2 | 134.8 | 222 | 395 | 533 |
| 7 | box compaction and a y-window early out in the bullet test | 48.7 | +1.5 | 128.4 | 216 | 391 | 526 |
| 8 | enemy bullets (`update_ebullets`) in assembly | 50.8 | +2.1 | 122.2 | 192 | 380 | 521 |
| 9 | enemy boxes from the byte header instead of 16-bit positions | 51.2 | +0.4 | 121.6 | 190 | 377 | 520 |
| 10 | crowd count in assembly with its bands in high RAM (`inc (hl)`, no pointer arithmetic) | 51.9 | +0.7 | 118.5 | 186 | 373 | 516 |
| 11 | sound-effect sweep and envelope tables built once at start (a 32-bit division per effect start was a 25,000-cycle spike) | 52.3 | +0.4 | 117.5 | 185 | 342 | 516 |
| 12 | HUD without software divisions (five 16-bit divisions by 10 per digit: 75,000 cycles on every score change) | 53.2 | +0.9 | 114.4 | 183 | 247 | 443 |
| 14 | `update_enemy` through a record pointer; the overlap test written out | 53.6 | +0.4 | 113.4 | 180 | 245 | 443 |
| 15 | the enemy prologue (move, counters, pixel position) and the ship-overlap test in assembly | 54.5 | +0.9 | 110.9 | 173 | 240 | 443 |
| 16 | 16-bit modulo in assembly (`rnd_n`, boss and raptor timers; SDCC's is a library call) | 55.0 | +0.5 | 108.9 | 167 | 233 | 443 |
| 17 | xorshift32 in assembly (no measurable gain: kept, it is exact and small) | 55.0 | 0 | 108.6 | 167 | 232 | 443 |
| 18 | HUD redraws only the fields that changed (a cell write costs about 1,000 cycles even when nothing changed) | 55.6 | +0.6 | 107.1 | 156 | 198 | 443 |
| 19 | fade step in assembly (runtime: 72,000 to 28,500 cycles; title, cards, stage clear no longer drop frames) | 56.0 | +0.4 | 106.1 | 155 | 191 | 382 |

Size, WRAM and flicker per step are in `opt_log.tsv`. (13 was a measurement that was folded into 12.) Steps 4 and 5 together were a net loss against 3 (42.0 against 42.3): the bytes only paid off with 6.

**Where the rest of the time goes** (in-ROM timers, `profile.txt`, cycles per call; a mean frame is about 48,000 cycles): `ents_build` 13,900 (20 objects over about 60 records), `update_pbullets` 7,300,
`draw_play` 4,600, enemy loop 4,600 (rocks 2,500, UFOs 4,600, boss 9,000 each), crowd count 3,900, `world_update` 3,500, `update_ebullets` 2,900, items 1,700, spawner 1,500, the rest (input, firing, boss script, sound, the VBlank work) about 8,000.
The 5.1 % late frames are the busiest gameplay frames (many enemies, the boss, stage 3 more than the others): the game's logic, not the drawing, is what is left.

## Findings (stage 2)

1. **Most of the time was never where it looked.** The first profile (program counter sampling) said the bullet test took a quarter of the frame; it was aliased (it kept sampling the first function of each frame). A second profiler (a hook per call) inflated some entries 2x. What worked: in-ROM timers on the DIV register, and line marks (`rLY` at points of the frame) when a section is longer than DIV's 65,536-cycle wrap. The HUD "cost 8,000 cycles" until the wrap was understood: 75,000.
2. **Five single costs were 25-75 % of a frame each, and none showed in an average**: the HUD redraw (75,000 cycles on a score change), the 32-bit division when a sound effect starts (25,000), the fade step (72,000), SDCC's 16-bit `%` (1,500 each, several per boss frame), and `sprite()` itself.
3. **Exact priority is free with entity lists** (list order = the VLY-1 sprite number ranges; within a list, record order). In stage 1 the allocator needed re-packing to keep it (measured 20 % slower). What it cannot do is keep sprite numbers that interleave between lists.
4. **Static OAM slots were rejected**: VLY-1 sprites can need 54 objects at once and the Game Boy has 40, so a fixed slot per sprite cannot stand for the hardware's priority cut; the builder compacts in the same pass instead. **Dirty bits were not tried**: rewriting an object costs about what testing whether it changed would (4 loads and compares).
5. **Work spreading was not used.** The game's logic is frame-exact (the bot's input is recorded per frame and the tests are the VLY-1 tests); moving work to other frames changes the outcome. What could move without changing it is presentation (the crowd count, the HUD): the HUD is now incremental, the crowd count is what decides the flicker pattern.
6. **Code banking**: `bank_call(bank, fn)` (runtime) costs 260 cycles a call, 170 more than a plain call (bench `22`, `23`). Nothing was moved: the code is 31.0 KB of 32.6 KB; the in-ROM timers alone overflowed the limit once (the timing build had to drop two probes). Cold code that could go: title, cards, ending, the pause panel, the stage scripts.
7. **A compiler-shaped cost model fits.** `vly check --target gbc` now predicts the frame work from two counted operations, sprites that move or change in a frame and palette entries that change (`evidence/calibration.txt`): per frame correlation 0.85 (first port) and 0.82 (tuned port), mean error 0 % in the fit and 1-2 % when fitted on half the run and tested on the other half; on ECHO (not in the fit) it predicts mean 57.4 lines against 55.2 measured, p50 24 against 25.

## Findings of stage 1 (the first port; the numbers in them are stage 1's)

1. **It works, and it is too slow by a factor of 2.2.** The rules port line for line and give the same game, but SDCC's code for 16-bit `int` arrays and the per-call cost of `sprite()` put an
   average frame at 213 % of the budget. A straight port of a game that uses 30 % of VLY-1's budget does not fit, even with the sprite hot paths in assembly. (ECHO, which does little per frame, fits.)
2. **A `sprite()` runtime call per sprite per frame is the wrong shape.** VLY-1's `sprite(i, ...)` is a store of 8 bytes; on the Game Boy the call, the allocation bookkeeping (objects per scanline, size, slot) and
   writing 2-8 objects costs 1,100 cycles when nothing changed and 2,600-5,000 when something moved (`runtime/gbc/README.md`): 25 sprites a frame is 40-100 % of a frame. A compiler must not lower
   `sprite()` to a call; it needs a static slot per sprite site and a direct write of y, x, tile (about 300 cycles), with the crowd check done in aggregate.
3. **VLY-1's "lower sprite number is in front" is expensive.** Keeping that order exactly means re-packing the objects whenever a sprite appears or disappears (every player bullet, every enemy):
   the first allocator did and ran at 17.1 game frames a second; allocating a free run and not moving anything else gave 20.5. Priority among overlapping bullets/enemies is therefore by arrival here.
4. **SDCC is the other half.** The bullet-vs-enemy loop (8 x 8 with `overlap()`) was the single biggest user. Working the boxes out once per frame (`hit_boxes`) changed it by 1 %, because the array code itself
   (`int` indices, 16-bit shifts `>> 4`, signed compares) costs about 2,000 cycles per enemy per pass. Indexing `int` arrays and shifting by 4 are slow on the SM83; structure-of-arrays of bytes, high/low bytes
   of positions, and fixed-point steps of 8 bits are what would make it fit. A compiler needs a typing pass (which variables fit in 8 bits) before this game can be fast.
5. **The VLY-1 sprite model has no per-line limit and the Game Boy has 10.** The game puts up to 40 objects on screen (the limit) and 14 on one scanline in 1.1 % of the frames. The allocator's band count
   (objects touching each 8 lines) flagged exactly those frames and the rotation kept everything visible; flicker is visible only in those 714 frames of 15,870. The band count is a safe upper bound, so it
   rotates a little more often than strictly needed.
6. **Late frames break recorded input, not the game.** With 97 % of frames late the recorded bot would be hopeless if input were counted in video frames. `vly test --target gbc` therefore counts game
   frames with the runtime's own counters (`"clock": true`); this should be the default for any real-time game, and the compiler must emit the same hooks.
7. **PyBoy facts that cost time.** The CGB boot takes about 260 frames, so a test starts after that; button events apply only at the start of a video frame (the runtime has a test pad override so a game
   gets exactly the buttons of each frame); a hook cannot change the pad; reading memory "after N video frames" lands in the middle of a game frame, so the harness reads in a hook between two game frames.
8. **Things that were easy.** Palettes and fades (the fade is the runtime's, 4 lines of game code), the window as the HUD, scrolling the 32x32 map, text, sound effects, save, banked tile load, the title and
   screens drawn with the screen off, VLY-1's PRNG and sin table as plain C. Code size: 915 lines of VLY became about 700 lines of C (the game logic) plus the runtime.

## What the compiler stage needs, from this port

Static slot assignment for sprites and inline OAM stores; byte typing / structure-of-arrays for arrays of small values; exact 16-bit semantics where the game depends on them (this one does: the xorshift32, the
arithmetic shifts); the test hooks (`vgb_frame_begin/end`, frame counters) so recorded input stays frame-exact; a cost estimate per function (`vly check --target gbc` should report it); and a way to say
"draw this screen with the screen off" for stage and menu changes.
