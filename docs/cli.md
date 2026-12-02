# The `vly` command line tool

Every command accepts `--json` and then prints one JSON object with `"ok": true|false` plus command-specific fields
(errors are `{"ok": false, "error": {"message", "errors": [{file, line, col, message}]}}`). Exit codes: `0` success,
`1` error (bad input, compile error), `2` a test failed, `3` a run finished with faults.

## Commands

| Command | What it does |
|---|---|
| `vly new <dir> [--template blank\|flow\|hello\|game\|pong\|battle\|platformer\|puzzle\|shooter]` | create a project: `blank` (the default) is a title screen and nothing else, `flow` is the menu, save, how-to page and level grid every game needs, the others are games to learn techniques from |
| `vly build [entry] [-o out.vlc] [--asm] [--symbols]` | compile `.vly` / assemble `.asm`; writes the cartridge and `<out>.map.json` (RAM map, function sizes); `--asm` also writes the generated assembly |
| `vly check` also reports `text_clip` (lines of text that the screen edge cuts: a scrolled status row, a label past column 20) and `text_margin` (text with no margin; information only). `vly test` fails a picture test (one with a `frameHash`) whose final screen has cut text, unless the test says `"allowClippedText": true` |
| `vly tune [id]` | a library of more than 130 public-domain classical, ragtime and march melodies already converted to VLY-1 music: list by `--mood`, `--scene`, `--energy`, `--composer`, `--search`; `vly tune <id>` prints what it is, where it fits and the source (`--bars`, `--transpose`, `--bpm`, `--fps`, `--no-arp`, `--name`, `--out`); `--midi file.mid` converts a MIDI file of your own. Read `vly docs ref-classics` |
| `vly contrast <#rrggbb> <#rrggbb> [...]` | contrast ratio of colours, normally and under red-blind, green-blind, blue-blind and grey vision; 3:1 is the minimum for a selected state |
| `vly highlight <cart> --input SPEC [--frames N] [--dirs ...]` | can a player see the selection? runs to a screen, moves the cursor in each direction and reports how many pixels change and the share at 3:1 contrast under every vision; fails when it is weak (`vly docs ref-readability`) |
| `vly levels <map.txt ...>` | profile ASCII level maps: dead screens, long flat empty runs, ground variety, repeated enemies, a new hazard introduced with company, jumps with no consequence, the intensity curve; it also checks statically that the level can be passed (a pit wider than `--max-gap`, a wall taller than `--max-step`); `--enemies abc` / `--ignore xyz` say which letters are enemies or scenery, `;` lines are comments; it lists what to look at (`vly docs ref-levels`) |
| `vly run <cart or source> [options]` | run headlessly and report; see below |
| `vly test [paths] [--update]` | run test specs (`vly.json` `"tests"`, `*.test.json`) |
| `vly info <cart>` | header, size, SHA-256 |
| `vly disasm <cart> [--start A --end B]` | disassemble |
| `vly run ... --until state==6` | stop the run when a variable condition holds (`==`, `!=`, `>=`, `<=`, `>`, `<`); `--frames` is the limit; the output says if and when it held |
| `vly run ... --set level=7,lives=3` | start from a chosen state: variables are set after `init()`, before frame 1 (to test or record stage 7 without playing stages 1 to 6); also `--audio` for an audible-seconds and peak line |
| `vly import <picture.png> [--name hero] [--cell 16x16] [--tile] [-o hero.tiles]` | turn any PNG into `.tiles` text, reducing the colours to what the hardware allows (3 for sprites, 4 for tiles) and printing the palette to set |
| `vly check [cart|source] [--frames N]` | quality gates: plays the game with no input, with START, and with a careless random player (default 7,200 frames, two minutes), and reports faults, cycle budget, a frozen game, whether START does anything, sound on the title and in play, sprite use, text covered by sprites, variety, saves. Every WARN is a bug to fix or a decision to explain; a FAIL means not finished (exit code 1) |
| `vly build [entry] --target gbc [-o dir] [--profile] [--check-cache]` | compiles the VLY source to C and builds a Game Boy Color ROM with SDCC and `runtime/gbc` (needs SDCC 4.2 and Python 3), into `-o dir` (default `<project>/build/gbc`, the folder `vly port` looks in): `<dir>/<name>.gbc`, `<name>.map` (VLY globals by their VLY names) and `gbc.test.json` (the game's `vly.json` tests, in clock mode, for `vly test --target gbc`). Refuses what it cannot express with file:line. `"targets": ["vly1", "gbc"]` in `vly.json` makes a project GBC-aware (default `["vly1"]`: nothing about the Game Boy appears): `vly check` and `vly test` run the portable-profile checks (limits fail, the frame rate only warns, with a port-difficulty rating) and `vly test` also runs the game's tests on the ROM when SDCC and PyBoy are installed (`vly docs porting-gbc`). A program can set `"gbc": { "winRows": N, "title": "...", "allowTightRam": true, "sprites": N, "hints": {...} }` in `vly.json` (run the command from the project folder: the settings are read from the `vly.json` of the working directory); `// @cache(...)`, `// @memo(...)` and `// @lerp(...)` comments above a `func` tell the compiler what it cannot know (skip a drawing routine whose inputs did not change, remember a pure function, a lookup table for an interpolation), and `--check-cache` builds the ROM so that every skip is checked against the real run (`vm_cache_bad` in the map; `gbc.test.json` then expects it to be 0; every test also expects `vm_oam_drop` 0); `--profile` builds with per-function line marks (self time of the big functions: `profnames.json` next to the ROM, `vm_fprof[]` in the map), and a `hot.json` next to the ROM (calls per frame by function) steers which functions go to the code banks. See `vly docs ref-gameboy`, "The compiler" |
| `vly port init\|trace\|diff\|perf\|status` | `init` makes a hand-port skeleton in `<project>/gbc`; `--hand` / `--rom r --map m` run the others on a hand-made ROM; moving a finished game to a Game Boy Color ROM (`vly docs porting-gbc`): run VLY-1 and the ROM on the same recorded input from a clean start and compare named state words every frame (`trace`: the first divergence, both values, a picture of both, the lines that write the variable), pictures side by side with the pixel difference (`diff`), frames a second and lines of work per frame with the worst frames and states (`perf`, per function with `--profile`), and everything a port must satisfy in one PASS/FAIL list (`status`: the game's tests on the ROM, trace, pictures, size, speed as a recommendation). Needs SDCC 4.2 and PyBoy. `--json` on each |
| `vly check ... --profile portable` | the VLY portable profile (`vly docs portable`): the Game Boy Color limits as hard failures on the VLY-1 run, no SDCC or emulator needed: at most 40 objects and 10 a line, 40 map cells and 24 palette entries a frame, no tile-RAM writes, variables and work RAM, raw memory writes through computed addresses (with file:line), the frame-work estimate |
| `vly check ... --target gbc` | adds the limits a port to a Game Boy Color cartridge has to meet (and per-frame measurements: frame cost by `state`, a calibrated frame-work estimate, and what the compiler itself knows when the source is given (`gbc_compiler`: refusals; `gbc_compiler_slow`: slow paths; `gbc_compiler_ram`: work RAM), map cells and palette entries changed a frame, sprites that move a frame, sprite shape, volume ramps; see `vly docs ref-gameboy`): objects (a 16x16 sprite is 2, a 32x32 sprite is 8; the Game Boy has 40 and draws 10 a scanline), tiles on screen, work RAM, how much of the cycle budget the worst frame uses, which sound channels are used, ROM size. Opt in; see `vly docs hardware`, "Porting to the Game Boy Color" |
| `vly check ... --input-file tests/win.input [--save after.sav]` | also play a recorded path (for example a bot's winning run) and check its faults, budget, sprites and covered text, so late-game screens that careless play never reaches are covered. Paths up to 15 minutes are played. To reach a late screen that needs earlier progress (an adult pet, stage 3), start from a save with `--save` (make one with a bot or `vly run ... --save-out`). A budget failure names the frame and which run it came from; replay it with `vly run ... --worst 5`. Also warns about a **re-skin** (a project whose code, levels or art are mostly a shipped template's or sample game's), warns when `DESIGN.md` is missing, and warns about shrill tones (above 1.4 kHz for a long time) and about saving more than about 3 times a minute |
| `vly run ... --worst N` | also list the N worst frames by cycles, and with the source which functions spent them (a frame over 80,000 cycles gets a warning and this listing automatically) |
| `vly test --target gbc [--rom R --map M]` | run the same tests on a Game Boy Color ROM in the PyBoy emulator (recorded inputs, `expect.words`/`expect.bytes` read through a symbol map); needs Python 3 and `pip install pyboy`; see "Game Boy Color tests" below |
| `vly test --accept` | after a change you made on purpose and looked at, take the new picture/state hash of tests whose hash changed (a test that fails for any other reason is never accepted); `--update` only fills `"auto"` |
| `vly tiles <file> [-o out.bin] [--sheet preview.png] [--colors c0,c1,c2,c3]` | convert `.tiles` text or `.png` art to tile data, or preview it: the sheet shows every tile and multi-tile sprite assembled with its name (color 0 as a checkerboard); `--colors 9bd,fff,8a5,321` previews with real palette colors; `--raw` gives the plain grid |
| `vly isa` | instruction table |
| `vly docs [topic] [--all]` | print documentation |
| `vly release [--title T] [--site URL] [--no-publish] [--no-sources] [--html out.html]` | the whole release, stopping at the first failure: build, tests, quality check, load every previous release's save from `tests/legacy-saves/` and keep playing (a `vly.json` test with `"save": "that/file.sav"` counts as covering it), check each recorded route listed in `"releaseReplays"` in `vly.json` (a path, or `{ "input": "tests/win.input", "save": "tests/start.sav", "name": "whole game", "fast": true }`; `"fast": true` marks a bot-speed replay and drops the save-rate warning, `"ignore": ["id"]` drops any other check; `vly check --ignore save_rate` does the same by hand) for faults, cycles, sprites and text overlap, print `tests/report.mjs` (the game's own report: campaign analysis, par, difficulty), record the opening 30 seconds (`release/opening.gif` and `.wav`), publish and **verify** the play link, and write an offline copy with a stable save key |
| `vly publish <cart or source> [--title T] [--no-sources] [--new] [--dry-run]` | upload the cartridge to the VLY-1 site and print a play link and the "Get a VLY-1" link, `console:` (no account; games are free); run again to revise the same game (the edit token is kept in `.vly-publish.json`, do not commit it). It uploads the game, so the person must have agreed first. After publishing it **verifies the link**: the play page opens, the cartridge players get has the revision and hash you uploaded, and START does something on it (`--no-verify` skips). |
| `vly export <cart or source> [--html out.html] [--title T] [--id stable-id] [--legacy-id old1,old2]` | package a cartridge as one self-contained HTML game (see `vly docs distribution`). Saves live under a key in the browser: by default the cartridge hash (so every release starts empty), so set `"id"` in `vly.json` (or `--id`) to keep saves across releases, and list older keys in `"legacyIds"` (or `--legacy-id`) to carry a previous release's saves forward |
| `vly chunks <cart> [--deployer 0xADDR] [--out-dir d]` | plan on-chain storage: chunk creation code, salts, ROM hash, gas estimate; with `--deployer` also predicted chunk addresses, per-chunk `ChunkDeployer.deploy` calldata and a `VlyFactory.create` config (see CONTRACTS.md section 7) |
| `vly mcp` | MCP server on stdio |
| `vly play <cart or source>` | play it: the native player if built, otherwise a one-file HTML game opened in your browser |
| `vly watch [entry]` | rebuild on every file change and print one result line (errors, size, cycles, faults) |
| `vly serve [dir] [--port N]` | serve the website/playground |

## `vly run`

```
vly run game.vly --frames 120 --input "RIGHT@0-59, A@60" --screenshot shot.png --mem score,buf[2]:4 --ascii
```

| Option | Meaning |
|---|---|
| `--frames N` | frames to run (default 60; 60 frames = one second) |
| `--input SCRIPT` | scripted buttons, below |
| `--input-file PATH` | read the script from a file (newlines separate segments, `#` starts a comment): for long inputs recorded by a bot |
| `--screenshot file.png` | write the final screen (`--scale N`, default 4) |
| `--shots 0,30,60 --out-dir d` | write several frames (0 = after init) as `frame_NNNN.png` |
| `--mem a,b:len` | read memory at the end: addresses (`0xB400:16`) or variable names (`score`, `grid[3]`) |
| `--ascii` | print a low-resolution ASCII picture of the final screen |
| `--notes [N]` | with the audio rendered, list the notes each sound channel played (start time, length, pitch name and Hz; the first N per channel, default 24) and each channel's range: check a melody, a rising chain or a shrill tone without listening. Implies audio |
| `--cvd protan,deutan,tritan,gray\|all` | with `--screenshot s.png`, also write `s.protan.png` and the other simulations: the same picture as a red-blind, green-blind, blue-blind or grey-screen player sees it |
| `--oam` | list every sprite on the final screen: slot, x, y, tile, palette, size, flips (a LOWER slot draws on top of a higher one: use it to see what is hiding what) |
| `--filmstrip N --filmstrip-out strip.png` | ONE image with N evenly spaced frames, each labelled with its frame number: the fastest way to see how a game evolves |
| `--watch score,x,grid[3]` | a timeline of every change to those variables, with the frame it happened in (frame -1 is after `init`) |
| `--trace FRAME[:LIMIT]` or `--trace init:LIMIT` | the first instructions executed in that frame, with function names, instruction text and registers |
| `--gif out.gif [--gif-every 2] [--gif-scale 2]` | an animated GIF of the run (30 fps by default); verified pixel-identical to the emulator |
| `--wav out.wav` | the audio of the run (44.1 kHz mono) from the reference synthesizer |
| `--save file` / `--save-out file` | start from a save file / write the last committed save |

The output includes init and per-frame cycle use, faults, the frame hash and state hash (identical runs give
identical hashes; use them to detect regressions) and any memory you asked for. Faults are: `DIV0`, `RO_WRITE`
(wrote to ROM or the font), `ILLEGAL` (bad opcode), `OVERRUN` (a routine ran out of cycles).

**Input scripts** list button presses over time: `BUTTONS@FRAMES` separated by commas. Buttons are `UP DOWN LEFT RIGHT A B
START SELECT` joined with `+`. Frames are a number, a range `10-20` (inclusive) or open-ended `30-`. Examples:
`RIGHT@0-59`, `A+RIGHT@60-79, START@100`, `B@0-`. Add `/P` to press for one frame out of every `P`: `A@30-3000/3` mashes A (frames 30, 33, 36, ...), which is how to drive menus and dialogue. Frames are numbered from 0.

## When something faults: what the game was doing

`vly run`, `vly check` and `vly test` do not stop at "DIV0 at frame 6". They replay the run to the first fault (the machine is deterministic, so the replay is exact) and print the function it happened in, the calls that led there and the game's variables (the ones in `"watch"` first):

```
DIV0: the game divided by zero on frame 6, in compute() (inside a built-in routine, 0x00AC: DIV r0, r1)
        called from tick
        variables: state=7 d=0 enemies=[5,100,0,0]
```

`vly run` also saves the picture of that frame (`build/fault.png`); `vly check` saves the picture and the exact input of the careless run (`build/check-fault.png`, `build/check-fault.input`) so you can replay it with `vly run <game> --input-file build/check-fault.input --frames <frame + 1>`. `--json` has the same data as `snapshot`. Build from source (`vly check src/main.vly`) to get names: a bare `.vlc` only gives the address and the instruction.

## Projects: `vly.json`

```json
{
  "name": "mygame",
  "entry": "src/main.vly",
  "out": "build/mygame.vlc",
  "tests": [
    { "name": "walks right", "frames": 40, "input": "RIGHT@0-39",
      "expect": { "words": { "x": 40, "scores[2]": 7 }, "frameHash": "auto", "maxCycles": 20000 } }
  ]
}
```

A test runs the program for `frames` with `input`, then checks `expect`:

- `words` / `bytes`: memory by variable name (`"score"`, `"grid[3]"`) or address (`"0xB400"`). `words` reads 16 bits at the name's address; for a `byte` array use `bytes` (one byte per name, or a list). `vly tiles art.tiles --sheet p.png --colors 9bd,fff,8a5,321` previews with real colours.
- `frameHash`, `stateHash`: the exact screen / machine state. Write `"auto"` and run `vly test --update` to record.
- `maxCycles`: the busiest frame must stay under this.
- `saves`: how many times the cartridge requested a save (`save_commit()`); `saveWords`: words of the last requested save by byte offset, e.g. `{ "0": 7 }`.
- Faults (div by zero, bad opcode, ROM writes, overruns, init over budget) fail a test unless `"allowFaults": true`. The failure says where it happened, as in the next section.
- `"watch": ["state", "level"]` (top level of `vly.json`): the variables to show first when something faults.
- `"save": "file.sav"` starts the test from a save file.
- `"set": { "level": 7, "lives": 3 }` starts the test from a chosen state: those variables are set after `init()`, before the first frame (the same as `vly run --set`). Use it to reach a scene without walking the menus, so one menu change does not break every test.
- `"inputFile": "tests/clear.input"` reads the input script from a file (in addition to `input`): newlines separate segments and `#` starts a comment. Use it for long inputs recorded by a bot (see `vly docs workflow`).

## Game Boy Color tests: `vly test --target gbc`

A game that has been ported (by hand, for now: see `vly docs ref-gameboy`) to a Game Boy Color ROM can run **its own tests** on that ROM: the same recorded inputs, the same variable expectations, checked in an emulator. Needs Python 3 and PyBoy (`python3 -m pip install pyboy`; tested with 2.9.0). Without them the command stops and says how to install it; `--python /path/to/python` or `VLY_PYTHON` picks another interpreter. Nothing else is installed or downloaded.

The ROM and its symbol map come from a `gbc` section of the spec (paths relative to the spec file) or from `--rom` and `--map`:

```json
{
  "name": "mygame",
  "gbc": { "rom": "gbc/game.gbc", "map": "gbc/build/game.map", "hold": 4, "boot": 260,
           "ready": { "state": 5, "trans": 0 }, "widths": { "score": 2 } },
  "tests": [
    { "name": "level 1 is solved", "frames": 182, "inputFile": "tests/l0.input",
      "set": { "level": 0, "state": 5, "next_state": 6, "trans": 1 },
      "expect": { "words": { "won": 1, "n_win": 6 }, "maxCycles": 80000 },
      "gbc": { "set": { "level": 0, "next_state": 5, "trans": 1 }, "ready": { "state": 5, "lidx": 0, "trans": 0 } } }
  ]
}
```

Run `vly test --target gbc` (or `vly test --target gbc path/to/spec`). What is different from a VLY-1 run:

- **The machine** is the ROM, started from the state after the Game Boy's own boot (`boot` frames of the ROM running first, default 260: title screen up). Every test starts from that same snapshot.
- **The symbol map** is a linker map (SDCC `.map`: lines like `0000C0A0  _score  module`), a `.sym` file (`00:c0a0 score`) or JSON `{ "score": 49312 }`. Variables are found by name; `name[3]` is element 3 and a plain address (`0xC010`) also works. Only globals are in a map (a `static` the compiler drops has no entry: the error says so).
- **Widths.** VLY-1 variables are all 16 bits; a C variable can be 8 or 16. `expect.bytes` reads one byte per name (a list reads consecutive bytes), `expect.words` reads the variable's own width: the distance to the next symbol, at most 2. Say it yourself with `"widths": { "score": 2 }` in the `gbc` section, or per key with `name:1` / `name:2` (`"words": { "lives:1": 3 }`). For arrays the element size is the same width (`bytes` use 1, `words` 2 unless `widths` says otherwise).
- **Expected values** are numbers, or strings with a comparison: `"<=154"`, `">=1"`, `"!=0"`, `"<10"`. (Use it to bound a frame-time counter the ROM keeps in a variable.)
- **`set`** writes variables after the boot snapshot, before anything runs, with the Game Boy's own variable names and numbering (a port's state numbers need not match the VLY-1 game's).
- **`ready`** (spec level, or per test in its `gbc` object) waits, after `set`, until all the conditions hold (`{ "state": 5, "trans": 0, "timeout": 600 }`, values may carry a comparison), and *then* the test's frame 0 begins. Use it for a screen change the ROM takes frames to make (a fade, a level load). It fails with a clear message when it never holds.
- **Per-test overrides.** A test may have a `gbc` object: its keys (`set`, `expect`, `frames`, `input`, `inputFile`, `ready`, `hold`, `clock`, `screenshot`) replace the test's own for the ROM run; `"gbc": false` leaves the test out. A spec with `"target": "gbc"` only runs with `--target gbc` (a plain `vly test` skips it, so it does not try to build a cartridge for it).
- **What is checked.** `expect.words` and `expect.bytes` only. `frameHash`, `stateHash`, `maxCycles` and `saves` describe the VLY-1 machine: a test that has nothing else is reported `SKIP` (never as a pass); `--update` and `--accept` do nothing here. Add `expect.words`/`bytes` (or a `gbc.expect`) to put the test on the ROM.
- **Pictures.** `--screenshot-dir dir` (or `"screenshot": "file.png"` in a test's `gbc` object) saves the final screen of each ROM test as a PNG for you to look at; it is not compared.

**Input timing.** The script is the same text as `vly run --input` (`RIGHT@70`, `A@30-3000/3`, `inputFile`), counted in frames from the moment the test starts (after `ready`). VLY-1 reads the buttons once per frame and never misses a one-frame tap; a Game Boy port that runs a frame late does (ECHO's port only caught presses of 4 frames, 12 frames apart). So the mapping is explicit: **every press is held for at least `hold` frames (default 4)**: a press that lasts k frames in the script lasts max(k, hold) frames on the ROM, cut short so the button is always released for the frame before its own next press (a mashed `A@0-99/3` becomes pressed, pressed, released, ...). `"hold": 1` plays the script exactly as written; a long hold is never changed. **Real-time games: `"clock": true`.** A game that can run a frame late (it did too much work between two VBlanks) shifts a recorded input against its own logic, and then a bot's winning run no longer wins; and reading memory "after N video frames" lands in the middle of a game frame. With `"clock": true` (in the `gbc` section or in a test) the script is counted in *game* frames, using the two counters the VLY-1 Game Boy runtime keeps (`vgb_started`, added to right after the pad is read, and `vgb_frames`, added to when a game frame has finished, then the empty function `vgb_frame_end` is called; all three must be in the symbol map). The harness zeroes the counters at the start of the test (the next frame to start is frame 0, and `frames()` reads 0 in it, as in a VLY-1 run), applies the buttons of frame k before frame k starts, however many video frames the frames before it took, and reads `expect` variables exactly between two game frames (a hook on `vgb_frame_end`). `hold` then defaults to 1 (the script exactly as written). Use it for any game whose recorded input is frame-exact; a game that is not built on the runtime cannot use it. If the ROM never completes the frames the test fails with a message saying so.

The frames are the Game Boy's frames (59.7 Hz, one pad read per VBlank); the test runs `frames` of them (plus `"extraFrames"` from the `gbc` section, if given), then reads memory.

The emulator helper is `tools/gbc/vlygb.py` in this repository: a small Python module you can also import (`Emu`: boot a ROM, press, read and write RAM, screenshot, list the objects in OAM and count them per scanline).

## Files

| File | Meaning |
|---|---|
| `*.vlc` | a cartridge: the raw ROM image (what goes on chain), at most 1 MB |
| `*.map.json` | written by `vly build`: `ram` (variable -> address), `functions` (address, size) |
| `*.tiles` | tile art as text (see `vly docs language`) |
| `vly.json` | project file |
