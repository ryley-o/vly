// vgb.h: the VLY-1 Game Boy Color runtime ("vgb"). A game-independent C library for SDCC (sm83, no GBDK) that gives a hand-made or
// compiler-made Game Boy Color port the shape of the VLY standard library: set_cell / fill_cells / put_text, sprite / hide_sprite with an
// allocator, bg_pal / obj_pal with fades, tone / tone_off, btn / btnp, save_get / save_set, banked ROM reads, load_tiles / load_font.
//
// The game provides two functions and links with this library; the library provides main():
//     void game_init(void);     // once, with the screen OFF and both maps blank (main() did screen_off() and clear_maps(); the Game Boy boot ROM leaves its logo in VRAM), interrupts on
//     void game_frame(void);    // once per frame, started at VBlank
//
// game_init CHECKLIST (a hand port; the compiler's glue does the same). VRAM and palette writes are DROPPED SILENTLY while the screen is on, so the order matters:
//     1. screen_off();           (a no-op when it is already off; do it anyway: it also tells the next reader why)
//     2. clear_maps();           (blank maps and shadow; main() already did, but a game that redraws a whole screen later calls it again with the screen off)
//     3. load_tiles(bank, addr, 0, count);   the art, as made by tools/gbc/art2gb.py + mkrom.py (the BLOB_* / TILE_COUNT constants of romdata.h)
//     4. font_base = FONT_BASE;  (art.h) and text_pal = 1 (or the palette your text uses); load_font(n) if the font is a separate tileset
//     5. bg_pal(...) / obj_pal(...)  (palettes), then the first screen with set_cell / fill_cells / put_text
//     6. lcd(LCD_BG | LCD_WIN | LCD_OBJ); screen_on();      the LAST thing: the screen stays off until you turn it on
// (NOVA SWEEP's hand port, games/nova-sweep/gbc/src/nova.c, is the shortest complete example.)
//
// Where it cannot be the same as VLY-1 (and the port has to know), every function below says so. README.md has the cost table.
#ifndef VGB_H
#define VGB_H
#include <stdint.h>
typedef uint8_t u8; typedef int8_t i8; typedef uint16_t u16; typedef int16_t i16; typedef uint32_t u32; typedef int32_t i32;

// ---------------------------------------------------------------- hardware registers
__sfr __at(0x00) rP1;
__sfr __at(0x04) rDIV;
__sfr __at(0x0F) rIF;
__sfr __at(0x40) rLCDC;
__sfr __at(0x41) rSTAT;
__sfr __at(0x42) rSCY;
__sfr __at(0x43) rSCX;
__sfr __at(0x44) rLY;
__sfr __at(0x4A) rWY;
__sfr __at(0x4B) rWX;
__sfr __at(0x4F) rVBK;
__sfr __at(0x68) rBCPS;
__sfr __at(0x69) rBCPD;
__sfr __at(0x6A) rOCPS;
__sfr __at(0x6B) rOCPD;
__sfr __at(0xFF) rIE;
__sfr __at(0x10) rNR10; __sfr __at(0x11) rNR11; __sfr __at(0x12) rNR12; __sfr __at(0x13) rNR13; __sfr __at(0x14) rNR14;
__sfr __at(0x16) rNR21; __sfr __at(0x17) rNR22; __sfr __at(0x18) rNR23; __sfr __at(0x19) rNR24;
__sfr __at(0x1A) rNR30; __sfr __at(0x1B) rNR31; __sfr __at(0x1C) rNR32; __sfr __at(0x1D) rNR33; __sfr __at(0x1E) rNR34;
__sfr __at(0x20) rNR41; __sfr __at(0x21) rNR42; __sfr __at(0x22) rNR43; __sfr __at(0x23) rNR44;
__sfr __at(0x24) rNR50; __sfr __at(0x25) rNR51; __sfr __at(0x26) rNR52;

#define VRAM_MAP0 ((volatile u8 *)0x9800)
#define VRAM_MAP1 ((volatile u8 *)0x9C00)
#define WAVE_RAM ((volatile u8 *)0xFF30)
#define RAM_ENABLE (*(volatile u8 *)0x0000)
#define ROM_BANK (*(volatile u8 *)0x2000)
#define RAM_BANK (*(volatile u8 *)0x4000)
#define SRAM ((volatile u8 *)0xA000)

// ---------------------------------------------------------------- VLY-1 constants (same values as the VLY standard library)
#define LCD_BG 1
#define LCD_WIN 2
#define LCD_OBJ 4
#define BTN_UP 1
#define BTN_DOWN 2
#define BTN_LEFT 4
#define BTN_RIGHT 8
#define BTN_A 16
#define BTN_B 32
#define BTN_START 64
#define BTN_SELECT 128
#define CELL_PRIO 0x200
#define CELL_FLIPX 0x400
#define CELL_FLIPY 0x800
#define SPR_BEHIND 8
#define SPR_FLIPX 0x10
#define SPR_FLIPY 0x20
#define SPR_8X8 0
#define SPR_8X16 0x40
#define SPR_16X16 0x80
#define SPR_32X32 0xC0
#define SCREEN_W 160
#define SCREEN_H 144
#define SAVE_SIZE 1024
// Colours: rgb(r, g, b) with r, g, b in 0..15 as in VLY-1 (rounded up to the Game Boy's 5 bits per channel: (c * 31 + 7) / 15).
#define RGB5(r, g, b) ((u16)((r) | ((g) << 5) | ((b) << 10)))
#define rgb(r, g, b) RGB5(((r) * 31 + 7) / 15, ((g) * 31 + 7) / 15, ((b) * 31 + 7) / 15)

// ---------------------------------------------------------------- what the game provides
void game_init(void);
void game_frame(void);

// ---------------------------------------------------------------- display
void lcd(u8 flags);                       // LCD_BG | LCD_WIN | LCD_OBJ (takes effect at once if the screen is on; objects are always 8x16)
void scroll(u8 x, u8 y);                  // applied at the next VBlank (never mid-frame)
void window_pos(u8 x, u8 y);              // VLY-1 meaning: the window's top-left corner on screen (the hardware WX = x + 7 is done for you); applied at VBlank
void screen_off(void);                    // [Game Boy only] blank the LCD (waits for VBlank). Bulk drawing (new screen, load_tiles, clear_maps) must be done with the screen off
void screen_on(void);
extern u8 vgb_screen_off_seen;            // set to 1 by screen_off() every frame it is used (the frame-time counters ignore those frames)

// ---------------------------------------------------------------- tiles and maps
// Tile numbers are "unified": 0-255 live in VRAM bank 0, 256-511 in bank 1 (both banks hold 256 usable tiles for sprites and 384 for the
// background; this library uses 256 per bank). Multi-tile sprites must already be in Game Boy order (see sprite()).
void load_tiles(u8 rom_bank, u16 rom_addr, u16 first, u16 count);   // 16 bytes a tile, planar Game Boy format, from a ROM bank window (0x4000-0x7FFF) into VRAM; screen off
void load_font(u16 first);                // the 95 VLY-1 glyphs (ASCII 0x20-0x7E, ink = colour 3) into tiles first..first+94, and font_base = first (needs vgb_font.c)
extern u16 font_base;
extern u8 text_pal;                       // background palette for put_text / print_u (VLY-1: text_pal)

// A cell value is the VLY-1 word: tile (0-511) | palette << 12 | CELL_PRIO | CELL_FLIPX | CELL_FLIPY.
// With the screen on, a changed cell is queued and written in a VBlank (about 40 per frame, 4 bytes of queue each, 256 queued at most); a cell that
// does not change costs only the compare. With the screen off it is written at once. Column 0-31, row 0-31 (the whole 32x32 map; the window map
// is VGB_WIN_ROWS rows).
#ifndef VGB_WIN_ROWS
#define VGB_WIN_ROWS 4
#endif
void set_cell(u8 col, u8 row, u16 v);
void set_wcell(u8 col, u8 row, u16 v);
void set_cellp(u8 col, u8 row, u16 tile, u8 pal);         // the same with tile and palette apart (no flips, no priority): a little cheaper, what put_text uses
void set_wcellp(u8 col, u8 row, u16 tile, u8 pal);
u16 get_cell(u8 col, u8 row);             // what was last set (from the shadow map), not what the video chip shows right now
void fill_cells(u8 col, u8 row, u8 w, u8 h, u16 v);
void fill_wcells(u8 col, u8 row, u8 w, u8 h, u16 v);
void clear_bg(void);                      // every cell blank. With the screen on this queues every non-blank cell: slow; use screen_off() around it
void clear_win(void);
void clear_maps(void);                    // [Game Boy only] both maps blank, directly and fast: the screen must be off
void put_text(u8 col, u8 row, const char *s);       // BG map, tile font_base + (c - 32), palette text_pal
void put_wtext(u8 col, u8 row, const char *s);      // window map
void print_u(u8 col, u8 row, u16 n);      // like VLY-1: left-aligned in a 5-column field (stale digits cleared)
void print_i(u8 col, u8 row, i16 n);      // 6 columns
void wprint_u(u8 col, u8 row, u16 n);
u8 text_len(const char *s);

// ---------------------------------------------------------------- sprites
// sprite(i, x, y, tile, attr): VLY-1's 64 sprites. attr = palette (0-7) | SPR_BEHIND | SPR_FLIPX | SPR_FLIPY | one of SPR_8X8 / SPR_8X16 / SPR_16X16 / SPR_32X32.
// x, y are the top-left corner in screen pixels (may be off screen). Lower index is in front. The Game Boy runs in 8x16 object mode, so:
//   * `tile` is a Game Boy tile number made by the art converter: EVEN, and for 16x16 and 32x32 the tiles are COLUMN-major (tile(c, r) = tile + c * rows + r);
//     an 8x8 sprite needs a blank tile right after it (it is drawn as an 8x16 object and counts 16 lines against the 10-objects-a-line limit);
//   * the sprite is expanded into 8x16 objects when the frame ends (1, 1, 2 or 8 objects) by an allocator: objects off screen are not used, the
//     first 40 are kept, and when more than 10 objects touch the same 8 lines the order rotates every frame so every sprite flickers instead of
//     the last ones vanishing (sprite_fixed(n) keeps the first n sprites always first).
// A call that changes nothing costs the compare and no flush.
void sprite(u8 i, i16 x, i16 y, u16 tile, u8 attr);
void move_sprite(u8 i, i16 x, i16 y);
void hide_sprite(u8 i);
void hide_all_sprites(void);
void sprite_fixed(u8 n);                  // sprites 0..n-1 are never rotated (default 1: the player)
void sprite_flush(void);                  // called by the library after game_frame(); you only call it yourself to build OAM mid-frame
extern u8 vgb_obj_used;                   // objects in OAM after the last flush (0-40)
extern u8 vgb_obj_dropped;                // objects not placed because 40 were used, last flush
extern u8 vgb_flicker;                    // 1 if the last flush rotated the order because some 8 lines had more than 10 objects
extern u8 vgb_line_peak;                  // most objects touching one 8-line band, last flush (a bound on objects per scanline)
extern u16 vgb_flicker_frames;            // frames so far that rotated
extern u8 vgb_peak_objs;                  // most objects used in any flush

// ---------------------------------------------------------------- entity lists: the fast way to draw many sprites (vgb_ents.c / vgb_ents.s)
// The game keeps things in arrays of fixed-size records that start with { u8 on, tile, attr, fl, xb, yb; } (xb, yb = pixel position + 64, saturated to a byte); one EntList per array, in priority order (first = in front).
// ents_build() writes the objects of all records with on != 0 straight into shadow OAM (a few hundred cycles per record, against 1,100-5,000 for sprite()); flags:
#define ENT_THIN 2                        // may be drawn at half rate, alternating, when the objects crowd (some scanline could have more than 10)
typedef struct { u8 n, flags, stride, pad; const void *base; } EntList;
void ents_init(const EntList *lists, u8 n);
void ents_build(void);                    // do not mix with sprite() in the same screen state: both write shadow OAM
void ents_frame_end(void);                // after ents_build(): the crowding decision for the next frame
extern u8 ent_max3, vgb_ent_used;
#define ent_pp(p) ((p) < -64 ? 0 : (p) > 191 ? 255 : (u8)((p) + 64))
extern u16 vgb_ent_thin_frames;

// ---------------------------------------------------------------- palettes (shown through a fade level, std/fade style)
void bg_pal(u8 p, u16 c0, u16 c1, u16 c2, u16 c3);          // palette p (0-7), colours rgb(r,g,b) or RGB5(); shown at the current fade level
void obj_pal(u8 p, u16 c0, u16 c1, u16 c2, u16 c3);         // colour 0 is transparent
void bg_pals(const u16 *colours, u8 first, u8 count);       // `count` colours (4 a palette) from RAM or ROM starting at colour `first` (0-31)
void obj_pals(const u16 *colours, u8 first, u8 count);
void fade_set(u8 level);                  // 0 (black) .. 4 (normal), at once
void fade_to(u8 level, u8 frames_per_step);
u8 fade_busy(void);
void fade_update(void);                   // call once a frame while fading (it does nothing otherwise)
extern u8 fade_level;
// A fade step rescales all 64 colours (about 8,000 cycles) and uses one VBlank per palette half to copy them. Palette RAM is only written in VBlank.

// ---------------------------------------------------------------- input (VLY-1 button bits)
extern u8 btn_held, btn_new;
extern u8 vgb_hold; extern u16 vgb_held;      // test hook (vly port): hold the game's frame() right after init()
extern u8 vgb_pad_mode, vgb_pad_val;      // test hook (see vly test --target gbc): with vgb_pad_mode set, btn_held comes from vgb_pad_val instead of the joypad
#define btn(m) (btn_held & (m))
#define btnp(m) (btn_new & (m))
#define held() (btn_held)
#define pressed() (btn_new)

// ---------------------------------------------------------------- audio
// tone(): VLY-1 lets a game rewrite a channel's volume every frame; a Game Boy pulse channel cannot change volume without restarting its note.
// So: tone() starts a note when the channel is idle, the pitch, duty or volume changed (volume changes restart it), and only moves the pitch when
// the same note continues. ch 0 / 1 = pulse 1 / 2, ch 2 = the wave channel playing a triangle (4 volume levels), ch 3 = noise (pitch in octave steps).
void snd_init(void);
void tone(u8 ch, u16 hz, u8 vol, u8 duty);
void tone_off(u8 ch);
void tone_env(u8 ch, u16 hz, u8 vol, u8 duty, u8 decay);    // a note with the hardware envelope: volume falls by 1 every decay/64 s (0 = constant), no per-frame work
void tone_x(u8 ch, u16 period, u8 vol, u8 duty, u8 decay);  // pulse channels 0/1 with the period register value ready (tables made at build time are much cheaper than hz -> period)
void tone_wave_x(u16 period, u8 vol);     // wave channel with the period register value ready
void tone_pitch(u8 ch, u16 hz);           // change the pitch of a sounding note without restarting it (ch 0-3)
void tone_wave_vol(u8 vol);               // wave channel volume 0-15 -> 4 levels, no restart
extern u8 audio_hold[4];                  // frames a sound effect owns each channel (std/sfx sets it; the music engine leaves a held channel alone)
// std/sfx on the Game Boy: SFX_JUMP .. SFX_WIN as in VLY-1 (same table), one at a time on channel 1 (tonal) or 3 (noise)
#define SFX_JUMP 0
#define SFX_LAND 1
#define SFX_COIN 2
#define SFX_HIT 3
#define SFX_POWER 4
#define SFX_SELECT 5
#define SFX_BACK 6
#define SFX_EXPLODE 7
#define SFX_SHOOT 8
#define SFX_DEATH 9
#define SFX_PAUSE 10
#define SFX_WIN 11
void sfx_play(u8 id);
void sfx_stop(void);
void sfx_tone(u8 ch, u16 hz, u8 vol, u8 duty, u8 frames);   // std/sfx: hold `ch` for `frames` and play a tone on it (call every frame while it should sound)
u8 sfx_busy(void);                        // an effect from sfx_play() is sounding
void sfx_update(void);                    // once a frame
// std/music on the Game Boy: three voices, each a table of (note, steps) pairs; 255 = loop, 254 = stop. Needs the Game Boy period tables for
// notes 1..N (u16 values for the pulse channels and for the wave channel, made by the converter): music_init(pulse, wave).
void music_init(const u16 *pulse_period, const u16 *wave_period);
void music_tempo(u8 frames_per_step);
void music_play(u8 voice, u8 ch, const u8 *song, u8 vol);
void music_stop(u8 voice);
void music_stop_all(void);
void music_update(void);                  // once a frame
extern u8 mus_duty[3];

// ---------------------------------------------------------------- save (battery RAM, 1 KB used)
// Writes go straight to the battery RAM, so save_commit() has nothing left to do.
u8 save_get8(u16 off);
void save_set8(u16 off, u8 v);
u16 save_get(u16 off);
void save_set(u16 off, u16 v);
void save_clear(void);
void save_commit(void);
u8 save_loaded(void);                     // the save region holds something other than zeros / 0xFF (cheap and good enough for a first-run test)
void sram_on(void); void sram_off(void);  // bulk access: sram_on(); ... SRAM[i] ...; sram_off();

// ---------------------------------------------------------------- banked ROM
// Code lives in banks 0-1 (bank 1 stays mapped at 0x4000); data banks 2.. are only read through these (which sit in bank 0).
void rom_copy(u8 bank, u16 src, u8 *dst, u16 n);
void bank_call(u8 bank, void (*fn)(void));   // call fn, which lives in ROM bank `bank` (window 0x4000): the code-banking trampoline, about 170 cycles over a plain call
u8 bank_peek8(u8 bank, u16 addr);
u16 bank_peek(u8 bank, u16 addr);
void blob_get(u8 bank, u16 base, u8 i, u8 *dst, u16 maxn);   // record i of an "offsets + records" blob: u16 offsets[n + 1], then the records

// ---------------------------------------------------------------- small things
u16 frames(void);
// VLY-1's random generator bit for bit (the plain srand / rand16 / rand below are a cheaper xorshift16 that does NOT match VLY-1): use these when the port must play like the VLY-1 game
void vgb_srand(u16 hi, u16 lo);           // VLY-1's srand(hi, lo); state = hi << 16 | lo, (0, 0) = the power-on state
u16 vgb_rnd(void);                        // VLY-1's rnd(): xorshift32, returns the high 16 bits (assembly, about 400 cycles)
u8 vgb_rand(u8 n);                        // VLY-1's rand(n) = umod(rnd(), n), n 1..255
u8 vgb_mod8(u16 a, u8 m);                 // VLY-1's umod(a, m) for a byte m (1..255): shift and subtract, about 600 cycles
extern u8 vgb_prng[4];                    // the state, little endian (assembly hot loops read and write it)
void srand(u16 seed);
u16 rand16(void);
u8 rand(u8 n);                            // 0 .. n-1 (n > 0)
#ifndef min
#define min(a, b) ((a) < (b) ? (a) : (b))
#define max(a, b) ((a) > (b) ? (a) : (b))
#endif
#define abs_(v) ((v) < 0 ? -(v) : (v))

// ---------------------------------------------------------------- measurement (read by tests through the symbol map)
extern volatile u8 vbl_count;
extern volatile u16 vgb_lines;            // lines (of 154 a frame) from the start of VBlank to the end of game_frame + sprite_flush, last frame
extern volatile u16 vgb_maxlines;         // the worst of those, frames with the screen switched off excluded
extern volatile u8 vgb_drops;             // frames whose work ran past the next VBlank (late frames), wrapping count
extern volatile u16 vgb_frames;           // game frames completed (frames() returns it: inside game_frame number k it reads k)
extern volatile u16 vgb_started;          // game frames started: incremented right after the pad is read (vly test --target gbc counts recorded input by it)
extern volatile u8 vgb_lcdoff;            // frames in which screen_off() was used
extern u8 vgb_flush_last, vgb_flush_max;  // cost of sprite_flush(): last and worst, in units of 256 clock cycles
extern u8 vgb_cq_max;                     // most cell writes waiting in the queue (of 256)
extern u8 cq_head, cq_tail;
void cells_flush(u8 maxn);

typedef struct { u8 y, x, tile, attr; } Obj;
#define OAM_SHADOW ((Obj *)0xC000)
#define OAM_DMA() (((void (*)(void))0xFF80)())
#endif
