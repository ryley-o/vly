# The VLY portable profile: one game for VLY-1 and the Game Boy Color

This page is for developers and for agents that write VLY. **It is opt-in** (`"targets": ["vly1", "gbc"]` in `vly.json` turns the checks on for a project; `vly docs porting-gbc` is the guide for moving a finished game to the Game Boy, with the `vly port` tools). If you only care about the VLY-1, ignore it: nothing here changes how a VLY-1 game is written, built or tested.

A game written in the *portable profile* runs on the VLY-1 as written and builds, with `vly build --target gbc`, into a Game Boy Color ROM that runs at **a good fraction of hand-port speed without the compiler guessing anything**. The idea is one API with two implementations: the std modules below (`std/pool`, `std/hud`, `std/tween`, `std/dcache`) have plain VLY bodies, which is what runs on the VLY-1 and defines the behaviour; the Game Boy compiler recognises the *calls* and replaces them with native loops (C and assembly in `runtime/gbc` and `src/gbc/rt`) that do exactly the same thing faster. The compiler never infers structure from your loops; if you write your own loop it is compiled as it is.

The profile has three parts: the limits of both machines (so you know what to stay under), `vly check --profile portable` (the VLY-1 run, no toolchain, tells you at once what breaks them), and the primitives.

## 1. The limits of both machines in one table

| | VLY-1 | Game Boy Color | The profile says |
|---|---|---|---|
| Sprites | 64 slots; 8x8, 8x16, 16x16, 32x32; no per-line limit | 40 **objects**, all 8x16 in a game with 16x16 sprites; **10 per scanline** | at most 40 objects at once (16x16 = 2, 32x32 = 8, an 8x8 counts as 1 object but 16 lines tall); at most 10 on a line |
| Work RAM | about 19 KB | **8 KB** (8,160 bytes) for variables, the runtime (6 KB: map shadows, cell queue, sprite and sound state) and the stack | your variables under about 1,500 bytes of the 7,600 the check allows in total |
| Cycles a frame | 120,000 VM cycles | about 70,224 clock cycles, different instruction set: a VLY-1 frame costs **2.5 to 4 times** its VLY-1 share when written for the port (13 times for a plain translation) | a frame under about 30% of the VLY-1 budget; spread long work over several frames |
| Map writes | any number | about **40 cells per VBlank** with the screen on (the runtime queues the rest, so a big redraw shows over several frames) | at most 40 cells changed in a frame; redraw only what changed |
| Palette writes | any | about 16-24 colour entries per VBlank | at most 24 entries changed in a frame; flashes of one palette are fine |
| Tile RAM | writable at run time | writable only with the screen off or in VBlank, 4-8 tiles a frame | **no tile-RAM writes after `init()`**: load every tile with `load_tiles` in `init()` and animate by choosing other tiles |
| Tiles | 512 | 384 per video bank, 768 in two | up to 512; an object copy with a blank partner is made of every 8x8 sprite tile |
| Palettes | 8 background + 8 sprite, 4 colours, RGB444 | 8 + 8, 4 colours, RGB555 | same; colours convert exactly |
| Sound | 2 pulse, 1 triangle, 1 noise | 2 pulse, 1 wave (4 volume levels), 1 noise | a note that falls in volume restarts on a pulse channel (clicks); the triangle has 3 audible levels |
| ROM | 1 MB | 32 KB, banked (MBC5 up to 8 MB); the compiler banks code itself | any size the compiler can bank |
| Save | 1 KB | battery RAM | 1 KB through `save_get` / `save_set` |
| Window / scroll | scrolling 32x32 background, window | same | same; WX is x + 7 on the Game Boy (the runtime converts) |

The numbers come from `docs/hardware.md` ("Porting to the Game Boy Color") and `docs/ref-gameboy.md` (the measured ports). `vly check --profile portable` uses exactly these.

## 2. The rules

1. **Use the call that exists.** `sprite`, `set_cell`, `fill_cells`, `text`, `put_text`, `bg_pal`, `obj_pal`, `tone`, `load_tiles`, `scroll`, `window_pos`, `save_get` / `save_set`. No `poke` / `poke8` to a computed address (the ROM goes through a slow generic decoder and some regions do not exist there). A constant region base plus an offset (`BG_MAP + n`) is lowered and fine.
2. **No tile-RAM writes at run time.** Everything is loaded in `init()`.
3. **No computed-address memory access** for game data: use arrays. `peek8(s)` for reading a string or a ROM table is fine.
4. **Byte-sized values where they fit.** `byte x[n]` takes a byte on both machines; a `var` array takes two. The Game Boy has 8 KB.
5. **Redraw only on change.** A HUD, a score, a label: `std/hud`. A drawing that depends on a few values: `std/dcache`. Tiles of the background are drawn once; the background scrolls with `scroll()`.
6. **Spread work over a step or a frame budget.** A level build, a map redraw or a long search is split over frames (the profile allows 40 cells and 24 palette entries a frame).
7. **Keep things in pools.** Bullets, enemies, particles and items are `std/pool` pools: fixed size, one loop to move, draw and test them. A pool of eight things costs about as much as one thing written by hand.
8. **Few sprites.** Forty objects at most, ten per line. A big thing (a boss, a title logo) made of background tiles costs no objects.
9. **No `asm`, no `halt()`, no partial `load_tiles`** (the compiler refuses them with file:line).
10. **A counter that runs every frame is not the same on both machines.** `frames()` counts the boot frames on the ROM (about 80 more than on the VLY-1): seed `srand` with a constant or with something the player does, not with `frames()`, if the two should play alike.

### Checklist

- [ ] `vly check --profile portable` has no FAIL (objects 40, 10 a line, cells 40, palette 24, no tile writes, RAM, forbidden constructs).
- [ ] `vly build --target gbc` builds, and `vly test --target gbc build/.../gbc.test.json` passes: your own tests, on the ROM, in clock mode.
- [ ] Every test also expects `vm_oam_drop: 0` (the build writes this for you).
- [ ] Nothing in `frame()` allocates work proportional to a whole screen, except behind a change test.
- [ ] You measured the ROM: lines per frame (154 = one video frame) and frames a second; see the table below for what to expect.

## 3. `vly check --profile portable`

```
vly check --profile portable [src/main.vly] [--frames N] [--input-file path.input] [--json]
```

It plays the game on the VLY-1 (careless player, plus a recorded run if you give one; no SDCC, no emulator needed) and turns the Game Boy measurements into hard limits: `portable_sprites` (40 objects), `portable_scanline` and `portable_scanline_16` (10 a line, 8x8 counted 16 lines tall), `portable_cells` (40 cells a frame), `portable_palette` (24 entries a frame), `portable_tile_writes` (none), `portable_variables` and `portable_ram` (RAM), `portable_forbidden` (a raw write through a computed address, **with file:line**; compiler refusals), and `portable_estimate` (the frame-work estimate: a FAIL when even a hand-tuned port would miss 60 frames a second in 1 frame in 20, an INFO with the expected lines a frame otherwise). The other `gbc_*` checks of `vly check --target gbc` (audio, window, tile budget, ROM) are reported as `portable_*` too. `--target gbc` stays the real ROM check.

## 4. The primitives

All are plain VLY first. Import the module, call the functions; a Game Boy build lowers the calls.

### `std/pool`: things in a pool

```
import "std/pool";
byte bullets[8 * POOL_STRIDE];          // 8 things, 12 bytes each
```

A thing is 12 bytes: `ON` (0 = free), `KIND`, position `XB` / `YB` (pixels + 64, so a byte holds -64..191) with fractions `XF` / `YF` (sixteenths of a pixel), velocity `VX` / `VY` (signed bytes, sixteenths of a pixel a frame: up to 8 pixels a frame), and four bytes of your own `A B C D`. You never handle the bias: ask with `pool_x` / `pool_y`.

| Call | Does |
|---|---|
| `pool_clear(p, n)` | free every thing |
| `pool_spawn(p, n, kind, x, y, vx, vy)` | put a thing in the first free place (pixels; velocity in sixteenths): its index, or -1 (full, or x, y outside -64..191) |
| `pool_spawn16(p, n, kind, x16, y16, vx, vy)` | the same with the position in sixteenths of a pixel (for code that already keeps positions that way) |
| `pool_kill(p, i)`, `pool_alive(p, n)` | free one; count the live ones |
| `pool_x(p, i)`, `pool_y(p, i)`, `pool_set(p, i, x, y)` | position in pixels |
| `pool_update(p, n)` | move every live thing by its velocity; x first, then y; a thing that leaves -64..191 on an axis dies |
| `pool_cull(p, n, x0, y0, x1, y1)` | kill what is outside the box (a bullet that left the playfield) |
| `pool_draw(p, n, tile, attr, kstep)` | one sprite per live thing, in index order: tile + kind * kstep (kstep 0 to 255 for the fast path) |
| `pool_overlap(p, n, x, y, w, h, ew, eh)` | the first live thing whose box (its position, ew wide, eh high) overlaps the box x, y, w, h: its index or -1 (touching edges do not count) |
| `pool_collide(a, na, b, nb, ax, ay, aw, ah, bx, by, bw, bh)` | the first pair (a live thing of A, a live thing of B; lowest a, then lowest b) whose boxes overlap, as `a * 256 + b`, or -1. Kill and ask again to handle every hit |

Your own fields live in the same array: `foes[i * POOL_STRIDE + POOL_A]`. A dead thing's other fields mean nothing. `n` up to 255.

### `std/hud`: draw only on change

`hud_num(slot, col, row, v)`, `hud_text(slot, col, row, s)` (and `hud_wnum` / `hud_wtext` for the window layer): a slot (0-15) remembers what it drew; the call draws only if the value (or the string's address) differs and returns 1 when it drew. `hud_reset()` after the screen was redrawn.

### `std/tween`: interpolation with a defined meaning

`tween(a, b, s, k) = a + (((b - a) * s) >> k)` for `s` from 0 to 2^k: eight steps of a slide are `tween(x0, x1, step, 3)`. On the Game Boy it is a short native loop (the multiply by `s` is shift-and-add) instead of two 16-bit multiplies and a divide.

### `std/dcache`: draw only when something changed

`if (dc_check3(slot, n, anim, lives)) { draw(); }`: each slot (0-15) remembers up to four values (`dc_check1` ... `dc_check4`) and returns 1 when any differs from last time. It replaces a hand-written `@cache` annotation (the annotations of `ref-gameboy.md` stay as the escape hatch for code that cannot be restructured). `dc_reset()` after anything that redraws behind your back.

### Not primitives, but in the profile

`std/sprites` (`spr_begin`, `spr`, `spr_end`) is lowered to objects written straight into shadow OAM when it is the only sprite API a program uses (no table at all: 366 bytes of RAM saved); `tone`, `set_cell`, `fill_cells`, `put_text` are runtime calls on the Game Boy. All of that needs no annotation.

## 5. A worked example: NOVA SWEEP

`games/nova-sweep` is a one-screen shooter written in the profile from scratch: six shots, eight saucers (three kinds, one fires back), six enemy bolts, a scrolling sky, a window HUD. About 150 lines, no annotation.

```
byte shots[NB * POOL_STRIDE]; byte foes[NE * POOL_STRIDE]; byte bolts[NF * POOL_STRIDE];

func play_update() {
  ...
  if (btn(BTN_A) && cool == 0) { pool_spawn(shots, NB, 0, px + 4, py - 6, 0, -64); cool = 6; }
  pool_update(shots, NB); pool_update(foes, NE); pool_update(bolts, NF);
  ...                                                              // what the saucers do, in your own loop over the byte array
  var r = pool_collide(shots, NB, foes, NE, 1, -1, 4, 6, 0, 0, 14, 14);   // every (shot, saucer) pair that overlaps
  while (r >= 0) { pool_kill(shots, r >> 8); /* hurt or kill foes[r & 255] */ r = pool_collide(...); }
  if (pool_overlap(foes, NE, px + 4, py + 4, 8, 8, 14, 14) >= 0) { hurt(); }       // the player against the saucers
  ...
}
func draw() {
  spr_begin(0);
  spr(px, py, T + art_ship, SPR_16X16);
  pool_draw(shots, NB, T + art_shot, 1, 0);
  pool_draw(foes, NE, T + art_saucer, SPR_16X16 | 2, 4);          // kind 0, 1, 2 are three consecutive 2x2 sprites: tile + kind * 4
  pool_draw(bolts, NF, T + art_ebolt, 3, 0);
  spr_end();
  hud_wnum(1, 2, 0, score); hud_wnum(3, 15, 0, lives);              // drawn only when they change
}
```
Its tests (`vly test`) run on the VLY-1; `vly build --target gbc` writes the same tests for the ROM (`vly test --target gbc`): both give the same score, lives and state.

## 6. What to expect on the ROM

Measured (clock mode, lines of 154 per frame; one video frame is 154 lines):

| Game | What it is | Frames a second | Lines a frame (mean / p95) | Notes |
|---|---|---|---|---|
| NOVA SWEEP (profile, no annotations) | 20 things, scrolling sky | **38.3** over its first 600 frames (frames take 1 to 2 video frames) | 155 / 218 | its tuned-port estimate was 61 lines; the hand port (`games/nova-sweep/gbc`) measured 33 lines mean, 60 fps |
| ECHO (VLY-1 source + 5 annotations) | puzzle, many sprite writes | 23.0 | 193 / 969 | hand port 50.3 |
| STAR RAPTOR (plain VLY) | shooter | 28.5 | 247 / 331 | hand port 56 |
| TUMBLE (plain VLY) | falling blocks | 43.9 | 142 / 251 | none |

What the profile buys, measured on a ROM with eight live things in a pool: `pool_update` 13 lines (the same loop in plain C was 34), `pool_overlap` 8 lines a call (20), `pool_collide` over 64 pairs about 250 clock cycles a pair (the same scan compiled from VLY in STAR RAPTOR: about 535). So the natives are **about 2 to 3 times faster than compiled VLY, not 10 times**; and each call has a fixed cost (an `overlap` call is about 3,600 clock cycles of call and setup), so with two or three live things a pool is no faster than a loop. Re-expressing STAR RAPTOR's player bullets with `pool_update` / `pool_cull` / `pool_collide` kept its 13 VLY-1 tests (every frame hash) identical but ran at 27.9 fps instead of 28.5: its bullet scan is only 2-3 live bullets against a few enemies, and the enemies are not in a pool, so their boxes had to be copied into pools every frame. The primitives pay when most of a game is things in pools, as in NOVA SWEEP; they do not make an existing array-based game fast. ECHO and STAR RAPTOR reach 0.46 and 0.51 of their hand ports; a hand port keeps positions in registers, packs records for one assembly walk, and writes the game logic itself as byte arithmetic, which a std call cannot do for code the author wrote.

## 7. Where the two machines still differ (and what the profile does about it)

`frames()` counts the boot frames on the ROM; a screen is built through a 40-cell queue so a picture taken early shows it half-built; the sprite table is 64 slots on the VLY-1 and as many as `"gbc": { "sprites": N }` says on the ROM unless the game only uses `spr()` (then none); `x / 0` and signed shifts follow VLY-1's rules in the ROM (tested); sound is translated, not identical. Spec changes that would remove some of these are listed in `ref-gameboy.md`, "Spec alignment candidates"; none is made.
