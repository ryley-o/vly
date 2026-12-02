// vgb_core.c: the frame loop (main), banked ROM reads, LCD control, joypad, battery RAM, a small PRNG, frame-time counters.
// Link order matters: crt0.rel first, then this file, so rom_copy / bank_peek (which switch the 0x4000 window) sit in bank 0.
#include "vgb.h"

volatile u8 vbl_count;
volatile u16 vgb_lines, vgb_maxlines, vgb_frames, vgb_started; volatile u8 vgb_v0;      // vgb_v0: the VBlank count at the start of this game frame (for line marks inside the frame, see vgbvm.c) volatile u8 vgb_v0;
volatile u8 vgb_drops, vgb_lcdoff;
u8 vgb_screen_off_seen;
u8 vgb_flush_last, vgb_flush_max;          // clock cost of the sprite allocator's last / worst flush, in units of 256 cycles (DIV ticks)

// ---------------------------------------------------------------- banked ROM
void rom_copy(u8 bank, u16 src, u8 *dst, u16 n) {          // copy n bytes from ROM bank (window address src, 0x4000..0x7FFF) to RAM/VRAM
    const u8 *s = (const u8 *)src;
    ROM_BANK = bank;
    while (n--) *dst++ = *s++;
    ROM_BANK = 1;
}
// bank_call: run a function that lives in another ROM bank (cold code: the title, cards, ending ... that does not fit the 32 KB of banks 0-1). The trampoline sits in bank 0 (this file is linked right after crt0),
// maps the bank at 0x4000, calls, and maps bank 1 (the code window) back. The called function must not return into bank-1 code with the window changed: it only calls bank 0 / its own bank.
void bank_call(u8 bank, void (*fn)(void)) { ROM_BANK = bank; fn(); ROM_BANK = 1; }
u8 bank_peek8(u8 bank, u16 addr) { u8 v; ROM_BANK = bank; v = *(const u8 *)addr; ROM_BANK = 1; return v; }
u16 bank_peek(u8 bank, u16 addr) { u16 v; ROM_BANK = bank; v = *(const u8 *)addr; v |= (u16)*(const u8 *)(addr + 1) << 8; ROM_BANK = 1; return v; }
void blob_get(u8 bank, u16 base, u8 i, u8 *dst, u16 maxn) {
    u16 o[2], len;
    rom_copy(bank, base + (u16)i * 2, (u8 *)o, 4);
    len = o[1] - o[0]; if (len > maxn) len = maxn;
    rom_copy(bank, base + o[0], dst, len);
}

// ---------------------------------------------------------------- LCD, scroll, window
static u8 lcd_flags;
static u8 scr_x, scr_y, win_x, win_y = 144;
static u8 lcdc_of(u8 f) { return 0x04 | 0x10 | 0x40 | (f & 1) | ((f & 2) << 4) | ((f & 4) >> 1); }       // 8x16 objects, tiles at 0x8000, window map 0x9C00
static void apply_pos(void) { rSCX = scr_x; rSCY = scr_y; rWX = win_x + 7; rWY = win_y; }
void lcd(u8 flags) { lcd_flags = flags; if (rLCDC & 0x80) rLCDC = 0x80 | lcdc_of(flags); }
void scroll(u8 x, u8 y) { scr_x = x; scr_y = y; if (!(rLCDC & 0x80)) apply_pos(); }
void window_pos(u8 x, u8 y) { win_x = x; win_y = y; if (!(rLCDC & 0x80)) apply_pos(); }
extern void cq_drain(void);
void screen_off(void) {
    if (!(rLCDC & 0x80)) return;
    while (rLY < 144) ;
    rLCDC = 0;
    vgb_screen_off_seen = 1;
    cq_drain();                                            // cells queued for a VBlank that will not come are written now
}
void screen_on(void) { apply_pos(); rLCDC = 0x80 | lcdc_of(lcd_flags); }

// ---------------------------------------------------------------- joypad (VLY-1 button bits)
u8 btn_held, btn_new;
static const u8 dir_bits[16] = {0, 8, 4, 12, 1, 9, 5, 13, 2, 10, 6, 14, 3, 11, 7, 15};       // Game Boy R,L,U,D (1,2,4,8) -> VLY-1 UP 1, DOWN 2, LEFT 4, RIGHT 8
static const u8 btn_bits[16] = {0, 16, 32, 48, 128, 144, 160, 176, 64, 80, 96, 112, 192, 208, 224, 240};   // Game Boy A,B,Select,Start (1,2,4,8) -> A 16, B 32, SELECT 128, START 64
u8 vgb_hold; u16 vgb_held;                              // test hook (vly port): with vgb_hold set the game's frame() is not run (the screen keeps updating), vgb_held counts those frames; a harness holds the game right after init(), then lets it start in exactly the state VLY-1 starts in
u8 vgb_pad_mode, vgb_pad_val;              // test hook: when vgb_pad_mode is set the pad is not read, btn_held is vgb_pad_val (VLY-1 button bits); `vly test --target gbc` uses it to give a game exactly the recorded buttons of each frame
static void joy_update(void) {
    u8 d, b, old = btn_held;
    if (vgb_pad_mode) { btn_held = vgb_pad_val; btn_new = btn_held & (u8)~old; return; }
    rP1 = 0x20; d = rP1; d = rP1; d = rP1; d = rP1 & 0x0F;      // directions (active low)
    rP1 = 0x10; b = rP1; b = rP1; b = rP1; b = rP1 & 0x0F;      // buttons
    rP1 = 0x30;
    btn_held = dir_bits[(u8)~d & 15] | btn_bits[(u8)~b & 15];
    btn_new = btn_held & (u8)~old;
}

// ---------------------------------------------------------------- battery RAM (MBC5): 8 KB at 0xA000, enabled on demand; 1 KB used
void sram_on(void) { RAM_ENABLE = 0x0A; RAM_BANK = 0; }
void sram_off(void) { RAM_ENABLE = 0x00; }
u8 save_get8(u16 off) { u8 v; sram_on(); v = SRAM[off]; sram_off(); return v; }
void save_set8(u16 off, u8 v) { sram_on(); SRAM[off] = v; sram_off(); }
u16 save_get(u16 off) { u16 v; sram_on(); v = SRAM[off]; v |= (u16)SRAM[off + 1] << 8; sram_off(); return v; }
void save_set(u16 off, u16 v) { sram_on(); SRAM[off] = (u8)v; SRAM[off + 1] = (u8)(v >> 8); sram_off(); }
void save_clear(void) { u16 i; sram_on(); for (i = 0; i < SAVE_SIZE; i++) SRAM[i] = 0; sram_off(); }
void save_commit(void) { }
u8 save_loaded(void) { u8 i, v, r = 0; sram_on(); for (i = 0; i < 64; i++) { v = SRAM[i]; if (v != 0 && v != 0xFF) r = 1; } sram_off(); return r; }

// ---------------------------------------------------------------- small things
static u16 rng = 0xACE1;
void srand(u16 seed) { rng = seed ? seed : 0xACE1; }
u16 rand16(void) { rng ^= rng << 7; rng ^= rng >> 9; rng ^= rng << 8; return rng; }      // xorshift16 (period 65535)
u8 rand(u8 n) { return (u8)(rand16() >> 4) % n; }
u16 frames(void) { return vgb_frames; }

// ---------------------------------------------------------------- the frame loop
extern void vgb_frame_begin(void);     // empty functions in crt0.s: the test harness hooks their addresses (buttons for this frame; variables between two frames)
extern void vgb_frame_end(void);       // an empty function in crt0.s: the test harness hooks its address to read the game's variables between two frames
extern void gfx_init(void);
extern void spr_init(void);
u8 vgb_cq_max;
extern u8 pal_flush(void);

void main(void) {
    u8 last, dv, ly, v0; u16 lines;
    rIE = 1;                         // VBlank interrupt
    __asm__("ei");
    screen_off();                    // game_init() is entered with the screen OFF and both maps blank (the boot ROM leaves its logo in VRAM, and a write to VRAM with the screen on is dropped)
    clear_maps();
    gfx_init();
    spr_init();
    snd_init();
    game_init();
    last = vbl_count;
    for (;;) {
        while (rLY != 144) ;         // wait for the start of VBlank
        dv = vbl_count - last; last = vbl_count;
        if (dv > 1) vgb_drops += dv - 1;
        { u8 used = cq_tail - cq_head; if (used > vgb_cq_max) vgb_cq_max = used; }
        OAM_DMA();
        if (!pal_flush()) cells_flush(40);
        apply_pos();
        if (vgb_hold) { vgb_held++; while (rLY == 144) ; continue; }
        vgb_frame_begin();
        joy_update();
        vgb_started++;
        vgb_screen_off_seen = 0; v0 = vbl_count; vgb_v0 = v0; vgb_v0 = v0;
        game_frame();
        { u8 d0 = rDIV, d; sprite_flush(); d = rDIV - d0; vgb_flush_last = d; if (d > vgb_flush_max) vgb_flush_max = d; }
        ly = rLY;
        lines = (u16)(u8)(vbl_count - v0) * 154 + (ly >= 144 ? ly - 144 : ly + 10);          // lines since this VBlank began (154 a frame)
        vgb_lines = lines;
        if (vgb_screen_off_seen) vgb_lcdoff++; else if (lines > vgb_maxlines) vgb_maxlines = lines;
        vgb_frames++;
        vgb_frame_end();
        while (rLY == 144) ;         // never run the same frame twice
    }
}
