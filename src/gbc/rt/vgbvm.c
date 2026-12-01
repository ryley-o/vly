// vgbvm.c: the VLY-1 memory map on a Game Boy Color. Generated code calls vm_peek / vm_poke (or the lowered vm_bg_set ... when the compiler can see the region) and this
// file decides what an address means: a map cell, a sprite word, a palette word, a register, the audio channels, the save, banked ROM data (through the window at 0x8000), or plain memory.
// Addresses are those of VLY-1's stdlib, except SAVE and FONT (moved to 0xE000 and 0xE400) and the bank window (0x8000: reads only).
#include "vgbvm.h"

#define A_TILES 0x8000u
#define A_BGMAP 0xA000u
#define A_WINMAP 0xA800u
#define A_OAM 0xB000u
#define A_BGPAL 0xB200u
#define A_OBJPAL 0xB240u
#define A_LCDC 0xB300u
#define A_SCX 0xB302u
#define A_SCY 0xB303u
#define A_WX 0xB304u
#define A_WY 0xB305u
#define A_FRAME 0xB310u
#define A_INPUT 0xB314u
#define A_PRESSED 0xB316u
#define A_STATUS 0xB318u
#define A_SAVECTL 0xB320u
#define A_ROMBANK 0xB322u
#define A_AUDIO 0xB340u
#define A_SAVE 0xE000u

u16 vm_oam_w[256];
u16 vm_bgpal[32], vm_objpal[32];
u8 vm_bank = 2;
u8 vm_faults;
static u8 oam_dirty[8];
static u8 vm_scx, vm_scy, vm_wx, vm_wy, vm_lcdc_lo;
static u16 vm_lcdc;
static u16 au_hz[4]; static u8 au_vol[4], au_ctl[4];

static const u8 c5[16] = {0, 2, 4, 6, 8, 10, 12, 14, 17, 19, 21, 23, 25, 27, 29, 31};     // 0-15 -> 0-31, rounded as vgb.h's rgb()
static u16 rgb12(u16 v) { return (u16)(c5[(v >> 8) & 15] | (c5[(v >> 4) & 15] << 5) | (c5[v & 15] << 10)); }

int vm_load_seg(int id, int first) { vm_seg_first[id] = (u16)first; return 0; }
u16 vm_bgt(u16 v) { u8 s = vm_nseg; while (s--) { u16 d = v - vm_seg_first[s]; if (d < vm_segs[s].n) return vm_segs[s].bg[d]; } return 0; }
u16 vm_objt(u16 v) { u8 s = vm_nseg; while (s--) { u16 d = v - vm_seg_first[s]; if (d < vm_segs[s].n) return vm_segs[s].obj[d]; } return 0; }
u16 vm_revt(u16 g) { u8 s; for (s = 0; s < vm_nseg; s++) { u16 d = g - vm_segs[s].gb0; if (d < vm_segs[s].nrev) return vm_seg_first[s] + vm_segs[s].rev[d]; } return 0; }
static u8 blank_gb(u16 g) { return (vm_blank_bits[g >> 3] >> (g & 7)) & 1; }
int vm_clear_bg(void) { if (blank_gb(vm_bgt(0))) clear_bg(); else fill_cells(0, 0, 32, 32, vm_bgt(0)); return 0; }

void vm_boot(void) {
    u8 i;
    screen_off();
    load_tiles(vm_tile_bank, 0x4000, 0, vm_tile_count);          // (the screen stays off while init() draws: vm_boot_done() switches it on)
    {   static const u16 ramp[4] = {0x0fff, 0x0aaa, 0x0555, 0x0000};          // VLY-1's power-on palettes: a grey ramp in every palette
        for (i = 0; i < 32; i++) { vm_bgpal_set(i, ramp[i & 3]); vm_objpal_set(i, ramp[i & 3]); }
        lcd(LCD_BG);
    }
}

// ---- sprite table -> the runtime's sprite() calls, once a frame, for the sprites that changed
void vm_boot_done(void) { screen_on(); }
void vm_frame_end(void) {
    u8 i, j, m;
    for (j = 0; j < 8; j++) {
        m = oam_dirty[j];
        if (!m) continue;
        oam_dirty[j] = 0;
        for (i = 0; i < 8; i++) if (m & (1 << i)) {
            u8 s = (u8)(j * 8 + i); const u16 *o = &vm_oam_w[s * 4];
            if (o[1] == 0x7FFF) hide_sprite(s);
            else sprite(s, (i16)o[0], (i16)o[1], vm_objt(o[2] & 0x1FF), (u8)o[3]);
        }
    }
}
int vm_oam_set(unsigned i, int v) {                   // i: word index into the sprite table
    if (vm_oam_w[i] != (u16)v) { vm_oam_w[i] = (u16)v; oam_dirty[i >> 5] |= 1 << ((i >> 2) & 7); }
    return v;
}

int vm_sprite(int i, int x, int y, int t, int a) {
    u16 *o = &vm_oam_w[((u8)i & 63) * 4]; u8 s = (u8)i & 63;
    if (o[0] != (u16)x || o[1] != (u16)y || o[2] != (u16)t || o[3] != (u16)a) { o[0] = (u16)x; o[1] = (u16)y; o[2] = (u16)t; o[3] = (u16)a; oam_dirty[s >> 3] |= 1 << (s & 7); }
    return 0;
}
int vm_msprite(int i, int x, int y) {
    u16 *o = &vm_oam_w[((u8)i & 63) * 4]; u8 s = (u8)i & 63;
    if (o[0] != (u16)x || o[1] != (u16)y) { o[0] = (u16)x; o[1] = (u16)y; oam_dirty[s >> 3] |= 1 << (s & 7); }
    return 0;
}
int vm_hide(int i) { u16 *o = &vm_oam_w[((u8)i & 63) * 4]; u8 s = (u8)i & 63; if (o[1] != 0x7FFF) { o[1] = 0x7FFF; oam_dirty[s >> 3] |= 1 << (s & 7); } return 0; }
int vm_hide_all(void) { u8 i; for (i = 0; i < 64; i++) vm_hide(i); return 0; }

// ---- maps
static void cell_set(u8 win, unsigned off, int v) {
    u8 c = (u8)((off >> 1) & 31), r = (u8)((off >> 6) & 31);
    u16 t = vm_bgt((u16)v & 0x1FF) | ((u16)v & 0xFE00);
    if (win) set_wcell(c, r, t); else set_cell(c, r, t);
}
int vm_bg_set(unsigned off, int v) { cell_set(0, off, v); return v; }
int vm_win_set(unsigned off, int v) { cell_set(1, off, v); return v; }
static int cell_get(u8 win, unsigned off) {
    u8 c = (u8)((off >> 1) & 31), r = (u8)((off >> 6) & 31);
    u16 g; if (win) { vm_faults++; return 0; }      /* the runtime keeps no readable copy of the window map */
    g = get_cell(c, r);
    return (int)(vm_revt(g & 0x1FF) | (g & 0xFE00));
}
int vm_bg_get(unsigned off) { return cell_get(0, off); }
int vm_win_get(unsigned off) { return cell_get(1, off); }

// ---- palettes (VLY-1 words are RGB444)
int vm_bgpal_set(unsigned i, int v) { u16 c; vm_bgpal[i & 31] = (u16)v; c = rgb12((u16)v); bg_pals(&c, (u8)(i & 31), 1); return v; }
int vm_objpal_set(unsigned i, int v) { u16 c; vm_objpal[i & 31] = (u16)v; c = rgb12((u16)v); obj_pals(&c, (u8)(i & 31), 1); return v; }

// ---- audio channels as memory: hz word, volume byte, control byte (bit 7 = sounding, low bits duty)
static void audio_apply(u8 ch) {
    if (au_ctl[ch] & 0x80) tone(ch, au_hz[ch], au_vol[ch], au_ctl[ch] & 3); else tone_off(ch);
}

// ---- registers
static int reg_get8(unsigned a) {
    switch (a) {
    case A_LCDC: return vm_lcdc & 255; case A_LCDC + 1: return vm_lcdc >> 8;
    case A_SCX: return vm_scx; case A_SCY: return vm_scy; case A_WX: return vm_wx; case A_WY: return vm_wy;
    case A_FRAME: return frames() & 255; case A_FRAME + 1: return frames() >> 8;
    case A_INPUT: return btn_held; case A_PRESSED: return btn_new;
    case A_STATUS + 1: return save_loaded() ? 1 : 0;
    case A_ROMBANK: return vm_bank;
    }
    return 0;
}
static void reg_set8(unsigned a, u8 v) {
    switch (a) {
    case A_LCDC: vm_lcdc = (vm_lcdc & 0xFF00) | v; lcd(v & 7); break;
    case A_LCDC + 1: vm_lcdc = (vm_lcdc & 255) | ((u16)v << 8); break;
    case A_SCX: vm_scx = v; scroll(vm_scx, vm_scy); break;
    case A_SCY: vm_scy = v; scroll(vm_scx, vm_scy); break;
    case A_WX: vm_wx = v; window_pos(vm_wx, vm_wy); break;
    case A_WY: vm_wy = v; window_pos(vm_wx, vm_wy); break;
    case A_SAVECTL: save_commit(); break;
    case A_ROMBANK: vm_bank = v; break;
    }
}

int vm_peek8(unsigned a) {
    if (a >= 0xC000u && a < 0xE000u) return *(const volatile u8 *)a;
    if (a < 0x8000u) return *(const volatile u8 *)a;
    if (a < 0xA000u) return bank_peek8(vm_bank, 0x4000u + (a - 0x8000u));
    if (a >= A_SAVE && a < A_SAVE + 1024u) return save_get8(a - A_SAVE);
    if (a >= A_OAM && a < A_OAM + 512u) { u16 w = vm_oam_w[(a - A_OAM) >> 1]; return (a & 1) ? (w >> 8) : (w & 255); }
    if (a >= A_BGPAL && a < A_BGPAL + 64u) { u16 w = vm_bgpal[(a - A_BGPAL) >> 1]; return (a & 1) ? (w >> 8) : (w & 255); }
    if (a >= A_OBJPAL && a < A_OBJPAL + 64u) { u16 w = vm_objpal[(a - A_OBJPAL) >> 1]; return (a & 1) ? (w >> 8) : (w & 255); }
    if (a >= A_BGMAP && a < A_BGMAP + 2048u) { int w = vm_bg_get(a - A_BGMAP); return (a & 1) ? (w >> 8) & 255 : w & 255; }
    if (a >= A_WINMAP && a < A_WINMAP + 2048u) { int w = vm_win_get(a - A_WINMAP); return (a & 1) ? (w >> 8) & 255 : w & 255; }
    if (a >= A_AUDIO && a < A_AUDIO + 16u) { u8 ch = (u8)((a - A_AUDIO) >> 2), k = (u8)((a - A_AUDIO) & 3); return k == 0 ? au_hz[ch] & 255 : k == 1 ? au_hz[ch] >> 8 : k == 2 ? au_vol[ch] : au_ctl[ch]; }
    if (a >= A_LCDC && a < A_LCDC + 0x50u) return reg_get8(a);
    return 0;
}
int vm_peek(unsigned a) {
    if (a >= 0xC000u && a < 0xE000u) return *(const volatile u8 *)a | (*(const volatile u8 *)(a + 1) << 8);
    if (a >= A_OAM && a < A_OAM + 512u) return vm_oam_w[(a - A_OAM) >> 1];
    if (a >= A_BGMAP && a < A_BGMAP + 2048u) return vm_bg_get(a - A_BGMAP);
    if (a >= A_WINMAP && a < A_WINMAP + 2048u) return vm_win_get(a - A_WINMAP);
    if (a >= A_BGPAL && a < A_BGPAL + 64u) return vm_bgpal[(a - A_BGPAL) >> 1];
    if (a >= A_OBJPAL && a < A_OBJPAL + 64u) return vm_objpal[(a - A_OBJPAL) >> 1];
    if (a >= A_SAVE && a < A_SAVE + 1024u) return save_get(a - A_SAVE);
    return vm_peek8(a) | (vm_peek8(a + 1) << 8);
}
int vm_poke8(unsigned a, int v) {
    u8 b = (u8)v;
    if (a >= 0xC000u && a < 0xE000u) { *(volatile u8 *)a = b; return v; }
    if (a >= A_SAVE && a < A_SAVE + 1024u) { save_set8(a - A_SAVE, b); return v; }
    if (a >= A_OAM && a < A_OAM + 512u) { unsigned i = (a - A_OAM) >> 1; u16 w = vm_oam_w[i]; vm_oam_set(i, (a & 1) ? ((w & 255) | ((u16)b << 8)) : ((w & 0xFF00) | b)); return v; }
    if (a >= A_BGPAL && a < A_BGPAL + 64u) { unsigned i = (a - A_BGPAL) >> 1; u16 w = vm_bgpal[i]; vm_bgpal_set(i, (a & 1) ? ((w & 255) | ((u16)b << 8)) : ((w & 0xFF00) | b)); return v; }
    if (a >= A_OBJPAL && a < A_OBJPAL + 64u) { unsigned i = (a - A_OBJPAL) >> 1; u16 w = vm_objpal[i]; vm_objpal_set(i, (a & 1) ? ((w & 255) | ((u16)b << 8)) : ((w & 0xFF00) | b)); return v; }
    if (a >= A_BGMAP && a < A_BGMAP + 2048u) { unsigned o = (a - A_BGMAP) & ~1u; int w = vm_bg_get(o); vm_bg_set(o, (a & 1) ? ((w & 255) | (b << 8)) : ((w & 0xFF00) | b)); return v; }
    if (a >= A_WINMAP && a < A_WINMAP + 2048u) { unsigned o = (a - A_WINMAP) & ~1u; int w = vm_win_get(o); vm_win_set(o, (a & 1) ? ((w & 255) | (b << 8)) : ((w & 0xFF00) | b)); return v; }
    if (a >= A_AUDIO && a < A_AUDIO + 16u) {
        u8 ch = (u8)((a - A_AUDIO) >> 2), k = (u8)((a - A_AUDIO) & 3);
        if (k == 0) { au_hz[ch] = (au_hz[ch] & 0xFF00) | b; } else if (k == 1) { au_hz[ch] = (au_hz[ch] & 255) | ((u16)b << 8); } else if (k == 2) { au_vol[ch] = b; } else { au_ctl[ch] = b; }
        if (k >= 2 || au_ctl[ch] & 0x80) audio_apply(ch);
        return v;
    }
    if (a >= A_LCDC && a < A_LCDC + 0x50u) { reg_set8(a, b); return v; }
    if (a >= A_TILES && a < A_TILES + 0x2000u) vm_faults++;      // tile RAM is loaded by load_tiles() / load_font() at build time; a runtime write is not supported
    return v;
}
int vm_poke(unsigned a, int v) {
    if (a >= 0xC000u && a < 0xE000u) { *(volatile u8 *)a = (u8)v; *(volatile u8 *)(a + 1) = (u8)(v >> 8); return v; }
    if (a >= A_OAM && a < A_OAM + 512u) return vm_oam_set((a - A_OAM) >> 1, v);
    if (a >= A_BGMAP && a < A_BGMAP + 2048u) return vm_bg_set(a - A_BGMAP, v);
    if (a >= A_WINMAP && a < A_WINMAP + 2048u) return vm_win_set(a - A_WINMAP, v);
    if (a >= A_BGPAL && a < A_BGPAL + 64u) return vm_bgpal_set((a - A_BGPAL) >> 1, v);
    if (a >= A_OBJPAL && a < A_OBJPAL + 64u) return vm_objpal_set((a - A_OBJPAL) >> 1, v);
    if (a >= A_SAVE && a < A_SAVE + 1024u) { save_set(a - A_SAVE, (u16)v); return v; }
    if (a == A_LCDC) { vm_lcdc = (u16)v; lcd((u8)v & 7); return v; }
    vm_poke8(a, v); vm_poke8(a + 1, v >> 8);
    return v;
}

int vm_copy(int dst, int src, int n) {       // overlap safe, byte by byte through the address decoder (slow for big copies into hardware regions)
    unsigned d = (unsigned)dst, s = (unsigned)src, k = (unsigned)n;
    if (d <= s) { while (k--) vm_poke8(d++, vm_peek8(s++)); }
    else { d += k; s += k; while (k--) vm_poke8(--d, vm_peek8(--s)); }
    return 0;
}
int vm_fill(int dst, int v, int n) {
    unsigned d = (unsigned)dst, k = (unsigned)n;
    if (d >= A_BGMAP && d + k <= A_BGMAP + 2048u && !(d & 1) && !(k & 1)) { unsigned o = d - A_BGMAP; int w = (v & 255) | ((v & 255) << 8); for (k >>= 1; k; k--, o += 2) vm_bg_set(o, w); return 0; }
    if (d >= A_WINMAP && d + k <= A_WINMAP + 2048u && !(d & 1) && !(k & 1)) { unsigned o = d - A_WINMAP; int w = (v & 255) | ((v & 255) << 8); for (k >>= 1; k; k--, o += 2) vm_win_set(o, w); return 0; }
    while (k--) vm_poke8(d++, v);
    return 0;
}
int vm_select_bank(int b) { vm_bank = (u8)b; return 0; }


