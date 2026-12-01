// vgb_gfx.c: tiles, background / window maps with a shadow copy and a VBlank write queue, text, palettes and fades.
#include "vgb.h"

// ---------------------------------------------------------------- tiles: unified numbering, 0-255 in VRAM bank 0, 256+ in bank 1. Screen off.
void load_tiles(u8 rom_bank, u16 rom_addr, u16 first, u16 count) {
    u16 i, t;
    for (i = 0; i < count; i++) {
        t = first + i;
        rVBK = t >> 8;
        rom_copy(rom_bank, rom_addr + i * 16, (u8 *)(0x8000 + (t & 255) * 16), 16);
    }
    rVBK = 0;
}

// ---------------------------------------------------------------- maps. A cell is the VLY-1 word: tile (0-511) | palette << 12 | CELL_PRIO | CELL_FLIPX | CELL_FLIPY.
//   Writes go to a shadow copy first (index row*32+col; the window cells follow at 1024); a cell that does not change costs only the compare.
//   With the screen on, changed cells are queued and written in VBlank (VRAM is locked to the CPU while the picture is drawn); with it off they are written at once.
#define SH_N (1024 + 32 * VGB_WIN_ROWS)
#define CQ_N 256
u8 sh_lo[SH_N], sh_at[SH_N];                  // tile low byte, Game Boy attribute byte (palette | tile bit 8 << 3 | flips | priority)
typedef struct { u16 addr; u8 tile, attr; } CellQ;
CellQ cq[CQ_N];
u8 cq_head, cq_tail;
u8 sc_col, sc_row, sc_lo, sc_attr, sc_win;     // arguments of cell_commit (assembly, crt0.s)
extern void cell_commit(void);

void cq_drain(void) {                          // write every queued cell now (screen off)
    while (cq_head != cq_tail) {
        volatile u8 *p = (volatile u8 *)cq[cq_head].addr;
        rVBK = 0; *p = cq[cq_head].tile;
        rVBK = 1; *p = cq[cq_head].attr;
        rVBK = 0;
        cq_head++;
    }
}
static void commit(u8 col, u8 row, u8 lo, u8 attr, u8 win) {
    if ((u8)(cq_tail - cq_head) > 240) { while (rLY != 144) ; cells_flush(60); }      // queue nearly full: stall until VBlank (rare)
    sc_col = col; sc_row = row; sc_lo = lo; sc_attr = attr; sc_win = win;
    cell_commit();
}
void set_cell(u8 col, u8 row, u16 v) {
    commit(col & 31, row & 31, (u8)v, ((v >> 12) & 7) | ((v >> 5) & 0x68) | ((v >> 2) & 0x80), 0);
}
void set_wcell(u8 col, u8 row, u16 v) {
    if (row >= VGB_WIN_ROWS) return;
    commit(col & 31, row, (u8)v, ((v >> 12) & 7) | ((v >> 5) & 0x68) | ((v >> 2) & 0x80), 1);
}
void set_cellp(u8 col, u8 row, u16 tile, u8 pal) { commit(col, row, (u8)tile, pal | ((u8)(tile >> 8) << 3), 0); }
void set_wcellp(u8 col, u8 row, u16 tile, u8 pal) { commit(col, row, (u8)tile, pal | ((u8)(tile >> 8) << 3), 1); }
u16 get_cell(u8 col, u8 row) {
    u16 i = ((u16)(row & 31) << 5) + (col & 31); u8 a = sh_at[i];
    return sh_lo[i] | ((u16)(a & 8) << 5) | ((u16)(a & 7) << 12) | ((u16)(a & 0x60) << 5) | ((u16)(a & 0x80) << 2);
}
void fill_cells(u8 col, u8 row, u8 w, u8 h, u16 v) { u8 x, y; for (y = 0; y < h; y++) for (x = 0; x < w; x++) set_cell(col + x, row + y, v); }
void fill_wcells(u8 col, u8 row, u8 w, u8 h, u16 v) { u8 x, y; for (y = 0; y < h; y++) for (x = 0; x < w; x++) set_wcell(col + x, row + y, v); }
void clear_maps(void) {          // both 32x32 maps blank, directly: the screen must be off (2 x 2 KB of writes)
    u16 i;
    rVBK = 0; for (i = 0; i < 1024; i++) { VRAM_MAP0[i] = 0; VRAM_MAP1[i] = 0; }
    rVBK = 1; for (i = 0; i < 1024; i++) { VRAM_MAP0[i] = 0; VRAM_MAP1[i] = 0; }
    rVBK = 0;
    for (i = 0; i < SH_N; i++) { sh_lo[i] = 0; sh_at[i] = 0; }
    cq_head = cq_tail = 0;
}
void clear_bg(void) { if (!(rLCDC & 0x80)) { u16 i; rVBK = 0; for (i = 0; i < 1024; i++) VRAM_MAP0[i] = 0; rVBK = 1; for (i = 0; i < 1024; i++) VRAM_MAP0[i] = 0; rVBK = 0; for (i = 0; i < 1024; i++) { sh_lo[i] = 0; sh_at[i] = 0; } } else fill_cells(0, 0, 32, 32, 0); }
void clear_win(void) { fill_wcells(0, 0, 32, VGB_WIN_ROWS, 0); }

// ---------------------------------------------------------------- text
u16 font_base;
u8 text_pal;
u8 text_len(const char *s) { u8 k = 0; while (s[k]) k++; return k; }
void put_text(u8 col, u8 row, const char *s) { while (*s) { set_cellp(col++, row, font_base + (u8)(*s - 32), text_pal); s++; } }
void put_wtext(u8 col, u8 row, const char *s) { while (*s) { set_wcellp(col++, row, font_base + (u8)(*s - 32), text_pal); s++; } }
static const u16 p10tab[5] = {10000, 1000, 100, 10, 1};
static u8 digits(u16 n, u8 *out) {       // most significant first, no leading zeros (at least one digit)
    u8 k = 0, i, d; u16 p;
    for (i = 0; i < 5; i++) {
        p = p10tab[i]; d = 0;
        while (n >= p) { n -= p; d++; }
        if (d || k || i == 4) out[k++] = d;
    }
    return k;
}
static void print_field(u8 col, u8 row, u8 win, const u8 *dg, u8 nd, u8 neg, u8 width) {
    u8 k = 0, i;
    if (neg) { if (win) set_wcellp(col + k, row, font_base + ('-' - 32), text_pal); else set_cellp(col + k, row, font_base + ('-' - 32), text_pal); k++; }
    for (i = 0; i < nd; i++, k++) { if (win) set_wcellp(col + k, row, font_base + 16 + dg[i], text_pal); else set_cellp(col + k, row, font_base + 16 + dg[i], text_pal); }
    for (; k < width; k++) { if (win) set_wcellp(col + k, row, font_base, text_pal); else set_cellp(col + k, row, font_base, text_pal); }
}
void print_u(u8 col, u8 row, u16 n) { u8 d[5], nd = digits(n, d); print_field(col, row, 0, d, nd, 0, 5); }
void wprint_u(u8 col, u8 row, u16 n) { u8 d[5], nd = digits(n, d); print_field(col, row, 1, d, nd, 0, 5); }
void print_i(u8 col, u8 row, i16 n) { u8 d[5], nd = digits(n < 0 ? (u16)-n : (u16)n, d); print_field(col, row, 0, d, nd, n < 0, 6); }

// ---------------------------------------------------------------- palettes: 'source' colours are what the game set; the shown ones are scaled by the fade level
u16 pal_bg[32], pal_obj[32];                    // shown (copied to colour RAM by pal_flush in crt0.s, one half per VBlank)
u16 src_bg[32], src_obj[32];            // (not static: the VLY-1 palette words are read back from these by the compiler's runtime layer)
u8 pal_dirty;
u8 fade_level = 4;
static u8 fade_target = 4, fade_wait, fade_speed = 6;
const u16 *fd_src; u16 *fd_dst; u8 fd_lv;
extern void fade_arr(void);                    // (assembly, vgb_gfx_a.s) a fade step rescales 64 colours: 72,000 cycles in C, about 28,000 in assembly
static u16 fade_scale(u16 c, u8 lv) {
    u8 r = c & 31, g = (c >> 5) & 31, b = (c >> 10) & 31;
    if (lv >= 4) return c;
    r = (r * lv) >> 2; g = (g * lv) >> 2; b = (b * lv) >> 2;
    return r | ((u16)g << 5) | ((u16)b << 10);
}
void bg_pals(const u16 *colours, u8 first, u8 count) {
    u8 i;
    for (i = 0; i < count; i++) { u16 c = colours[i]; src_bg[first + i] = c; pal_bg[first + i] = fade_scale(c, fade_level); }
    pal_dirty |= 1;
}
void obj_pals(const u16 *colours, u8 first, u8 count) {
    u8 i;
    for (i = 0; i < count; i++) { u16 c = colours[i]; src_obj[first + i] = c; pal_obj[first + i] = fade_scale(c, fade_level); }
    pal_dirty |= 2;
}
void bg_pal(u8 p, u16 c0, u16 c1, u16 c2, u16 c3) { u16 c[4]; c[0] = c0; c[1] = c1; c[2] = c2; c[3] = c3; bg_pals(c, p * 4, 4); }
void obj_pal(u8 p, u16 c0, u16 c1, u16 c2, u16 c3) { u16 c[4]; c[0] = c0; c[1] = c1; c[2] = c2; c[3] = c3; obj_pals(c, p * 4, 4); }
static void fade_apply(u8 lv) {
    fade_level = lv;
    fd_lv = lv > 4 ? 4 : lv;
    fd_src = src_bg; fd_dst = pal_bg; fade_arr();
    fd_src = src_obj; fd_dst = pal_obj; fade_arr();
    pal_dirty = 3;
}
void fade_set(u8 level) { fade_apply(level); fade_target = level; }
void fade_to(u8 level, u8 frames_per_step) { fade_target = level; fade_speed = frames_per_step; fade_wait = 0; }
u8 fade_busy(void) { return fade_level != fade_target; }
void fade_update(void) {
    if (fade_level == fade_target) return;
    if (++fade_wait >= fade_speed) { fade_wait = 0; fade_apply(fade_level < fade_target ? fade_level + 1 : fade_level - 1); }
}

void gfx_init(void) {                          // VLY-1's power-on palettes: the grey ramp (index 0 white, 3 black)
    u8 i;
    for (i = 0; i < 32; i += 4) {
        src_bg[i] = src_obj[i] = rgb(15, 15, 15); src_bg[i + 1] = src_obj[i + 1] = rgb(10, 10, 10);
        src_bg[i + 2] = src_obj[i + 2] = rgb(5, 5, 5); src_bg[i + 3] = src_obj[i + 3] = 0;
    }
    fade_apply(4);
}
