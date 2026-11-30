# STAR RAPTOR on the Game Boy Color (second proof of concept: a real-time, sprite-heavy game)

`src/star.c` is the whole of `games/star-raptor/src/main.vly` ported **by hand** to C on the VLY-1 Game Boy Color runtime (`runtime/gbc`): title, stage cards,
all three stages with their scripts, rocks, UFO snakes, pterodactyls, cyborg raptors, three different bosses, items, bombs, shield, lives, scoring, pause, game over, stage clear,
the ending, sound effects. **Not ported**: music (`std/tunes`), loading a save file in the tests (the save itself is written and read), the HUD's padding of numbers
(it uses VLY-1's `utoa` behaviour, so it is the same). Tested only in PyBoy 2.9.0.

```
bash build.sh                                       # converters + SDCC + ROM -> build/star-raptor.gbc, build/star-raptor.map     (needs SDCC 4.2, Python, Node)
node ../../../cli/vly.js test --target gbc star-raptor-gbc.test.json     # the game's own tests on the ROM (13 tests, about 90 s)
python3 tools/measure.py build/star-raptor.gbc ../tests/full.input 15870 measure_full.txt      # frame time, objects, flicker, WRAM over the whole recorded run
python3 tools/profile.py build/star-raptor.gbc ../tests/full.input 15870 profile.txt           # where the time goes (program counter sampled per video frame)
python3 tools/compare_shots.py build/star-raptor.gbc <dir>                                      # same game frames on the VLY-1 cartridge and the ROM, side by side (shots/)
```
`tools/mk_tests.py` writes `star-raptor-gbc.test.json` from the game's own `vly.json`.

## What was verified (and how)

* **The port is logic-exact.** The 13 tests of the game's `vly.json` that can run on a ROM (the 2 left out look only at a picture hash or the number of save requests) **pass on the ROM**, among them
  *"a bot plays stage 1 to 3 from the title and wins (full run, 15,870 frames)"* with the bot's recorded input (`tests/full.input`), the two stage-2 / stage-3 bot runs, and "doing nothing on stage 3 ends in GAME OVER".
  That is the same 16-bit integer arithmetic (arithmetic shifts, signed divide, the same xorshift32 seeded by `frames()`), so the whole game, three bosses included, plays frame for frame as on VLY-1.
  Input is counted in *game* frames (`"clock": true`, see `vly docs cli`): the ROM does **not** run at 60 fps (below), and without that the recorded bot desynchronises after a few seconds.
* **The picture is the same.** `shots/side_*.png`: the VLY-1 frame and the ROM frame at 11 points of the bot run (title, card, stage starts, bosses, ending) look identical (sprites, HUD, boss bar, scroll).
* **Per-frame variables match the VLY-1 machine** (a trace of 16 variables for 2,500 frames of `stage2.input` was compared frame by frame while debugging; the one real divergence it found was the fade state at the start of a test, which the test now sets).

## Measured (`measure_full.txt`, `profile.txt`; the whole 15,870-frame bot run from the title through the ending)

| | |
|---|---|
| Speed | **22.7 game frames a second** (the game's frames take 2.7 video frames on average; the console shows 59.7). Mean frame work 328 lines of 154 (213 %), p50 309, p95 575, p99 740, worst 1,116 (7.2 frames). 97 % of the gameplay frames are late. Stage 1 mean 293 lines, stage 2 343, stage 3 374. The VLY-1 cartridge uses a median 11,500 of its 120,000 cycles (9.6 %) in the same frames: the Game Boy frame is about 20 times that share (ECHO: 3 times). |
| Objects | up to 40 of 40 on screen (14 to 25 is typical); most objects on a scanline 14 (limit 10) in 1.1 % of video frames; 714 frames flickered (rotation), nothing was lost for good |
| Sprites in the game | 52 sprite slots used (VLY-1 has 64); every sprite() call each frame |
| Work RAM | 160 B shadow OAM + 6,304 B variables (of which the shadow of the 32x32 map and the 32x18 window map are 3.5 KB) + about 120 B stack = 6.6 KB of 8 KB |
| ROM | 64 KB (4 banks); code + constants 30.8 KB in banks 0-1 (the limit of this runtime is about 32 KB), tiles 3.3 KB |
| Where the time goes (PC samples) | hit_boxes / the player-bullet vs enemy test 24 %, `sprite()` and the allocator about 45 % in all (`sprite` 17, `draw_play` 15.5, `sprite_flush` 5, `emit_dispatch` 4, `hide_sprite` 3), the rest of the game logic about 20 % |

## Findings: what the runtime could not express, what broke, what limits a real-time game hits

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
