# Porting a finished VLY-1 game to the Game Boy Color

For an agent (or a person) that has a **finished VLY-1 game** and wants a Game Boy Color ROM of it, and only these docs. It is optional: a VLY-1 game never needs a port, the store lists a game for VLY-1, for the Game Boy Color, or for both, and nothing here is required for a listing.

Two ways to develop, chosen per project in `vly.json`:

1. **VLY-only** (the default, `"targets": ["vly1"]`): nothing about the Game Boy is ever checked, printed or flagged. Write the game you want.
2. **GBC-aware** (`"targets": ["vly1", "gbc"]`): `vly check` and `vly test` also run the portable-profile checks (`vly docs portable`): sprite, RAM, tile, palette and map-cell incompatibilities, and constructs a ROM cannot express, are **failures**; the frame rate is **only a warning**, with an estimate and a port-difficulty rating (easy / moderate / hard). `vly test` also runs the game's tests on the ROM when SDCC 4.2 and PyBoy are installed (and says clearly that it skipped them when they are not). Turn it on when the person wants the Game Boy version, from the first line of the game: it is far cheaper than finding out at the end.

## The decision path

```
vly build --target gbc          # 1. compile first (C via SDCC, the runtime in runtime/gbc). A game that builds is already a port.
vly port status                 # 2. measure: the game's own tests on the ROM, trace, pictures, size, speed (see below)
   speed fine?  -> ship the compiled ROM (build/gbc/<name>.gbc). Done.
   too slow?    -> 3. look at where the time goes (vly port perf --profile), then hand port starting from the compiled C
```
"Fine" is your call and the store never requires a number: **30 frames a second or more is a good port, 45 or more a very good one**, and a slower ROM is a valid port (say so on the listing). The compiled ROMs measured so far: NOVA SWEEP (written in the portable profile) 38 fps, TUMBLE 44, STAR RAPTOR 28.5, ECHO 23.0; the hand ports of the last two reached 56 and about 50 (mean 44 lines of 154).
`vly check` in GBC-aware mode predicts the class before you build: **easy** = the compiled ROM should hold 60; **moderate** = about 30-45 compiled, a hand port could reach 60; **hard** = even a hand-tuned port would miss 60 in one frame in twenty (cut the per-frame work first).

## The tools: `vly port`

Run in the project folder (or pass the folder / entry file). The ROM is built into `build/gbc` (reused when newer than the sources, the compiler and the runtime; `--rebuild` forces). Output pictures go to `build/port/`. Every command takes `--json`. Needs SDCC 4.2, Python 3 and PyBoy (`pip install pyboy`).

The ROM is started from a **clean start**: the runtime's `vgb_hold` keeps the game's `frame()` from running until the run begins, so frame 0 of the ROM is frame 0 of VLY-1: `frames()`, the random generator and every variable start where VLY-1's start. (`vly test --target gbc` starts about 80 game frames after power-on; that is why free-running counters and pictures could not be compared before.)

| Command | What it does |
|---|---|
| `vly port trace [--watch a,b,c] [--input SPEC \| --input-file f] [--frames N] [--set v=1]` | runs VLY-1 and the ROM on the same recorded input and compares named state words **every game frame**: the first divergence with both values for every watched word, a side-by-side picture of both at that frame (VLY-1, ROM, difference in red), and the lines of the source that write the diverging variable. Default watch: `state`, then vly.json `"watch"`, then up to 8 scalar globals. |
| `vly port diff [--at 100,300]` | pictures of both at chosen frames, or at the state each of the game's tests ends in; pixel difference count and box, a diff image. The ROM is held 24 frames before the picture so the 40-cells-a-VBlank queue has drained (a screen is never half-built). |
| `vly port perf [--profile] [--input ...]` | frames a second, lines of work (154 = one video frame): mean / p50 / p95 / worst, late-frame %, the 8 worst frames with their game state and buttons, a per-state table; with `--profile` a profile ROM and self lines per function. |
| `vly port status` | one run: build, size (RAM against the 8,160 bytes), the game's own tests on the ROM, trace on the standard input, pictures at the stored states, speed. A PASS/FAIL list; the speed line is INFO with the RECOMMENDED note (never a failure). Exit code 1 on a FAIL. |

The standard input is `--input-file`/`--input`, else the longest recorded run among the project's tests (a recorded `inputFile` wins), else START at frame 30. Counters and the boot offset are handled for you: if a picture or a word differs now, it is a real difference.

**Reading a divergence.** The first frame where a watched word differs is where to look: the writers listed are the candidates; look at what that frame's input did, and at the integer rules in `ref-gameboy.md` ("exact language semantics"). To narrow: `--watch` the variables the diverging code reads. A picture that differs while every word matches is a drawing difference: late frame (objects of the previous frame), more than 10 objects on a line (the hardware draws 10), a palette/colour conversion, a tile the ROM cannot hold, or text drawn in a different order.

## The tests to write

1. **Translate `vly.json`**: the build writes `build/gbc/gbc.test.json` from your tests (`expect.words` / `expect.bytes`; picture hashes, cycles and saves cannot be checked on a ROM). Run `vly test --target gbc build/gbc/gbc.test.json`, or just `vly port status`. Every test also expects `vm_oam_drop: 0` (a sprite fell off a too-small sprite table: set `"gbc": { "sprites": N }`).
2. **Clock mode**: ROM tests count recorded input in *game frames* (`"clock": true`, the default in the generated spec), so a ROM that runs late is still testable.
3. **Trace** the longest recorded run (`vly port trace`): this is the strongest test: every watched word on every frame.
4. **Pictures** at the states the tests end in (`vly port diff`): 0 differing pixels is normal for a good port; a few pixels from a flame animation on an overrun frame is explainable, hundreds are a bug.
5. For a hand port, keep the compiled ROM as the **reference**: same input, compare words and pictures between the compiled and the hand ROM too (`--rom`/`--map` accept any ROM built on the runtime).

## The hand port: method

A hand port is a different program for the same game: same rules, same tests, same pictures, written for a 4 MHz 8-bit CPU with no multiply and no divide. Start from the compiled C (`build/gbc/gen/*.c`) so you begin with a working, tested port, then change one thing at a time and re-run `vly port status` after each (STAR RAPTOR: about 20 steps, 22.7 to 56.0 fps; ECHO to about 50 fps, mean 44 lines of 154). Gains below are measured on STAR RAPTOR (`games/star-raptor/gbc/opt_log.tsv`):

1. **Profile first** (`vly port perf --profile`, the worst frames, the by-state table). The costs that mattered most were each invisible in an average: the HUD on a score change, a 32-bit division, a fade, `%`, `sprite()`. Look at the worst frames.
2. **Entity lists (+8 fps).** Things live in arrays of records with a 6-byte header `{on, tile, attr, fl, xb, yb, ...}`; one assembly pass (`ents_build`, `runtime/gbc/vgb_ents.s`) writes the OAM objects of every active record in list order. List order is the sprite priority. In the portable profile this is `std/pool` (`vly docs portable`).
3. **Byte positions.** Keep positions of things as *biased bytes* (pixel + 64, so a byte holds -64..191); compare bytes, not 16-bit ints (+2.3 over a failed "low-byte" attempt). Counters, timers and coordinates as `u8`.
4. **Collision as a box scan in assembly (+9.8).** Build the boxes once a frame, then scan list A against list B in assembly with byte boxes and pointer walking.
5. **Redraw only on change.** A HUD field that did not change costs nothing; a cell write costs about 1,000 cycles even when it changes nothing. (`std/hud`, `std/dcache`.)
6. **Step-cached drawing.** For a game that moves in steps (ECHO), recompute what depends on the step once per step and animate between steps with a table: a `lerp` table replaces `(a * (7 - s) + b * s) / 7` (compiler: `@lerp` or `tween`); ECHO's draw went from about 130,000 cycles a frame to a cache rebuilt every 7 frames.
7. **Window layer for static screens.** A title, a card or a menu is the window layer over everything (no background rewrite, no 40-cell queue); a long strip of objects (ECHO's tape, 19 objects on one line) is the window too, which costs no objects.
8. **No software division in per-frame code.** `x / 10` for a HUD: subtract-a-table; a 32-bit division per sound effect was a 25,000-cycle spike (build the sweep table at start); `% 6` by a byte constant: shift and subtract in assembly (`vmdiv.s`, 600 cycles against 1,500-3,000).
9. **Tables, not arithmetic**: tile and palette by type in a table; `hz -> period` table (`tone_x` takes the period ready).
10. **Hoist set-up out of the frame** into the state entry (new level, new screen), not per frame.
11. **Hand-write only what the profile points at.** ECHO's mean frame went from 387 to 44 lines of 154 by one function (the sprite drawing) and a cache.

What did **not** work: positions as low bytes through SDCC (worse than 16-bit), static OAM slots when VLY-1 can ask for more than 40 objects (the priority cut needs the compacting pass), spreading logic over frames (it changes the game; only presentation work may move).

## The runtime API and what it costs

`runtime/gbc/vgb.h` is the API (`runtime/gbc/README.md` explains the build). Costs are measured Game Boy clock cycles (a frame is about 70,224; a line is 456):

| Call | Cost / rule |
|---|---|
| `set_cell` / `set_cellp` | about 1,000 even when nothing changes; queued, **40 cells a VBlank** reach the screen; the rest wait |
| `put_text`, `print_u` | one `set_cell` per character; HUD digits: draw only changed fields |
| `sprite(i, x, y, tile, attr)` | 1,100 unchanged, 2,500-5,000 moved (the allocator that keeps "lower number in front"); entity lists ~300 a record |
| `bg_pal` / `obj_pal` | VBlank only, 16-24 entries a frame; shadow palettes and half-and-half copies for fades |
| `load_tiles`, `clear_bg` (screen on) | screen off only (`screen_off()` ... `screen_on()`); with the screen on `clear_bg` queues every non-blank cell |
| `bank_call(bank, fn)` | 260 (170 over a call) |
| divide / modulo by a variable | 700-3,000; by a byte constant in assembly 600; shifts for powers of two |
| 32-bit divide | thousands; never in per-frame code |
| `tone` | pulse: restarts the note when the volume changes; use `tone_env` (hardware envelope, `decay`) for plucks and fades |
| `rand` | xorshift32, VLY-1's exactly |

## Gotchas (everything that bit us)

* **VRAM is locked while the screen is drawing.** Tiles, maps and palettes are written in VBlank or with the screen off; the runtime queues cell and palette writes and flushes them in VBlank. Bulk drawing (a new screen, `load_tiles`, `clear_bg`) wants `screen_off()`; the compiler turns the screen off during `init()`.
* **8x16 objects and the partner tile.** The runtime draws all objects as 8x16 (needed for 16x16 sprites). An 8x8 sprite is an 8x16 object, so the tile after it shows under it: every 8x8 sprite tile needs a **blank partner**. The compiler makes object copies of 1x1 tiles with a blank partner when the 512 tiles allow; a hand port must do the same, and 16x16 art must start on an **even** tile.
* **10 objects per scanline.** More than 10 on a line vanish (always the same ones). The runtime's crowd rule rotates which objects are drawn for 12 frames (flicker instead of a fixed loss). A strip of many small things (a note tape) belongs in the window layer.
* **40 objects in all** (a 16x16 sprite is 2, a 32x32 is 8). VLY-1 allows 64 sprites.
* **Bank switching.** Code over 32 KB goes in banks (the compiler does it); switching costs 260 cycles a call; **tile tables and strings must stay in bank 0** (read from any bank), data banks keep VLY-1's bank numbers; the first bank holds the runtime, gates and string/table data.
* **RAM and stack.** 8,160 bytes in all for variables, the runtime (map shadows 2-3 KB, cell queue, sprite state) and the **stack**; the build refuses above 7,900 bytes of statics (a stack overflow hangs the ROM silently). A 64-sprite table is 512 bytes (`"gbc": { "sprites": N }` shrinks it; a program that only uses `spr()` keeps no table).
* **Free-running counters and the boot offset.** `frames()` on a ROM counts from power-on; a test that starts about 80 game frames later sees different values. `vly port` starts the ROM from a clean start for exactly this reason; seed `srand` with a constant or a player action when the two must play alike.
* **The 40-cells-a-VBlank queue.** A screen built in one frame appears over several; a picture taken early is half-built (`vly port diff` waits). Draw big screens with the screen off or under a fade.
* **Late frames.** A frame over 154 lines takes two video frames; the game runs slower but the logic is exact (frame-counted tests still pass). The picture of an overrun frame shows the objects of the previous frame.
* **Power-on state.** VLY-1 starts with every cell blank (tile 0) and every sprite at (0, 0); the Game Boy boot ROM leaves its logo in VRAM. The runtime clears both maps at boot; a game should still `hide_all_sprites()` before enabling objects. VLY-1 cell value 0 is whatever tile 0 is (the font's space after `load_font(0)`); the ROM shows a blank GB tile.
* **Division and multiply.** No hardware divide or multiply: see the cost table. `x / 0` follows VLY-1's rules in the compiled ROM (1 for a negative x, else 0xFFFF).
* **Save and font addresses.** VLY-1's save window (0x6000) and font (0x6400) are ROM on a Game Boy; the runtime moves them to 0xE000/0xE400 and the decoder translates; use `save_get` / `save_set`, never raw addresses.
* **`tone` volume.** VLY-1 changes a channel's volume every frame; a Game Boy pulse note restarts when its volume changes (a click) and has no per-frame volume: use `tone_env` with a decay. The triangle becomes the wave channel with 4 volume levels (off, 25%, 50%, 100%). Noise pitch moves in octave steps.
* **Window position.** The hardware WX is x + 7 (the runtime converts). The window layer has no readable copy: do not `get_wcell`.
* **A profiler can lie.** Program-counter sampling aliases onto the first function of each frame; a hook per call inflates short functions; in-ROM timers on DIV wrap at 65,536 cycles. Trust the worst frames and `vly port perf --profile` for the order, a micro-benchmark ROM (`runtime/gbc/bench`) for the price of one call.
* **Do not mix** `sprite()` and `ents_build()` on the same screen state (both write the shadow OAM).

## Write your VLY-1 game now so it is easy to port later (optional advice)

Nothing here is required; each item saves a port hours. Setting `"targets": ["vly1", "gbc"]` makes `vly check` tell you when you drift.

1. At most **40 sprite objects at once** and **10 on a line** (count a 16x16 as 2, an 8x8 as one object 16 lines tall); put big things (bosses, logos, tapes) in background tiles or the window.
2. Keep **things in arrays**, one array per kind, `byte` where a value fits 0-255 (positions as pixel + a small offset), or use `std/pool` (it is the entity list).
3. **Redraw only on change** (`std/hud`, `std/dcache`); never rewrite the whole screen per frame; build screens in `init()` or behind a fade.
4. **Spread work**: a level build or a search over several frames; at most 40 map cells and 24 palette entries a frame.
5. **No `/`, `%`, `*` by variables in per-frame loops** (shifts, tables, byte-constant divisors); timers as down-counters.
6. **No tile writes after `init()`**; animate by choosing other tiles.
7. **Do not seed randomness with `frames()`** if the two versions should play alike; **list `"watch"` variables** in `vly.json` (they become the default of `vly port trace`).
8. **Write tests with `expect.words`** and recorded inputs (`inputFile`): they are the ROM's tests for free, and the longest one becomes the trace.
9. Small functions called once per frame beat one function that does everything: a profile can point at them.
