# Porting a VLY-1 game to the Game Boy Color: recipe draft (from the ECHO port)

Status: written after one real port (ECHO, ECHO), SDCC 4.2.0 (`-msm83`), tested in PyBoy 2.9.0 only. Nothing was run on real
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

## Add these to `vly check --target gbc`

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
- **Determinism and testing**: the VLY test specs (`vly.json` tests, `--mem` expectations) could run on the ROM through an emulator if the compiler emitted a symbol map. That is how I verified: every number in this document comes from reading the game's own variables in PyBoy.

The data converters in `tools/` (art, palettes, levels/assets, tables, music, ROM layout) and the verification harness (replay, compare, frame-time, OAM, audio) are game-independent apart from `echo_tape.py` and the level grammar in `levels2gb.py`; the C in `rom/src/hw.c`, `snd.c`, `crt0.s` is the start of a shared runtime.

## How long it took (a guess)

Roughly: a day-scale job for an agent to get the first playable, 80 % of that second half spent on frame time and the VRAM/sprite model, not
on the rules. Compared with writing ECHO's engine in VLY (which has `sprite`, `set_cell`, `tone` built in) the port felt like 3-4x the
work; compared with making the whole game (92 solver-checked levels, audits, design, art, music) it was a small fraction. Label: guess.
