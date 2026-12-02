# Porting a VLY-1 game to the Game Boy Color: recipe draft (from the ECHO port)

Status: written after two real ports (ECHO, a puzzle game; STAR RAPTOR, a real-time shooter; see the end), SDCC 4.2.0 (`-msm83`), tested in PyBoy 2.9.0 only. Nothing was run on real
hardware or a second emulator. Numbers below are measured (evidence in `evidence/`) unless marked "guess".

## What was built

`rom/echo.gbc`: 64 KB, MBC5 + 8 KB battery RAM, Game Boy Color only (header 0xC0). Title, menu (CONTINUE / NEW GAME / erase confirm), level
grid, world cards, pause (CONTINUE / RESTART / HINT / LEVELS), the four lessons and all 92 levels (the engine is a port of `play.vly`, so
guards, one-way arrows, levers, the tempo pad, heavy plates and up to three echoes all work). Level data, art, palettes, names, music
tables are produced by converters from ECHO's own files, never retyped. Not done: the HOW TO screen, migration of old VLY saves,
`SFX_WIN`/`SFX_PAUSE` (ECHO does not use them). Levels outside the lessons and world 1 were verified by replaying their routes and reading the game's
state, not by looking at screenshots (only world 1, the lessons, the menu, grid, card, pause and hint were looked at).

## The recipe, in order

Tags: **[M]** mechanical (a tool can do it from the VLY project), **[H]** hand work today.

1. **[M] Check the budget.** `vly check <cart> --target gbc --input-file <win path>`. It already told me the two things that mattered:
   31 objects at once, 19 on one scanline (the music tape). Do it with a recorded winning path, not only careless play.
2. **[M] Art -> tiles** (`tools/art2gb.py`, uses `vly tiles` for the parse). 4 px/byte -> two bit planes per row. Re-orders every 2x2
   sprite column-major and aligns it to an even tile (8x16 objects), adds a blank partner for each 8x8 sprite, appends the VLY font (95
   glyphs from `spec/font.json`) and std/ui tiles, writes `art.h` with `ART_<name>` constants. Unified tile number: 0-255 = VRAM bank 0,
   256+ = bank 1 (ECHO needs 460 tiles; one bank holds 384).
3. **[M] Palettes** (`tools/pal2gbc.py`). RGB444 -> RGB555 by `round(c*31/15)`. Not exact (VLY-1's expansion is `c*17`; the doc's
   "convert exactly" is true only to within 1/62 per channel; I saw no visible difference).
4. **[M] Level / asset data** (`tools/levels2gb.py`). Reads ECHO's `assets/levels.bin` (built from `levels/*.txt`), packs 256-byte records to
   exactly their size (23,552 -> 6,353 B; stored routes 5,888 -> 913 B), and `--check` re-parses all 92 `levels/*.txt` with an independent
   parser and compares every cell and the par from `tests/levels.json` (all 92 identical).
5. **[M] Static VLY tables** (`tools/vlydata2c.py`): `const`, `table`, `btable` in `.vly` -> C arrays; `--gbfreq` also writes the Game Boy period
   register value for every Hz table (no run-time division). Converted ECHO's `worlds.vly`, `hz.vly`, `theme.vly` (the title music), the
   `roots`/scale tables, and std/music's `mus_hz`.
6. **[M] ROM layout** (`tools/mkrom.py`): blobs -> banks 2.., `romdata.h`, header fix (MBC5+RAM+BATTERY, ROM/RAM size, checksums).
7. **[H] Hardware layer** (`rom/src/crt0.s`, `hw.c`, `snd.c`): start-up, vectors, OAM DMA stub, safe VRAM writes, palette flush, joypad,
   banked copy, sound. This is the same for every game and should become a shipped runtime (see the end).
8. **[H, but mostly a translation] Game logic** (`rom/src/echo.c`, 1,100 lines of C for 1,112 lines of VLY). `play.vly` and the rules half
   of `main.vly` ported function by function (names kept). std/ui, std/flow, std/fade, std/sfx, std/music were ported by hand from their VLY source.
9. **[H] Rework what the hardware cannot do** (next section): the tape, sprites, drawing spread over frames, sound.
10. **[M] Verify** with the game's own artefacts: replay every stored route (`tools/replay_gb.py`), play from the title with buttons only
    (`tools/flow_test.py`), screenshots side by side with the VLY-1 cartridge (`tools/compare_shots.py`), frame time (`tools/worst_frames.py`,
    `tools/measure.py`), objects per line (`tools/oam_check.py`), audio (`tools/audio_check.py`).

## Mismatches I actually hit (and what I did)

| Mismatch | What happened | Fix |
|---|---|---|
| **19 objects on one scanline** (the tape: 16 notes + 3 markers as sprites) | Game Boy draws 10 per line | The tape became one row of **window** tiles (`WY=136`, `WX=7`): 28 composed tiles (staff + marker + note at 6 heights), 3 extra palettes. It now jumps 8 px a step instead of sliding. `vly check` found this; the fix is game-specific (`tools/echo_tape.py`). |
| **WX offset** | Window X is x+7 | `WX=7` puts the window at x=0 |
| **16x16 sprite = 2 objects** | 8x16 mode is global; the left half is tiles n,n+1, the right n+2,n+3 | Tiles re-ordered column-major at conversion; BG blocks (the board is drawn as 2x2 blocks of tiles) use the same order |
| **8x16 mode wastes 8x8 sprites** | A 1x1 sprite is drawn as 8x16 | Each 8x8 sprite gets a pair (art + blank), tile alignment by the converter |
| **Alignment breaks `base + k*stride` arithmetic** | ECHO computes `art_plate0 + c*8`, `art_arr0 + dir*4` | The converter only inserts padding before a group; strides inside groups survive. Two pads were needed (before `arr0`, `edge_l`). |
| **Tile numbers** | VLY-1 has 512 flat tiles; Game Boy has 2 banks of 384, sprites only 0-255 per bank, bank in the attribute byte | Unified numbering + one `bank = tile >> 8` rule in `set_cell` and `obj_set` |
| **Palette format and timing** | RGB555; colour RAM is only writable in VBlank (or LCD off) | Shadow palettes, flushed one half (BG 28 colours, OBJ 20) per VBlank; `std/fade` is a scale of the shadow, recomputed only when the level changes |
| **VRAM is locked while the picture is drawn** | VLY-1 `poke(BG_MAP, ..)` works any time (ECHO does it all over: `put_num`, `icon`, `key_box`...) | Shadow copy of the visible map; only changed cells are queued (4 bytes each) and a 20-line assembly routine writes up to 40 per VBlank. A first version with polled `STAT` writes lost 40 % of the attribute writes (mode 0 can end mid-write). |
| **Screen changes** | ECHO draws a board two rows a frame under a fade | LCD off for `enter()` (the fade makes it invisible), direct writes |
| **Per-frame cost** | See the speed section: a faithful port missed frames | Work split into stages after a step (`step_stage`: HUD, tape, plates/doors), end-of-level work in three frames, lesson text one line a frame, sprite points computed once per step, idle frames touch nothing |
| **Sound engine** | VLY-1 rewrites volume every frame; a Game Boy pulse channel cannot change volume without retriggering, wave has 4 levels | Notes start once with the hardware envelope (pluck = volume 11, decay 2 = the same 22 frames as ECHO's `voices_update`), the triangle voice uses the wave channel with per-frame level changes, noise gets an octave-step pitch from `hz`, `NR10` must be cleared (the boot state had a sweep that silenced the pulse-1 notes: found only by listening to the PyBoy audio) |
| **Banked data** | `asset ... bank auto`, `bank_peek` | One `rom_copy(bank, window_addr, dst, n)` in bank 0; all data banks are only ever read through it; code lives in banks 0-1 (24.7 KB, `bank 1` mapped by `crt0`) |
| **Saves** | 1 KB, `save_set8` + commit | Direct writes to battery RAM (`'EC'` magic), same byte layout as ECHO for grades (nibble per level, byte 64) and best moves (byte 200+level) |
| **Multiply, divide, modulo, 32-bit** | SDCC calls a library routine for each, 500-3,000 cycles | Tables (`lerp16`, pitch heights, `hz -> period`), counters instead of `%`, 16-bit arithmetic only |

## What mapped easily, and what did not (ECHO's source)

Easy (line for line, no redesign): `level_load`, `eval_doors`, `bpos`/`dat`/`bot_cell`, `do_step`, `advance_time`, `do_undo`, `resolve_step`,
`pitch_of`/`note_hz`, `grade_for`/`pg_*`, `refresh()`, `read_dir`, `finish_win`, `tut_stage`/`tut_update`, the grid (`draw_cell`,
`grid_labels`), menus (`menu_open/update`, `confirm_*`), `put_text`/`centre`, the music engine (`music_update`: 40 lines), `sfx_*`.
These are integer logic over arrays; they passed 92/92 routes the first time they compiled (levels 1 and 2 failed only because the game
dropped frames and missed 4-frame button taps: a performance symptom, not a rules bug).

Needed redesign: `draw_sprites` (sprite model, 16x16, trail dots, tape), `put_block`/`refresh_dyn` (VRAM writes), anything calling
`poke(BG_MAP, ..)`, `fade_*` (palette pokes at any time), `tone()` use (per-frame volume), `enter()`'s "draw while the screen runs",
`board_work` (progressive drawing), `restart_level` (`clear_bg()` = 2,048 writes).

Std library calls: `set_cell`, `fill_cells`, `put_text`, `sprite`, `hide_sprite`, `bg_pal`/`obj_pal`, `scroll`, `window_pos`, `lcd`,
`tone`/`tone_off`, `save_*`, `load_tiles`, `load_font`, `peek8/poke8`, `bank_peek`, `str_get`, `btnp`/`btn`: each needs a Game Boy
implementation; none of them can be a flat memory write.

## Speed: calibrating the "warn above 30 % of the VLY-1 budget" rule

Same ECHO frames on both machines (level 6, 400 frames: fade-in, 12 moves, win; `evidence/calibration_level6.txt`, `vly run --worst`):

| | VLY-1 (of 120,000 cycles) | Game Boy (of 154 lines = 70,224 clocks) | ratio |
|---|---|---|---|
| average frame | 7.7 % | 22.6 % | 2.9x |
| frame with a step | 16 % (19.5k) | 65-69 % (100-106 lines) | about 4x |
| worst frame | 43 % (win: 52k) | 106 % (164 lines) | 2.5x |
| ECHO's whole-game worst frames: screen-building frames (pause menu 64.6k = 54 %, menu 43.7k = 36 %, grid 41.7k = 35 %) | 54 % | the same screens: menu/pause cursor redraws 80-105 lines on average, 500+ at worst; entering a screen is 8-20 LCD-off frames | 4-6x |

My **first, faithful** translation was far worse: the same 16 % step frame took 2.1 frames (321 lines), because SDCC code is slow where
the VM is fast (16-bit multiply/divide/modulo, 32-bit division for the sound period, one `set_cell` costing about 450 cycles) and because
ECHO redraws a lot every frame (sprites, 20-cell HUD rows). What I changed is listed in the table above; the cost of each change was
small in code (about 300 of the 1,100 lines).

Verdict: **the 30 % line is about right as an upper limit for a port that has been optimised, too loose for a naive port, and it
measures the wrong frame**. A VLY-1 frame at 30 % maps to roughly 100-120 % of a Game Boy frame (late). A naive port was 13x, a good one
3-6x. Two changes to the rule: judge the *gameplay* frames separately from screen-building frames (ECHO's 54 % worst frame builds the pause menu; its
play frames are at most 43 %), and warn earlier for frames that can be spread over several frames (menus, level start).

World 1 (indices 4-8 in `levels.json`, the five UNISON levels) on the Game Boy: mean 36 lines (24 %), 9 of 1,832 frames over one frame (0.5 %),
worst 164 lines (106 %). All 92 levels' stored routes: 480 of 35,663 frames late (1.3 %), worst 215 lines in play (140 %, the three-body
level w6-1), lessons' step frames up to 307 lines (2 frames; the lesson text is the cost). Careless play for 60,000 frames
(`evidence/careless_*.txt`): see `rom/README.md`; the late frames are lesson steps, level starts and menu cursor redraws.
Building a screen (`enter()`) takes 8-20 frames with the LCD off (title to menu 8, menu to level 15, pause to grid 20; `evidence/lcd_off_frames.txt`),
hidden by the fade to black but 5-10x what the VLY-1 does in a frame: `clear_maps()` alone is 4,096 stores in SDCC code.

## Testing a port: `vly test --target gbc`

The port is tested with the game's own test specs, on the ROM, in the PyBoy emulator (`python3 -m pip install pyboy`; the command stops with install instructions if Python or PyBoy is missing). The full reference is in `vly docs cli` ("Game Boy Color tests"); what matters for a porter:

1. **Keep the variable names.** The tests read the game's variables by name through the linker map (SDCC: `-Wl-m`; the build must keep globals non-`static`, or `-Dstatic=` as the ECHO build does). `expect.words` / `expect.bytes` of the VLY-1 tests then work unchanged. Where the port numbers things differently (states, because a screen was dropped) give the test a `gbc` object with its own `set`, `ready` and `expect`.
2. **Input timing is explicit.** The recorded script is counted in Game Boy frames from the moment the test starts (after `ready`). Every press is held at least `hold` frames (default 4), cut short so the button is released the frame before its own next press. VLY-1 never misses a one-frame tap, a port that runs a frame late does: that was the first symptom of "too slow" in ECHO (levels 1 and 2 lost 4-frame taps). `hold: 1` gives the script as written, which is the way to test that a port is fast enough: if the test only passes with a long hold, the frame work is too heavy.
3. **Pin the frame time too.** A port that keeps a worst-frame counter in a variable can bound it in the same spec: `"words": { "vgb_maxlines": "<=154" }`.
4. **Prove the test can fail.** A deliberately broken ROM (here: the left/right step table swapped in the binary) fails 92 of 94 of ECHO's tests, and one wrong expectation fails exactly one (`evidence/vly_test_gbc.txt` in the port's folder).

## The shared runtime and the second port (stage 1 results)

**The runtime** (`runtime/gbc/`, README there): `crt0.s`, a frame loop, `set_cell` / `put_text` / `sprite` (with an allocator and flicker) / `bg_pal` + fades / `tone` + sfx + music /
`btn` / save / banked reads / `load_tiles` / `load_font`, in VLY-1 names and values. ECHO was rebuilt on it (its own hardware layer deleted, the tape and music tables stayed in the game): all **92
stored routes win in exactly par moves**, the 94 tests of `vly test --target gbc` pass, and 212 of 214 screenshots at many states are pixel-identical to the first build (the other 2 differ for a few
frames by an animation phase and a queued write; `evidence/runtime_parity/` in the port's folder). ECHO's frame time is about the same (careless play, world 1: mean 55 lines against 50 before, worst frame 437 against 631; the 92 routes' worst frame 119 lines against 161).

**STAR RAPTOR** (`games/star-raptor/gbc/`, README there) is a hand port of a real-time shooter to the runtime: three stages, three bosses, up to 40 objects on screen, sound effects. The port is **logic-exact**:
`vly test --target gbc` runs the game's own 13 tests on the ROM and all pass, including the bot's 15,870-frame winning run through all three bosses. The first port was **not playable at speed**: **22.7 game frames a second**
(mean frame 213 % of a Game Boy frame), because a runtime `sprite()` call per sprite per frame costs 1,100-3,500 cycles and SDCC's array code costs about 2,000 cycles an enemy per pass. A second, hand-tuning stage
(next section) took it to **56.0 game frames a second** with the same logic and the same pictures. The honest numbers and what they mean for a compiler are in that README. The short list:

* A real-time port needs inline OAM writes with static slots (not a call per sprite), byte-typed arrays, and cost reports; the VLY-1 share-to-Game-Boy ratio is **3 times for ECHO and about 20 times for STAR RAPTOR**, so no single factor can predict a port.
* Recorded input must be counted in **game frames** (`"clock": true`), or a port that runs late desynchronises its bot after seconds. VLY-1's "lower sprite number is in front" costs a re-pack on every show/hide.
* Exactness is possible: same 16-bit arithmetic, same xorshift32, same stage scripts gave the identical game, which is what lets the VLY-1 tests be the Game Boy tests.

### `vly check --target gbc`: what was added, and what it predicted against what was measured

Added from the list below (each with a test in `test/check-gbc.test.js`): per-state frame cost (`gbc_frame_cost`, using the game's `state` variable), map cells changed per frame (`gbc_cells`), palette entries changed per frame
(`gbc_palette`), tile art rewritten (`gbc_tile_writes`), sprites that move or change per frame (`gbc_sprite_updates`, new), a calibrated frame-work estimate from counted operations (`gbc_estimate`, stage 2: see "Making a port fast"), sprite shape (`gbc_sprite_shape`: odd first tile; `gbc_singles`; `gbc_scanline_16`: objects per line in 8x16 mode with 8x8 sprites counted 16 tall),
the tile budget (`gbc_tile_budget`: slots loaded and tiles numbered 256+), audio (`gbc_audio_volume`: pulse volume changes while sounding; `gbc_audio_triangle`: more than 4 levels; `gbc_audio_noise`), and the window (`gbc_window`).
Not done: expensive-operation counts per frame (the VM does not count MUL/DIV/MOD per frame), save/ROM split.

| Check | On ECHO (VLY-1 run) | What the port measured |
|---|---|---|
| `gbc_scanline_16` | 19 objects on a line (the tape) | 19 on the VLY-1 run; the port moved the tape to the window |
| `gbc_sprite_shape` | 2 sprites start on an odd tile | the converter needed exactly 2 pads (before `arr0` and `edge_l`) |
| `gbc_tile_budget` | 406 slots hold art, 23 sprite tiles and 17 background tiles are 256+ | the port needs 460 tiles and both video banks |
| `gbc_palette` | 1,064 frames change more than 24 entries (max 52) | 64 entries per fade step: shadow palettes copied one half per VBlank |
| `gbc_cells` | 85 frames change more than 200 cells (max 354) | a lesson change drew 100+ cells; screen builds with the screen off took 8-20 frames |
| `gbc_audio_triangle`, `gbc_audio_volume` | triangle uses 10 volumes, pulse volumes ramp in 18,398 frames | wave channel has 4 levels; notes use hardware envelopes |
| `gbc_sprite_updates` | 16 sprites change in 1 frame in 20 (68 % of a frame by the call model) | the step frames were 50-140 lines (30-90 %) |
| **On STAR RAPTOR** | | |
| `gbc_sprites` | FAIL: 54 objects needed at once | 40 on screen (the limit), the rest flickered or dropped |
| `gbc_scanline_16` | 14 objects on one line | 14 on one line, in 1.1 % of frames (the check says 12 in the unflagged 8x8-mode count) |
| `gbc_sprite_updates` | 21 sprites change in 1 frame in 20: about 90 % of a frame for the calls alone | the sprite machinery took about 45 % of a mean frame of 2.1 frames: right order of magnitude |
| `gbc_frame_cost` | passes (p95 14.8 % of the VLY-1 budget) | **missed**: p95 was 3.7 Game Boy frames; the per-state threshold cannot see a 20-times ratio, `gbc_sprite_updates` did |
| `gbc_palette`, `gbc_audio_volume` | 120 frames over 24 entries; 2,589 frames of volume ramps | fades 72,000 cycles a step; sound effects use the hardware envelope |
| `gbc_cells` | passes (9 frames over 40 cells) | cell queue high-water 37 of 256 in play |

## Making a port fast (stage 2: STAR RAPTOR from 22.7 to 56.0 game frames a second)

Goal of the stage: as close to a stable 60 game frames a second as hand work gets, **without** losing correctness (the game's own 13 tests on the ROM, including the 15,870-frame bot run through three
bosses, stay green; the 11 compared screens stay pixel-identical after every step), and to learn what a compiler's output has to look like. Result: **56.0 frames a second**, mean frame 106 lines of 154 (69 %),
**5.1 % of the frames still late** (stage 3: 8.8 %), worst frame 382 lines (2.5 frames; two frames over 2). Not a stable 60. Evidence: `games/star-raptor/gbc/` (`opt_log.tsv`, `measure_full.txt`, `profile.txt`,
`evidence/`), the hot code in `star_a.s` and `runtime/gbc/vgb_ents.s`, `vgb_gfx_a.s`.

### The steps, with measured gain and what kind of step each is

Each row is the whole recorded bot run on the ROM (15,870 game frames), all columns in `opt_log.tsv`. **M** = mechanical: a compiler could produce it from types and ranges alone. **T** = a template:
a compiler could emit it if the source has the right shape or annotation (what the shape is, in the next list). **H** = human insight: a data structure or algorithm the source does not state. **B** = changes
what is observable (it is stated where; the 13 tests and the 11 pictures still hold).

| # | Step | fps | gain | Kind |
|---|---|---|---|---|
| 0 | stage 1: a runtime `sprite()` call per sprite per frame, game in C | 22.7 | | |
| 1 | **entity lists**: things live in arrays of records with a 6-byte header (`on, tile, attr, fl, xb, yb`); one assembly pass writes the OAM objects of every active record in list order | 30.9 | +8.2 | T (needs the record declaration), **B** (when crowded the lists marked THIN are drawn at half rate for 12 frames: flicker instead of the hardware always dropping the same sprites; 1,625 frames of 15,870, against 777 rotation frames before; objects per line over 10 in 0.1 % of video frames, from 1.1 %) |
| 2 | bullet-vs-enemy test with byte boxes and pointer walking | 32.5 | +1.6 | M (needs value ranges) |
| 3 | the same test in assembly: boxes built once a frame, then a scan of the bullets | 42.3 | +9.8 | T (a primitive "does any of list A overlap list B"), H (building the boxes once) |
| 4 | emitter with low-byte positions | 39.7 | -2.6 | a failure: SDCC's code for it was worse than the 16-bit version |
| 5 | positions kept as **biased bytes** (pixel + 64, saturated) wherever a thing moves; the emitter only does 8-bit compares | 42.0 | +2.3 over 4 | M (strength reduction of a range), but needs the range rule |
| 6 | `draw_play`, `world_update`, streaks, booms: byte math, tables for tile and palette by type, pointer walking, set-up moved to state entry | 47.2 | +5.2 | M (types, tables, hoisting), H (moving set-up out of the frame) |
| 7 | box compaction and a y-window early out | 48.7 | +1.5 | H |
| 8 | enemy bullets in assembly | 50.8 | +2.1 | T (the same loop shape as 3) |
| 9 | enemy boxes from the byte header | 51.2 | +0.4 | M |
| 10 | crowd count with the bands in high RAM | 51.9 | +0.7 | H (a data-structure placement) |
| 11 | sound sweep table built at start (a 32-bit division per effect was a 25,000-cycle spike) | 52.3 | +0.4 | M (loop-invariant, constant folding), fixes the p99 |
| 12 | HUD without software divisions (75,000 cycles on a score change) | 53.2 | +0.9 | M (division by 10: subtraction table), fixes the worst frames: p99 342 to 247 lines |
| 14 | `update_enemy` through a record pointer; overlap test written out | 53.6 | +0.4 | M (common subexpressions, inlining) |
| 15 | the enemy prologue and the ship-overlap test in assembly | 54.5 | +0.9 | T |
| 16 | 16-bit modulo by a byte in assembly (shift and subtract) | 55.0 | +0.5 | M (a better library routine) |
| 17 | xorshift32 on four bytes in assembly | 55.0 | 0 | M, no gain here: kept |
| 18 | HUD redraws only the fields that changed (a cell write costs about 1,000 cycles even when it changes nothing) | 55.6 | +0.6 | T (dirty fields) |
| 19 | the fade step in assembly (runtime: 72,000 to 28,500 cycles) | 56.0 | +0.4 | M (a library routine), fixes the frame drops in every fade |

What was **not** done: static OAM slots (VLY-1 can need 54 objects against the hardware's 40, so a fixed slot per sprite cannot stand for the priority cut; the builder compacts in the same pass), dirty bits for
objects (rewriting an object costs about what testing it would), spreading work over frames (the game is frame-exact: moving logic changes the bot's outcome; only presentation work could move and the HUD is
already incremental), moving cold code into a second code bank (see below).

**What exact sprite priority costs.** With the stage-1 allocator, keeping "lower sprite number is in front" cost about 20 % (17.1 against 20.5 game frames a second). With entity lists it costs nothing
(list order is the priority; each list covers a range of VLY-1 sprite numbers), but the lists have to be ranges: a game that interleaves numbers between lists cannot use it as is.

**Code banking.** `bank_call(bank, fn)` (runtime, bank 0) maps a bank at 0x4000, calls, and maps bank 1 back: **260 cycles a call, 170 more than a plain call** (`runtime/gbc/bench`). A cold function (title, cards, ending,
pause) costs that once per use. No code was moved: STAR RAPTOR's code is 31.0 KB of the 32.6 KB banks 0-1 hold, and the one time the limit bit was the timing build.

### Profiling a port: what to trust

* **Program-counter sampling from the emulator is wrong** for a frame loop (it aliased onto the first function of each frame: "hit_boxes 24-35 %" was an artefact).
* **A hook per call inflates** short functions (the builder showed 50,000 cycles against 24,000 measured).
* **In-ROM timers on the DIV register are right** (256-cycle ticks; compile them in only for the profile, they cost 1,500 cycles a frame) **but wrap at 65,536 cycles**: the HUD read "8,000 cycles" until a line
  marker (`rLY` at points of the frame) showed 75,000. Look at the worst frames, not only the means: the five costs that mattered most (HUD, a 32-bit division, the fade, `%`, `sprite()`) were each 25-75 % of a frame on the frames
  where they ran, and invisible in an average.
* Micro-benchmarks in a bench ROM (`runtime/gbc/bench`) are reliable and cheap; use them to price a runtime call before building around it.

### Answers for the compiler stage

**(a) What is mechanical, what needs insight, what changes behaviour.** Mechanical (about 9.5 of the 33.3 frames a second won, counting step 6 as mechanical): byte typing from ranges, record pointers instead of indexed arrays, common-subexpression and
hoisting, constant tables for division and sweep set-up, a shift-and-subtract `%` and `/` by bytes, inline 32-bit logic, a table-driven fade. Template (about 21.6): a record-list OAM emitter, a "does any of A overlap B"
primitive, per-field dirty redraw, a prologue for "move, count, cull". Human insight (about 2.2, but they decide what the templates are): building boxes once per frame, the y window, putting the crowd bands in
high RAM. Behaviour-changing, and so needing a rule: the crowd policy (rotate vs half rate), the 40-object cut order, saturating positions to a byte (exact inside the range, a defined clamp outside it), and anything
that spreads work over frames.

**(b) The smallest set of source rules and annotations that makes a game port-friendly.**
1. **Things in arrays of records**, one array per priority class, with `on`, a position, a tile and an attribute as plain fields; sprite numbers as `base + i` per array (so list order is VLY-1's order).
2. **Value ranges**: positions as 0-255 pixels (or "within -64..191") and counters, timers and coordinates declared as bytes; no `int` where a byte does. The compiler infers what it can; the annotation is for the rest.
3. **A collision primitive** (`any_overlap(list_a, list_b, box)`) instead of two nested loops with a hand-written test.
4. **No `/`, `%` or 32-bit arithmetic in per-frame code** except by constants the compiler can strength-reduce; timers as down-counters.
5. **Redraw on change only**: text and HUD drawn from a "dirty" flag, never per frame; fades through the runtime's shadow palettes.
6. **A frame budget** (`@budget(lines)`): the compiler or `vly check` reports the estimated frame cost against it.
7. **Frame-counted tests** (`"clock": true`): recorded input counted in game frames, so a port that runs late is still testable.

**(c) The achievable ceiling.** Best measured: **56.0 frames a second** (mean frame 69 %, 5.1 % late frames, stage 3 8.8 %), after about 20 hand steps. What a compiler that does all the **M** steps and the **T**
templates would emit is, by the table, close to the same code (the T steps are the same loops); the hand steps that a compiler would miss are the **H** ones and are worth about 2 frames a second here. A perfect
compiler plausibly reaches about **55-58** (an estimate, not a measurement); a compiler that only does the mechanical steps (typing, tables, record pointers, no templates) reaches about **32** (steps 2, 5, 6, 9, 11, 12, 14, 16, 17, 19); one with templates
but no typing about **44** (the templates' gains do not add up exactly: some need the typing). The remaining cost is the object build (14,000 cycles for 20 objects over 60 records plus 3,900 for the crowd count, 37 % of a mean frame) and the game's own per-enemy logic
(boss scripts in 16-bit C), neither of which is mechanical to shrink further. **A real-time sprite-heavy game is playable through a compiler**: 56 frames a second with 5 % frames one frame late is a game that
runs about 6 % slow with an occasional hitch, and with the same logic and pictures. A stable 60 for this game would need the object build and the boss logic in assembly too (an estimate: about 10 % less frame time; not tried) and was not reached.
Without the entity-list shape and byte typing the same game runs at 22.7: **the source shape decides it**, so the rules in (b) belong in the language, not in a hope that the optimiser will find them.

**(d) The predictor.** `vly check --target gbc` now reports `gbc_estimate`: frame work in lines of 154 for a first port (runtime `sprite()` calls, game logic in C) and for a tuned port, from the **counted operations** of
the VLY-1 run: cycles = base + (sprites that move or change in the frame) x per sprite + (palette entries that change) x per entry. Fitted per frame on STAR RAPTOR's bot run (15,870 frames, same input on VLY-1
and ROM, the ROM's own line counter as truth; `games/star-raptor/gbc/tools/calibrate.py`, `evidence/calibration.txt`): first port base 10,950, per sprite 9,930, per palette entry 5,140; tuned port
16,440, 2,300, 4,550. Error: per frame correlation 0.85 (first port) and 0.82 (tuned); mean frame 327.5 predicted against 327.5 measured (fit) and **-1.3 % when fitted on the first half and tested on the second**
(tuned: +2.1 %); p95 481 against 575 and p99 590 against 740 (the tail is underestimated by about 20 %); late-frame share 97.5 % against 97.3 % (first port), 2.8 % against 5.4 % (tuned); mean absolute error per frame
11-12 % of the mean. **On ECHO, which is not in the fit:** predicted mean 57.4 lines against 55.2 measured (+4 %), p50 24 against 25, p99 610 against 373 (the tail over-predicted: palette fades during screen
changes, which the ROM does with the screen off), late share 5.9 % against 4.9 %. What failed: any term in the VLY-1 cycle count of the frame (the Game Boy to VLY-1 ratio was 3 for ECHO and about 20 for STAR RAPTOR, so a fit on it
over-predicted ECHO by 100 %); counted operations carry across, a cycle ratio does not. Two games is a small calibration: treat the coefficients as the second digit of a guess, and the tuned-port figures as a lower bound.

## The compiler: what it supports, what it refuses, how to write a port-friendly game

`vly build --target gbc` (stage 3) compiles VLY source to C, builds it with SDCC against the runtime in `runtime/gbc`, and writes `<out>/<name>.gbc`, the linker map (with every VLY global under its VLY name, so
`vly test --target gbc` reads them) and `gbc.test.json`, the game's own `vly.json` tests as a clock-mode spec. Code: `src/gbc/` (`emit.js` VLY to C, `program.js` the program, `assets.js` tiles, `index.js` banking and the
build, `rt/` the C and assembly the generated code calls). It reuses the VLY front end (parser, constants, asset packing); VLY-1's own code generation is untouched.

### What it does

* **Exact language semantics.** One VLY value is one C `int` (16 bits): wraparound, signed `<` and `>>`, shift counts modulo 16, signed `/` and `%` truncating toward zero, division by zero giving 0xFFFF / the dividend,
  xorshift32 `rnd()`/`srand()`, `fmul`, `udiv`/`umod`, `ult...`. C leaves the order of evaluation open; VLY-1 does not (a variable on the left of an operator is read after a call on the right), so the emitter puts calls in temporaries
  where the order would otherwise differ.
* **The VLY-1 memory map as a library.** `peek`/`poke` of map cells, sprite table, palettes, registers (LCDC, scroll, window), input, audio channels, save RAM and banked ROM data are decoded by `rt/vgbvm.c`. A constant region base plus an offset
  (`BG_MAP + ...`, `OAM + ...`) is recognised at compile time and becomes a direct call; an address held in a variable goes through the runtime decoder (counted: `vly check --target gbc` lists these). Moved on purpose:
  `SAVE` and `FONT` (from 0x6000 / 0x6400, which are ROM on the Game Boy) to 0xE000 / 0xE400, and banked data is read through a window at 0x8000 (the hardware window at 0x4000 also holds code).
* **Assets.** Tilesets are converted at build time (planar tiles, 16x16 sprites as column-major 8x16 pairs, 8x8 sprites in functions that draw sprites get a blank partner); `load_tiles` / `load_font` become "this segment is now at VM tile N"
  and map cells and sprites are translated through ROM tables (`vm_load_seg`), so computed `first` arguments work. `asset ... bank`, `strings`, `records` keep their bank numbers (GB bank = VLY bank, 8 KB of 16 used).
* **Code banking.** Code over 32 KB is split: the largest functions (in call-graph order, so callers and callees share a bank) go to code banks; calls that cross banks go through gates in bank 0 that switch the bank and back
  (`gt_f` for game functions, `vg_x` for the VM functions, which live in bank 1 with the runtime). Strings, tables, arithmetic helpers and SDCC's own multiply/divide routines are linked into bank 0 so banked code can reach them.
* **Optimisations (each measured below):** one call into the sprite table instead of four decoded pokes; division and modulo by powers of two as shifts; by a byte constant in assembly (600 cycles against 1,500-3,000); screen off during `init()`;
  bulk `fill` of map regions by cell; the VM sprite table becomes Game Boy objects once a frame by an assembly builder (no runtime allocator), or, for a program that draws only with `spr()`, objects written at once with no table; `tone()` is applied once a frame; `set_cell`, `fill_cells`, `put_text` are runtime loops.
* **Test hooks.** The runtime's frame counters and `vgb_frame_begin/end` are the generated program's, so `"clock": true` recorded input works; `vly build` writes a spec from `vly.json`.

### What it refuses (file:line, nothing guessed) or cannot do

| Construct | Behaviour |
|---|---|
| `asm("...")` | refused: no Game Boy equivalent |
| `halt()` | refused: it ends the whole routine from any depth; use `return` |
| `load_tiles` with something other than a tileset name, or a partial count | refused |
| a program whose variables leave under 260 bytes of the 8,160 for the stack | refused, with the numbers (STAR RAPTOR with its full-screen window: 7,964) |
| writes to tile RAM at run time (`poke(TILES + ...)`), reads of the window map, byte writes into map cells | counted in `vm_faults`, not performed / slow |
| the "every sprite at (0, 0)" power-on state of VLY-1 | not reproduced (programs hide their sprites first) |
| more than 512 Game Boy tiles after conversion, two tilesets loaded over each other at the same time | refused / last load wins |
| `master_volume`, `func ... bank N` | ignored (the compiler places code itself) |
| absolute addresses of SAVE / FONT | moved (see above) |

### Results (all with the game's own tests, in clock mode)

| Game | Tests on the ROM | Size | Speed: game frames a second, lines of 154 per frame | Hand port |
|---|---|---|---|---|
| ECHO (1,112 lines, 92 levels), 5 `@memo` / `@cache` / `@lerp` annotations in `play.vly` | **107 / 107** of its own `vly.json` tests on the ROM (the 35 others look at a picture hash, cycles or saves), including the whole playthrough of 4 lessons and 88 levels, with `--check-cache` (`vm_cache_bad` 0); and the 94 / 94 of the hand port's translated spec. Pictures at 4 states compared with the free-running counter `t` aligned: 0 of 23,040 pixels differ | code 31.7 KB in banks 0-1 plus 2 code banks (30 KB), 7.8 KB work RAM, ROM 256 KB | **23.0** on a route (level 60): mean 193, p50 48, p95 969, worst 1,334 lines; late frames 44 % (before annotations 16.0 fps: mean 387, p50 314) | 50.3 fps: mean 44, p50 13, p95 155, worst 208 lines: the generated ROM is **0.46** of it |
| TUMBLE (289 lines), no annotation | 6 / 6. Pictures: the "taps" picture exact once `frames()` is aligned, the title (random shower seeded by `frames()`, which counts the boot frames on the ROM) and "START deals" (the screen is still being built through the cell queue, 40 cells a VBlank, at the compared frame) differ | code 27 KB, ROM 64 KB, RAM 5.9 KB | **43.9** on its 3,000-frame bot run: mean 142, p50 126, p95 251, worst 14,386 (a screen change); late 27.6 % | none |
| STAR RAPTOR (915 lines), no annotation | 8 / 8, including the 15,870-frame bot run through three bosses, at the full window; every test also checks `vm_oam_drop` 0. Pictures with the random seed pinned: the stage card exact, 6 of 8 consecutive gameplay frames exact, the other two 6 pixels (one frame of the flame animation: a frame that overran shows the previous frame's objects) | code 31.9 KB in 2 code banks, RAM 7.4 KB, ROM 128 KB | **28.5**: mean 247, p50 232, p95 331, worst 4,179; late 95.6 % (before stage 5: 15.6 fps, mean 513) | 22.7 (first hand port), 56.0 (tuned): 1.26 and **0.51** |

The hand port's `hold: 4` spec does not work on the generated ROMs (they are slower, and a held input counts as several frames); the same specs with `"clock": true` pass. The hand ports' state numbers differ from the VLY source's (no HOWTO state), so the 94-test hand spec
was translated (state 5 to 6 and so on); the 107 tests of ECHO's own `vly.json` run on the ROM unchanged (`vly build --target gbc` writes them as `gbc.test.json`). ECHO needed annotations to get from 16 to 23 fps (below); TUMBLE and STAR RAPTOR need none. ECHO's tape (19 objects on one line) is handled by the runtime's crowd rule (flicker), not moved to the window as the hand port does.

**The pixel differences, with their causes shown.** Three kinds, none a compiler fault: (1) the free-running counters. `frames()` and any counter incremented every frame count the boot frames on the ROM (the test starts about 80 game frames after power-on): ECHO's `t` (animation phase) and TUMBLE's `frames()`
(the fair bag and the title's shower) differ until aligned; with `set: { t: 0 }` / `{ fcn: 0 }` ECHO's four compared screens are exact and TUMBLE's "taps" screen is exact (0 of 23,040 pixels). STAR RAPTOR seeds `srand(frames(), ...)` at START, so its enemies differ unless the seed is pinned. (2) The screen is still being built: a new screen goes through the cell queue at 40 cells a VBlank, so a picture taken 10 frames after START
shows a well without its panel (TUMBLE "START deals"). (3) A frame that overran: the objects shown are the ones built in the frame before (STAR RAPTOR: 6 of 8 consecutive frames are exact with the seed pinned, the other two differ by 6 pixels of the flame animation). Looking for the cause also found two real bugs, now fixed: the 8x8
sprites STAR RAPTOR draws through `spr()` had no blank partner tile (the 8x16 object showed the next tile of the sheet under them), and the tile tables were not in bank 0, so the assembly OAM builder read garbage when called from a code bank (rocks drawn as font letters). Before the fix STAR RAPTOR's gameplay pictures differed by about 600 pixels; the "frames()-seeded background" explanation given in stage 4 was wrong.

**Where the time goes (stage 5, measured by ablation and by `--profile`-style line marks, not guessed).** ECHO, the route above, lines per game frame (154 lines = one video frame): a *step frame* (the frame in which you move, one in about 12) costs about 920 lines: `play_frame` 370 (the move counter row is blanked and rewritten, the board cells under plates and doors are redrawn: `put_block` 125, `eval_doors` 50, `advance_time` 90), then the drawing (bodies 90, trail 40, tape 30, sprite calls 70);
the 7 *slide frames* after it cost 250 (4 bodies at 30 lines each, the tape, the OAM build); idle frames 26-37. The hand port's step frame is at most 208 lines because its game logic is written for the Game Boy (byte variables, a once-per-step cache of the positions, tables for the interpolation, text drawn in the window): that is a different program. With the annotations below the compiled ROM is at 0.47 of the hand port.
STAR RAPTOR, lines per game frame: the game logic alone is 140 (an ablation that removes the drawing gives 45 fps); `update_pbullets` (8 bullets against 8 enemies, 16-bit signed compares, 64 pair tests of about 500 cycles each) is 75; drawing is the rest: about 50 lines of `draw_play` and 70 for turning 35 sprites into objects. The hand port reaches 56 fps with entity lists, a box scan in assembly and byte-typed positions (positions as `u8`, which changes the representation of the game, not just the type). The compiler now does the sprite part itself (below) and the rest is arithmetic: 16-bit signed code from SDCC for what the hand port does in 8-bit assembly.

### Step log (ECHO route level 60, 150 frames; p50 / mean lines per frame)

| Step | ECHO | Other | Kept? |
|---|---|---|---|
| stage 3 as committed | 427 / 642 (12.6 fps) | TUMBLE 245 mean | |
| sprite-table calls (`vm_sprite`, `vm_hide`, `vm_oam_set`) in bank 0 (no gate); the pad read as `btn_held` / `btn_new` | 341 / 421 (14.8) | | yes |
| `cell_set` compares with the runtime's map shadow before calling it | 341 / 424 | | no gain, kept (cheaper unchanged cells) |
| profile-guided choice of banked functions (`hot.json`: calls per frame; the coldest per byte go to banks) | 333 / 411 | | yes (optional file) |
| `tone()` period by shift-and-subtract in assembly (runtime, exact for every hz) | 333 / 404 | | yes |
| divide / modulo by a variable in assembly (8 iterations when the dividend fits a byte); `x / 0` as VLY-1 (1 for a negative x) | 320 / 391 | TUMBLE 151 mean (41.4 fps) | yes (also fixes a stage-3 bug) |
| palette words read back from the runtime's colours (RAM -128 B) | 320 / 392 | STAR RAPTOR fits at 18 window rows (7,846 B) | yes |
| in-place expansion of small expression functions (`min`, `max`, `abs`, `sign`, `clamp`, `overlap`) | 314 / 387 | STAR RAPTOR 15.0 to 15.6 fps | yes |
| byte annotation for 38 globals (the hand port's `u8` list) | 321 / 497 | | **dropped: no gain** |
| (stage 5) `@cache` on the drawing routines, `@memo` on `bpos` / `bot_cell`, `@lerp` on `lerp_px`; `vm_gen` invalidation | idle frames 26-37 lines; 94 / 94 | | yes (annotations, below) |
| (stage 5) sprite table to shadow OAM by a direct builder in C (the runtime allocator is no longer used); `put_text` lowered to one call | ECHO 245 mean | STAR RAPTOR 15.6 to 19.0 fps | yes |
| (stage 5) `tone()` is three decoded pokes in std: lowered to `vm_tone` / `vm_tone_off`, applied once a frame; the period of a pitch is kept | ECHO mean 258 to 245 (voices 21 lines to 3) | | yes |
| (stage 5) the table-to-OAM builder in assembly (`rt/vmoam.s`) | 76 / 194 mean (23.0 fps) | STAR RAPTOR 22.7 | yes |
| (stage 5) direct sprite mode: a program that draws only through `spr()` keeps no table (-366 B RAM); `spr()` writes its objects into shadow OAM at once | (ECHO uses `sprite()`: not applicable) | STAR RAPTOR 28.6 fps (mean 243) | yes |
| (stage 5) every 1x1 tile gets an object copy with a blank partner (when the 512 tiles allow); tile tables in bank 0 | | fixes wrong sprite pictures | yes |
| (stage 5) `set_cell`, `fill_cells` lowered to runtime loops | no change (190) | | kept |
| (not done) byte-typed positions, entity lists named by annotation, box-scan intrinsic | | STAR RAPTOR: `update_pbullets` is 75 of 243 lines | see "what is still not built" |

### How to write a port-friendly game (what the compiler can use)

1. Keep per-frame arithmetic to adds, shifts, masks, table lookups and divisions by byte constants; avoid `*` and `/` by variables in loops (each is 800-3,000 cycles).
2. Use constant region bases for pokes (`BG_MAP + n`), not an address you computed in a variable.
3. Draw only what changed (cells, text), not the whole screen each frame; every cell write costs about 1,000 cycles; and keep sprite counts under 40 objects (a 16x16 is 2).
4. Keep the sprite table static where you can: a sprite whose x, y, tile and attribute do not change costs nothing.
5. Keep variables small: the Game Boy has 8 KB and the runtime and VM tables take 6.3 KB (the full-screen window layer 900 B more); an array of 385 bytes is 5 % of what is left.
6. Test with recorded input and `"clock": true`; expect a slower frame than VLY-1's and do not depend on cycle counts.

**What a game author writes:** nothing is required to build; the annotations below are for speed and are comments to VLY-1. `vly.json` `"gbc"` accepts `title`, `winRows` (fewer window rows, saves RAM; default is 4 rows unless the program uses the window, then 18), `allowTightRam`, `sprites` (rows of the VLY-1 sprite table kept; see below), `hints` (annotations given without touching the source), `noDirectSprites`, and the compiler reads an optional `hot.json` beside the ROM (calls per frame by function) to decide what goes to the code banks.

### Annotations (stage 5): what the author knows and a compiler cannot

Syntax: a comment line directly above the `func`, any number of them, exactly `// @name(args)`. They are ignored by VLY-1 and by every tool except `vly build --target gbc`, so the cartridge and its 94 / 107 tests are unchanged; a wrong annotation costs correctness only on the ROM, and `--check-cache` finds it.

| Annotation | Meaning | Use for |
|---|---|---|
| `// @cache(e1, e2, ...)` | skip the call when every expression `e` has the value it had at the previous call | a routine that only draws (writes sprites and map cells, which stay as they were): the expressions are everything the drawing depends on: globals, parameters, parts of them (`(t >> 4) & 1`) |
| `// @memo(e1, ...)` | a pure function of 1-4 parameters: results are kept (8 entries, keyed by the arguments) and forgotten when an `e` changes | position / lookup functions that depend on state you can name (`@memo(path_ver)`) |
| `// @lerp(max=M, step=S, range=R)` | the body is `(a * (M - s) + b * s) / M` with `s = S` limited to `M`: a table replaces the two multiplications and the division, for `a >= R` and `|b - a| <= R`; otherwise the original body runs | pixel interpolation while something slides for `M` frames |

The same can be given from `vly.json` without touching the source: `"gbc": { "hints": { "draw_sprites": [{ "kind": "cache", "args": ["n", "anim"] }] } }`.

Rules that make them exact: an annotated function is never expanded in place; the compiler adds `vm_gen` to every `@cache` / `@memo` input, and it is bumped by anything that can change the picture behind the author's back (`clear_bg`, `fill`, `hide_all_sprites`), so a screen change redraws. A cached function may keep writing state of its own (ECHO's `draw_sprites` does `anim++`): `anim` is in its inputs, so the call runs.
When the inputs did not change, what `@cache` skips are writes the function would have made with the same values (sprites and cells are written through compare-and-skip, so repeating them changes nothing); a function that has an effect other than drawing (a counter, a sound) must not be `@cache`d.

**Check mode.** `vly build --target gbc --check-cache` runs every skipped `@cache` body anyway and counts the runs whose sprite or cell writes differ (`vm_cache_bad`, with `vm_cache_last` naming the function), and every `@memo` hit that disagrees with a recomputation, and writes `vm_cache_bad: 0` into the `expect.words` of every test of `gbc.test.json`, next to `vm_oam_drop: 0` (the `sprites` hint dropped no sprite). ECHO's 107 tests, including the playthrough of all 88 levels, pass with `vm_cache_bad` 0; a deliberately wrong `@cache` is caught (`test/gbc-compiler.test.js`).

**`sprites`.** A ROM keeps VLY-1's sprite table (64 sprites x 8 bytes) unless the game says it uses fewer: `"gbc": { "sprites": 45 }` keeps 45 (ECHO uses slots 0-44: 152 bytes more for the stack). A `sprite()` call for a slot beyond the table is counted in `vm_oam_drop` and the tests fail on it.

**Direct sprites (no annotation).** A program that draws only with `std/sprites` (`spr_begin`, `spr`, `spr_end`) and never calls `sprite`, `move_sprite`, `hide_sprite` or pokes the sprite table through a computed address keeps no table at all: each `spr()` becomes its Game Boy objects in shadow OAM at once (assembly, `rt/vmoam.s`), `spr_end` clears what the last frame left and applies the crowd rule. STAR RAPTOR is built this way (-366 B of RAM, 15.6 to 28.5 fps with the other steps); `"gbc": { "noDirectSprites": true }` turns it off.
Also lowered without any annotation: `tone` / `tone_off` (the three channel pokes become variables applied once a frame), `set_cell`, `fill_cells`, `put_text`, the sprite calls, the pad reads, division by constants.

**A worked example (ECHO, `src/play.vly`).** The game moves in steps and the figures slide for 7 frames after each. Everything about where things are depends on the path (`path[]`, `tgl[]`) and on the step `n`; only the slide counter `anim` changes between frames.
```
var path_ver;                       // bumped whenever path[] or tgl[] changes (level_load, undo): the epoch of the memoised functions
// @memo(path_ver)
func bot_cell(b, t) { ... }         // where guard b is at time t: pure given the level
// @memo(path_ver)
func bpos(k, t) { var s = t - k * dat(t); if (s < 0) { s = 0; } return path[s]; }
// @lerp(max=ANIM, step=anim, range=16)
func lerp_px(a, b) { var s = anim; if (s > ANIM) { s = ANIM; } return (a * (ANIM - s) + b * s) / ANIM; }
// @cache(path_ver, n, lne, bpx, bpy, dd)
func draw_trail(dd) { ... sprite(15 + dots, ...) ... }       // the dots between you and your echo: they move with the step, not the slide
// @cache(path_ver, n)
func tape_prep() { ... }                                       // the notes of the tape
// @cache(path_ver, n, anim, dead, face, lne, lnb, bpx, bpy, shake, (t >> 4) & 1)
func draw_sprites(t) { ... }                                   // everything: skipped on the idle frames, run on the 7 slide frames and the step
```
Four lines of source were changed besides the comments (`path_ver++` where the path is rewritten; and `draw_trail`, `tape_prep`, `draw_phones` were split out of `draw_sprites` so that each can name its own inputs). The 92 stored par routes, the VLY-1 tests and the cartridge behaviour are unchanged. Result on the route: idle frames from 330 to 26-37 lines; the whole route 16.0 to 23.0 fps.

**Stage 6: the portable profile instead of annotations for new games.** `portable.md` (`vly docs portable`) describes how to write a game for both machines from the start with std primitives that have plain VLY bodies and native Game Boy lowering (`std/pool`, `std/hud`, `std/tween`, `std/dcache`), checked by `vly check --profile portable`. It replaces "entity lists named by annotation" for new games: the pool is the entity list, and the compiler recognises calls rather than inferring loops. The measurements are there: NOVA SWEEP, written in the profile, runs at 38 fps on the ROM; an existing array-based game (STAR RAPTOR) gains nothing from partial re-expression with pools (27.9 against 28.5 fps) because its enemies are not in a pool. The annotations of this section remain the escape hatch for code that cannot be restructured.

**What is still not built, and what it costs.** (1) Entity lists named by annotation (parallel arrays `x[]`, `y[]`, `alive[]` plus the sprite loop, lowered to the hand port's entity list and a box-scan in assembly) and byte typing from annotations (`@u8`): not built. The profile above shows why they matter for STAR RAPTOR (the bullet-against-enemy test is 75 of 243 lines) and why they are not a drop-in: the hand port's gain comes from changing the representation (8-bit positions, records the assembly walks), which a comment cannot say; an annotation that names the arrays would have to lower the whole loop nest, not just retype it. A byte annotation for ECHO's 38 variables was tried and gave no gain (step log). The box test of two hot loops was not rewritten by hand in the VLY source either, because the owner's request is to keep the game logic as written.
(2) ECHO's step frame (920 lines) is game logic and text drawing (`draw_moves`, `put_block`, `advance_time`), none of it a pure drawing routine, so `@cache` does not apply; the hand port's 208 comes from rewriting that logic.
(3) Still refused: `asm("...")`, `halt()`, partial `load_tiles`, programs over 7,900 bytes of variables, pokes to tile RAM; the sprite table needs `sprites` when it is not the whole 64.

## Spec alignment candidates (none is made; the owner decides)

Things where the VLY-1 machine and the Game Boy Color differ and the compiler / runtime has to paper over the difference. Each could be removed by changing the VLY-1 specification instead. **No VLY-1 machine, ISA, memory map, C core, WASM or firmware change has been made.** "Who changes" means every implementation of the VLY-1: the JavaScript reference (`src/`), the C core (`c/`), the WebAssembly build, the device firmware (`hardware/`), the conformance cases (`conformance/`), the boot cartridge, the docs, and cartridges already published.

| Candidate | What changes on VLY-1 | Who must change | Risk | Benefit |
|---|---|---|---|---|
| **SAVE and FONT addresses** (0x6000 / 0x6400 are ROM on a Game Boy; the port moves them to 0xE000 / 0xE400) | move the save and font windows to addresses that are RAM / readable on both, e.g. into the 0xC000-0xDFFF range | JS machine, C core, WASM, firmware, conformance, `boot`, stdlib constants, every cartridge that peeks these by absolute address (the std library uses names, so most would only need a rebuild) | high: published cartridges built with the old constants break; a version number for the memory map would be needed | removes the address translation in the decoder, makes `peek`/`poke` of save and font valid on the ROM without a slow path |
| **Power-on sprite state** (VLY-1: every sprite at (0, 0) and visible; the Game Boy: hidden) | all sprites start hidden (y word 0x7FFF is already the hide value) | JS machine, C core reset, WASM, conformance hashes of the first frames of games that do not hide their sprites | low to medium: only games that never call `hide_all_sprites` change their first frame (a stray sprite at the corner disappears) | the compiler no longer has to leave an unreproduced case ("not reproduced") |
| **Tile-RAM writes at run time** (VLY-1: any write, any time; Game Boy: VBlank or screen off, 4-8 tiles a frame) | writes to tile RAM go through a queue that applies a limited number a frame (as the map cell queue would), or become `init()`-only like `load_tiles` | JS machine, C core, WASM, firmware, conformance, games that animate by `poke(TILES + ...)` (`vly check --target gbc` already flags it) | medium: changes the timing of art updates | the ROM could support run-time tile animation; today it counts a fault and does nothing |
| **Window-map reads** (readable on VLY-1; the runtime keeps no copy of the window map) | declare window-map reads undefined (write-only), like palettes were made exact by read-back | docs and conformance (check whether a case reads it); the JS machine is unchanged in practice | low | removes `vm_faults` for window reads; saves the 2 KB a shadow would cost |
| **Byte writes into map cells** (a cell is a word; `poke8` writes half) | specify cells as word-write only (a byte write is a read-modify-write, defined) | docs only if kept as is | low | none for speed; the ROM already does read-modify-write |
| **40 map cells per VBlank** (VLY-1: any number, shown next frame; ROM: 40 cells a VBlank, the rest later) | the renderer applies at most 40 map changes a frame and queues the rest | JS machine, C core, WASM, firmware, conformance, every game that builds a screen in one frame (title screens) | high: visible change on VLY-1 itself (screens build over several frames) | VLY-1 pictures equal the ROM's at every frame; the 40-cell limit is felt while developing, not only in `check` |
| **Boot frame counter offset** (`frames()` counts about 80 frames more on the ROM at the start of a test, because the ROM runs its title while the harness warms up) | none on VLY-1 | runtime and test harness only: hold the game's logic until the test starts, or reset `vgb_frames` at start | none for the spec | `frames()`-seeded randomness and animation phase equal at frame 0: removes the largest source of "pixel differences" |
| **Sprites per scanline** (VLY-1: no limit; Game Boy: 10, the rest vanish) | the renderer drops sprites beyond 10 on a line (lowest priority first) | JS machine, C core, WASM, firmware, conformance pictures | high: changes the look of busy lines in existing games | the picture a developer sees is the one the Game Boy shows; `portable_scanline` becomes visible |
| **Pulse volume while a note sounds** (VLY-1: any change each frame; Game Boy pulse: only by restarting the note) | define `tone` volume as an envelope: a start volume and a decay step | audio code in all four machines, `std/music`, `std/sfx`, conformance audio hashes | medium to high: sound changes | exact sound match, no clicks |
| **Sprite sizes mixed** (8x8 and 16x16 together; Game Boy uses one object size) | none required: the compiler uses 8x16 objects with a blank partner for 8x8 tiles | - | - | (already handled: costs tile slots, not speed) |
| **Work RAM 19 KB vs 8 KB** | none: a limit on variables in the profile, not a machine change | - | - | - |

If I had to rank by benefit over risk: the boot counter offset (free, runtime only), the power-on sprite state, the window-map read note; then SAVE/FONT if the project accepts a memory-map version; the cell queue and per-line sprite limit are the ones that would make VLY-1 itself behave like the port and are the riskiest.

## Add these to `vly check --target gbc` (the list as proposed after ECHO; see above for what was built)

These would each have caught a problem before I wrote C:

1. **Per-state frame cost**: p50/p95/max of cycles per frame split by what the game is doing (title, menu, play), and a count of frames above 15 % and 30 %. One worst-frame number hid that gameplay was fine and menus were not.
2. **VRAM writes per frame**: map cells written (via `poke` into BG_MAP/WIN_MAP, `set_cell`, `fill_cells`, `put_text`), tile bytes copied, palette entries written. Game Boy budget: about 40-60 cells and 16-24 palette entries per VBlank when the LCD stays on. ECHO writes 64 palette entries per fade step and 100+ cells on a lesson change.
3. **Expensive operations per frame**: counts of `MUL`/`DIV`/`MOD` (and their cost on an 8-bit CPU), 32-bit operations in the sound code.
4. **Sprite shape rules**: every 2x2/1x2 sprite whose first tile is odd (needs an even tile); every 8x8 sprite (8x16 mode: needs a blank partner and counts 16 lines against the per-line limit); count per-line objects *with the 8x16 height*, not only the opaque rows.
5. **Tile budget**: total tiles loaded by the cartridge (art + font + ui), not only the ones on screen; sprite tiles above 255 need the attribute bank bit; BG tiles above 255 too.
6. **Audio**: `tone()` calls that change only the volume on a pulse channel (impossible without retrigger), distinct volume ramps, whether the triangle uses more than 4 volume levels, noise `hz` range.
7. **Window**: report `window_pos` use (`WX = x + 7`, rows covered; mine covers the board's bottom 4 px on 8-row boards).
8. **Palette writes while the screen is on** (any `bg_pal`/`fade_*` outside a "screen change"), since colour RAM is locked outside VBlank.
9. **Direct writes to the map outside the visible area / `clear_bg()` per frame**: whole-map writes in a frame.
10. **Save size and ROM**: report both code and data separately (ECHO: code+rodata 24.7 KB, data 16.4 KB, needs 4 banks).

## What a general VLY-to-Game-Boy compiler would have to handle (honest list)

- **16-bit semantics on an 8-bit CPU**: unsigned wraparound, signed compares, `* / %` (no hardware divide), arrays of bytes and words, 16-bit `var` globals. Cheap wins (strength reduction of constant multiplies/divides, tables) are what moved the frame time here.
- **The VM's flat memory map**: `poke`/`peek` of OAM, BG_MAP, tile RAM, palettes and I/O registers must be recognised by address and turned into Game Boy operations. ECHO writes the map by `poke` directly in `put_num`, `icon`, `key_box`, `hud_label`. A raw `poke` to an unknown computed address cannot be supported.
- **A VRAM write layer** (shadow map, change detection, queued VBlank writes, LCD-off sections) - the biggest single piece of runtime.
- **A sprite allocator**: up to 64 free sprites of 4 sizes -> 40 objects of 8x16, priority order, 16x16 as 2 objects, 32x32 as 8, per-line overflow policy (flicker rotation), the blank-partner trick for 8x8.
- **Tile numbering and layout**: a symbol table from the art tool; row-major VLY multi-tile sprites vs column-major 8x16; two banks; BG/OBJ addressing; every `T + art_x` constant rewritten.
- **Cycle budget and scheduling**: VLY-1's `frame()` runs to completion in a budget; on the Game Boy it must fit between VBlanks or be split. A compiler cannot split arbitrary code; it can at least report the cost per function and per frame (the check above) and offer a "run this function over N frames" annotation.
- **Banked ROM**: `asset`, `strings`, `tileset ... bank auto`, `bank_peek`, `select_bank` -> `rom_copy`; code placement (hot code in bank 0).
- **Audio**: a tone/volume/duty model per frame -> note events with hardware envelopes; the triangle as wave RAM; noise divisors.
- **Saves**: 1 KB commit model -> battery RAM (easy).
- **Input**: `btn/btnp` (easy).
- **Determinism and testing**: done by hand-ported games already: `vly test --target gbc` runs a game's own tests (recorded inputs, `expect.words`/`expect.bytes`) on the ROM in PyBoy through the linker's symbol map; see "Testing a port" above. A compiler only has to emit the map (and keep the variable names).

The data converters in `tools/` (art, palettes, levels/assets, tables, music, ROM layout) and the verification harness (replay, compare, frame-time, OAM, audio) are game-independent apart from `echo_tape.py` and the level grammar in `levels2gb.py`; the C in `rom/src/hw.c`, `snd.c`, `crt0.s` is the start of a shared runtime.

## How long it took (a guess)

Roughly: a day-scale job for an agent to get the first playable, 80 % of that second half spent on frame time and the VRAM/sprite model, not
on the rules. Compared with writing ECHO's engine in VLY (which has `sprite`, `set_cell`, `tone` built in) the port felt like 3-4x the
work; compared with making the whole game (92 solver-checked levels, audits, design, art, music) it was a small fraction. Label: guess.
