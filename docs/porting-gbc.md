# Porting a finished VLY-1 game to the Game Boy Color

For an agent (or a person) that has a **finished VLY-1 game** and wants a Game Boy Color ROM of it, and only these docs. It is optional: a VLY-1 game never needs a port, the store lists a game for VLY-1, for the Game Boy Color, or for both, and nothing here is required for a listing.

Two ways to develop, chosen per project in `vly.json`:

1. **VLY-only** (the default, `"targets": ["vly1"]`): nothing about the Game Boy is ever checked, printed or flagged. Write the game you want.
2. **GBC-aware** (`"targets": ["vly1", "gbc"]`): `vly check` and `vly test` also run the portable-profile checks (`vly docs portable`): sprite, RAM, tile, palette and map-cell incompatibilities, and constructs a ROM cannot express, are **failures**; the frame rate is **only a warning**, with an estimate and a port-difficulty rating (easy / moderate / hard). `vly test` also runs the game's tests on the ROM when SDCC 4.2 and PyBoy are installed (and says clearly that it skipped them when they are not). Turn it on when the person wants the Game Boy version, from the first line of the game: it is far cheaper than finding out at the end.

**Listing a Game Boy ROM in the store.** The ROM is offered as a download only (no cartridges). ROMs built with the runtime carry the Nintendo logo bytes and a correct header checksum, which an original Game Boy Color checks at power-on, so they are listed as hardware compatible. A ROM without them is still accepted but shown as **Game Boy Color (emulator only)**, and every Game Boy listing says the game is unofficial (not made, licensed or endorsed by Nintendo). Nothing here is required for a listing.

## The decision path

```
vly build --target gbc          # 1. compile first (C via SDCC, the runtime in runtime/gbc). A game that builds is already a port.
vly port status                 # 2. measure: the game's own tests on the ROM, trace, pictures, size, speed (see below)
   speed fine?  -> ship the compiled ROM (build/gbc/<name>.gbc). Done.
   too slow?    -> 3. look at where the time goes (vly port perf --profile), then hand port: vly port init (the skeleton), the runtime API, and a worked example
```
"Fine" is your call and the store never requires a number: **30 frames a second or more is a good port, 45 or more a very good one**, and a slower ROM is a valid port (say so on the listing). The compiled ROMs measured so far: NOVA SWEEP (written in the portable profile) 38 fps (its **hand port, done from these docs by an agent that had never seen the game, runs at 60 fps, mean 33 lines, 0% late**: the tuned-port estimate of 61 lines was conservative), TUMBLE 44, STAR RAPTOR 28.5, ECHO 23.0; the hand ports of the last two reached 56 and about 50 (mean 44 lines of 154).
`vly check` in GBC-aware mode predicts the class before you build: **easy** = the compiled ROM should hold 60; **moderate** = about 30-45 compiled, a hand port could reach 60; **hard** = even a hand-tuned port would miss 60 in one frame in twenty (cut the per-frame work first).

## The tools: `vly port`

Run in the project folder (or pass the folder / entry file). The ROM is built into `build/gbc` (reused when newer than the sources, the compiler and the runtime; `--rebuild` forces). Output pictures go to `build/port/`. Every command takes `--json`. Needs SDCC 4.2, Python 3 and PyBoy (`pip install pyboy`).

The ROM is started from a **clean start**: the runtime's `vgb_hold` keeps the game's `frame()` from running until the run begins, so frame 0 of the ROM is frame 0 of VLY-1: `frames()`, the random generator and every variable start where VLY-1's start. (`vly test --target gbc` starts about 80 game frames after power-on; that is why free-running counters and pictures could not be compared before.)

| Command | What it does |
|---|---|
| `vly port trace [--watch a,b,c] [--input SPEC \| --input-file f] [--frames N] [--set v=1]` | runs VLY-1 and the ROM on the same recorded input and compares named state words **every game frame**: the first divergence with both values for every watched word, a side-by-side picture of both at that frame (VLY-1, ROM, difference in red), and the lines of the source that write the diverging variable. Default watch: `state`, then vly.json `"watch"`, then up to 8 scalar globals. |
| `vly port diff [--at 100,300]` | pictures of both at chosen frames, or at the state each of the game's tests ends in; pixel difference count and box, a diff image, and **what it suspects** when the cause looks like a setup mistake: map cells that hold a tile in video memory the runtime never wrote (the boot logo, a write that bypassed `set_cell`), tiles that are empty in video memory (a `load_tiles` that ran with the screen on), each with the fix. The ROM is held 24 frames before the picture so the 40-cells-a-VBlank queue has drained (a screen is never half-built). |
| `vly port perf [--profile] [--input ...]` | frames a second, lines of work (154 = one video frame): mean / p50 / p95 / worst, late-frame %, the 8 worst frames with their game state and buttons, a per-state table; with `--profile` a profile ROM and self lines per function (compiled ROM) or, for a hand ROM (`--hand`/`--rom`), lines between **marks** (below). |
| `vly port init [--force]` | makes the skeleton of a hand port in `<project>/gbc`: `build.sh` (art -> tiles -> layout -> runtime -> your C and assembly -> ROM, with the sprite-singles list and the window rows filled in), `src/<name>.c` (the `game_init` checklist, the game's scalar variables as `i16` words by their VLY names, `vm_oam_drop`, the pad, profile marks, a frame loop) and `src/<name>_a.s`. It builds and boots as it is; `vly port status --hand` passes its build step. |
| `vly port status` | one run: build, size (RAM against the 8,160 bytes), the game's own tests on the ROM, trace on the standard input, pictures at the stored states, speed. A PASS/FAIL list; the speed line is INFO with the RECOMMENDED note (never a failure). Exit code 1 on a FAIL. **`--hand`** (builds `gbc/build.sh` and uses `gbc/build/<name>.gbc`) or **`--rom r.gbc --map r.map`** (any ROM built on the runtime) make it, and trace, diff and perf, work on a hand-made ROM instead of the compiled one. |

The standard input is `--input-file`/`--input`, else the longest recorded run among the project's tests (a recorded `inputFile` wins), else START at frame 30. Counters and the boot offset are handled for you: if a picture or a word differs now, it is a real difference.

**Reading a divergence.** The first frame where a watched word differs is where to look: the writers listed are the candidates; look at what that frame's input did, and at the integer rules in `ref-gameboy.md` ("exact language semantics"). To narrow: `--watch` the variables the diverging code reads. A picture that differs while every word matches is a drawing difference: late frame (objects of the previous frame), more than 10 objects on a line (the hardware draws 10), a palette/colour conversion, a tile the ROM cannot hold, or text drawn in a different order.

## The tests to write

1. **Translate `vly.json`**: the build writes `build/gbc/gbc.test.json` from your tests (`expect.words` / `expect.bytes`; picture hashes, cycles and saves cannot be checked on a ROM). Run `vly test --target gbc build/gbc/gbc.test.json`, or just `vly port status`. Every test also expects `vm_oam_drop: 0` (a sprite fell off a too-small sprite table: set `"gbc": { "sprites": N }`).
2. **Clock mode**: ROM tests count recorded input in *game frames* (`"clock": true`, the default in the generated spec), so a ROM that runs late is still testable.
3. **Trace** the longest recorded run (`vly port trace`): this is the strongest test: every watched word on every frame.
4. **Pictures** at the states the tests end in (`vly port diff`): 0 differing pixels is normal for a good port; a few pixels from a flame animation on an overrun frame is explainable, hundreds are a bug.
5. For a hand port, keep the compiled ROM as the **reference**: same input, compare words and pictures between the compiled and the hand ROM too (`--rom`/`--map` accept any ROM built on the runtime).

### Hand ROMs and the tests: naming and word width

The tests, `vly port trace` and the generated `gbc.test.json` read variables **by their VLY names, as 16-bit words**, through the linker map. A hand port therefore defines each game variable the tests mention with exactly the VLY name and as `i16` / `u16` (two bytes, little endian, signed like VLY's), even if all its values fit a byte and the code works on the low byte (the high byte stays 0): `i16 state, px, py, score;`. A `u8` named `px` would be read as two bytes and compare wrong. `vly port init` writes these declarations from the program. The generated tests also expect the word `vm_oam_drop` to be 0 (a sprite fell off the compiler's sprite table): **a hand ROM does not need it**: a ROM whose map has no `vm_oam_drop` (or `vm_cache_bad`) is simply not checked for it, and the test output says so; define `u16 vm_oam_drop;` if you want the line explicit.

## The hand port: method

A hand port is a different program for the same game: same rules, same tests, same pictures, written for a 4 MHz 8-bit CPU with no multiply and no divide.

**Where to start.** `vly port init` makes `gbc/` with a build that works and a skeleton that boots. You write against the runtime API (`runtime/gbc/vgb.h`, the table below) and read two worked examples: **`games/nova-sweep/gbc`, the small one (220 lines of C and 675 of assembly; 60 fps, mean 33 lines; its README is the method with numbers)**, then `games/star-raptor/gbc` (the big one, entity lists, 56 fps) and, if you have it, ECHO's. **`build/gbc/gen/*.c` is not a starting point**: it is the compiler's VM-layer code (`vm_*` calls, `g_` names, a decoder for VLY-1's memory map): read it to see how the compiler lowered a rule (integer semantics, evaluation order), not to copy it. Port one thing at a time and run `vly port status --hand` after each (STAR RAPTOR: about 20 steps, 22.7 to 56.0 fps; ECHO to about 50, mean 44 lines of 154). Gains below are measured on STAR RAPTOR (`games/star-raptor/gbc/opt_log.tsv`):

### The `game_init` checklist

`game_init()` is entered with the screen **off** and both maps blank (the runtime's `main()` does `screen_off(); clear_maps();` first: the Game Boy boot ROM leaves its logo in VRAM, and VRAM and palette writes are **dropped silently** while the screen is on). In order:

1. `screen_off();` (a no-op when already off; keep it, it says why the rest works) 2. `clear_maps();` 3. `load_tiles(BLOB_tiles_BANK, BLOB_tiles_OFF, 0, TILE_COUNT);` 4. `font_base = FONT_BASE;` and `text_pal = ...;` 5. palettes (`bg_pal`, `obj_pal`; VLY-1 words are 0xRGB, 4 bits a channel: `rgb(r, g, b)`) and the first screen (`set_cell`, `fill_cells`, `put_text`, window cells, shadow OAM at 0xC000) 6. `lcd(...); screen_on();` **last**.

If you forget step 6 the screen stays black; if a picture differs from VLY-1 in a way that looks like garbled text or odd tiles, `vly port diff` says what it suspects (see below).

1. **Profile first** (`vly port perf --profile`, the worst frames, the by-state table). The costs that mattered most were each invisible in an average: the HUD on a score change, a 32-bit division, a fade, `%`, `sprite()`. Look at the worst frames.
2. **Objects: static slots or entity lists.** With **at most 40 objects in all and fixed ownership** (each thing always owns the same objects: NOVA SWEEP has 30), use **static OAM slots**: every thing owns fixed objects of the shadow OAM (0xC000, 4 bytes each: y+16, x+8, tile, attribute) and your own loops write them directly; the hardware clips off-screen objects by byte wrap and slot order is the priority. It is the simplest and cheapest scheme (no builder pass at all: NOVA SWEEP went from 39 to 60 fps with it); it drops the runtime's crowd rule (the flicker that shares out more than 10 objects on a line), so keep objects per line under 10 yourself. When VLY-1 can ask for **more than 40 objects** (STAR RAPTOR needs up to 54) a fixed slot per thing cannot stand for the priority cut, and you need the **entity lists (+8 fps)**: things live in arrays of records with a 6-byte header `{on, tile, attr, fl, xb, yb, ...}`; one assembly pass (`ents_build`, `runtime/gbc/vgb_ents.s`) writes the OAM objects of every active record in list order. List order is the sprite priority. In the portable profile this is `std/pool` (`vly docs portable`).
3. **Byte positions.** Keep positions of things as *biased bytes* (pixel + 64, so a byte holds -64..191); compare bytes, not 16-bit ints (+2.3 over a failed "low-byte" attempt). Counters, timers and coordinates as `u8`.
4. **Collision as a box scan in assembly (+9.8).** Build the boxes once a frame, then scan list A against list B in assembly with byte boxes and pointer walking.
5. **Redraw only on change.** A HUD field that did not change costs nothing; a cell write costs about 1,000 cycles even when it changes nothing. (`std/hud`, `std/dcache`.)
   **HUD spread over frames** (presentation only, the game's words do not change): keep a *target* row of the cell values the window or map row should show (`hud_tgt[20]`) and a shadow of what it shows now (`hud_cur[20]`); game code only edits the target; once a frame `hud_flush()` writes the cells that differ, at most N (5) a frame, and stops. A screen change (START, game over: 37 cell writes) then costs a few lines over several frames instead of one frame of 150: NOVA SWEEP's worst frame fell from 150 to 84. The core is
```c
static void hud_flush(void) {
    u8 c, n = 0;
    for (c = 0; c < 20; c++) if (hud_tgt[c] != hud_cur[c]) { set_wcell(c, 0, hud_tgt[c]); hud_cur[c] = hud_tgt[c]; if (++n == 5) return; }
    hud_dirty = 0;
}
```
6. **Step-cached drawing.** For a game that moves in steps (ECHO), recompute what depends on the step once per step and animate between steps with a table: a `lerp` table replaces `(a * (7 - s) + b * s) / 7` (compiler: `@lerp` or `tween`); ECHO's draw went from about 130,000 cycles a frame to a cache rebuilt every 7 frames.
7. **Window layer for static screens.** A title, a card or a menu is the window layer over everything (no background rewrite, no 40-cell queue); a long strip of objects (ECHO's tape, 19 objects on one line) is the window too, which costs no objects.
8. **No software division in per-frame code.** `x / 10` for a HUD: subtract-a-table; a 32-bit division per sound effect was a 25,000-cycle spike (build the sweep table at start); `% 6` by a byte constant: shift and subtract in assembly (`vmdiv.s`, 600 cycles against 1,500-3,000).
9. **Tables, not arithmetic**: tile and palette by type in a table; `hz -> period` table (`tone_x` takes the period ready).
10. **Hoist set-up out of the frame** into the state entry (new level, new screen), not per frame.
11. **Hand-write only what the profile points at.** ECHO's mean frame went from 387 to 44 lines of 154 by one function (the sprite drawing) and a cache.

What did **not** work: positions as low bytes through SDCC (worse than 16-bit), static OAM slots when VLY-1 can ask for more than 40 objects (the priority cut needs the compacting pass; with 40 or fewer they are the best scheme), spreading *logic* over frames (it changes the game; only presentation work may move: the HUD below).

### The art, and `--sprite-singles`

`build.sh` converts the game's tile art with `python3 tools/gbc/art2gb.py <art.tiles> --vly <vly> --out <gen> [--sprite-singles a,b,c]` (then `mkrom.py layout` assigns ROM banks to the data and `mkrom.py stitch` writes the final ROM). It makes Game Boy planar tiles from the `.tiles` file (a 2x2 sprite becomes two 8x16 column pairs), adds the font, and writes `art.h`: `ART_<name>` (the tile number to use in a map cell or for a 16x16 object), `FONT_BASE`, and for every name in `--sprite-singles` an extra `SPR_<name>`. **Why:** the runtime draws every object as 8x16, so an 8x8 sprite (a bullet, an item, a flame) shows the tile after it under it. `--sprite-singles shot,ebolt` puts a copy of each named tile followed by a blank partner and defines `SPR_shot`, `SPR_ebolt`: **use `SPR_<name>` as the object's tile, `ART_<name>` in map cells.** Name every 1x1 tile you draw as an object; leave out tiles used only in the background and the 2x2 / 4x4 art (already pairs). `vly port init` starts with all 1x1 tiles in the list; trim it (each costs two tile slots). 16x16 art starts on an even tile by itself.

### Profiling a hand ROM (marks)

`vly port perf --profile` on the compiled ROM wraps functions. A hand ROM has no wrappers, so it is profiled with **marks**: build with `GAME_PROF=1 gbc/build.sh <dir>` (`-DPROF`; `vly port init` and NOVA SWEEP have the macro): `MK(n)` stores into a `u8 mkN` global the lines since VBlank at that point (`rLY >= 144 ? rLY - 144 : rLY + 10`); put `MK(0)`, `MK(1)`, ... in increasing order through `game_frame`. Then
```
GAME_PROF=1 gbc/build.sh build/prof            # a profile build next to the normal one (a mark costs about 100 cycles)
vly port perf --rom build/prof/<name>.gbc --map build/prof/<name>.map --profile
   VBlank -> mk0   mean 4.1 lines     (the runtime before game_frame: flush, pad)
   mk0 -> mk1      mean 2.1           (input, fire)
   mk1 -> mk2      mean 9.2           (move shots, bolts) ...
```
It reads every `mk<N>` the map has (or `--marks a,b,c` for other names) and reports the lines between consecutive marks, mean and worst per game frame. A declared mark the code never writes is left out. The in-ROM line counter is right where program-counter sampling is not (see "A profiler can lie").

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
| `rand(n)` / `rand16()` / `srand(seed)` | a cheap xorshift16: **not** VLY-1's generator |
| `vgb_srand(hi, lo)`, `vgb_rnd()`, `vgb_rand(n)`, `vgb_mod8(a, m)` | **VLY-1's exact generator** (xorshift32, `rnd()` = the high 16 bits, `rand(n) = umod(rnd(), n)`, n 1..255) and the byte modulo `umod(a, m)`, in assembly (~400 and ~600 cycles; SDCC's 32-bit shifts cost 1,500). A port of any game that uses `rand()`/`rnd()` and must play like the VLY-1 game uses these (bit-exact against the VLY-1 machine over thousands of draws: `test/gbc-runtime.test.js`); `vgb_prng[4]` is the state if your assembly wants it |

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
* **Power-on state and `game_init`.** The runtime's `main()` now does `screen_off(); clear_maps();` before `game_init()`, so a hand port starts with the screen off and both maps blank (the Game Boy boot ROM leaves its logo in VRAM: before this, a hand port saw logo tiles scroll into view at game over). VLY-1 starts with every sprite at (0, 0): `hide_all_sprites()` / clear the shadow OAM before enabling objects. VLY-1 cell value 0 is whatever tile 0 is (the font's space after `load_font(0)`); the ROM shows a blank tile. **VRAM and palette writes with the screen on are dropped silently** (`load_tiles`, `set_cell` of a bulk screen, palettes): the `game_init` checklist above is the order that works, and `screen_on()` goes last.
* **Division and multiply.** No hardware divide or multiply: see the cost table. `x / 0` follows VLY-1's rules in the compiled ROM (1 for a negative x, else 0xFFFF).
* **Save and font addresses.** VLY-1's save window (0x6000) and font (0x6400) are ROM on a Game Boy; the runtime moves them to 0xE000/0xE400 and the decoder translates; use `save_get` / `save_set`, never raw addresses.
* **`tone` volume.** VLY-1 changes a channel's volume every frame; a Game Boy pulse note restarts when its volume changes (a click) and has no per-frame volume: use `tone_env` with a decay. The triangle becomes the wave channel with 4 volume levels (off, 25%, 50%, 100%). Noise pitch moves in octave steps.
* **Window position.** The hardware WX is x + 7 (the runtime converts). The window layer has no readable copy: do not `get_wcell`.
* **A profiler can lie.** Program-counter sampling aliases onto the first function of each frame; a hook per call inflates short functions; in-ROM timers on DIV wrap at 65,536 cycles. Trust the worst frames and `vly port perf --profile` for the order, a micro-benchmark ROM (`runtime/gbc/bench`) for the price of one call.
* **PyBoy hooks on game code fire late.** The emulator runs the Game Boy boot ROM first (about 70 video frames with the logo scrolling): a `hook_register` on `main`, `game_frame` or any game symbol registered right after the emulator starts fires only after that, so a script that ticks 30-40 frames sees no hit at all (reproduced on NOVA SWEEP: `main` is first reached at tick 69). Tick at least 100 frames (the tools use 260) or register the hook and wait. A hook is per (ROM bank, address): code in the switchable window 0x4000-0x7FFF needs its bank number, code below 0x4000 is bank 0. `tools/gbc/vlyport.py` shows the working pattern (a hook on `main` that sets the `vgb_hold` flag).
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
