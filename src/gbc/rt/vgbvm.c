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

extern u16 src_bg[32], src_obj[32];                          // the runtime keeps the colours the game set (RGB555): the VLY-1 words are read back from them (saves 128 bytes of RAM)
u8 vm_bank = 2;
u8 vm_faults;
u8 oam_dirty[(VM_SPRITES + 7) / 8];
static u8 vm_scx, vm_scy, vm_wx, vm_wy, vm_lcdc_lo;
static u16 vm_lcdc;
static u16 au_hz[4]; static u8 au_vol[4], au_ctl[4], au_dirty;
static void audio_apply(u8 ch);

static const u8 c5[16] = {0, 2, 4, 6, 8, 10, 12, 14, 17, 19, 21, 23, 25, 27, 29, 31};     // 0-15 -> 0-31, rounded as vgb.h's rgb()
static u8 inv5(u8 x) { u8 k; for (k = 0; k < 16; k++) if (c5[k] == x) return k; return 0; }
static u16 pal12(u16 c) { return (u16)((inv5((c >> 10) & 31) << 8) | (inv5((c >> 5) & 31) << 4) | inv5(c & 31)); }
int vm_bgpal_get(unsigned i) { return pal12(src_bg[i & 31]); }
int vm_objpal_get(unsigned i) { return pal12(src_obj[i & 31]); }
static u16 rgb12(u16 v) { return (u16)(c5[(v >> 8) & 15] | (c5[(v >> 4) & 15] << 5) | (c5[v & 15] << 10)); }

int vm_load_seg(int id, int first) { vm_seg_first[id] = (u16)first; return 0; }
u16 vm_bgt(u16 v) { u8 s = vm_nseg; while (s--) { u16 d = v - vm_seg_first[s]; if (d < vm_segs[s].n) return vm_segs[s].bg[d]; } return 0; }
u16 vm_objt(u16 v) { u8 s = vm_nseg; while (s--) { u16 d = v - vm_seg_first[s]; if (d < vm_segs[s].n) return vm_segs[s].obj[d]; } return 0; }
u16 vm_revt(u16 g) { u8 s; for (s = 0; s < vm_nseg; s++) { u16 d = g - vm_segs[s].gb0; if (d < vm_segs[s].nrev) return vm_seg_first[s] + vm_segs[s].rev[d]; } return 0; }
static u8 blank_gb(u16 g) { return (vm_blank_bits[g >> 3] >> (g & 7)) & 1; }
int vm_clear_bg(void) { vm_gen++; if (blank_gb(vm_bgt(0))) clear_bg(); else fill_cells(0, 0, 32, 32, vm_bgt(0)); return 0; }

void vm_boot(void) {
    u8 i;
    ents_init(0, 0);
    screen_off();
    clear_maps();                                                // power-on state: every cell of both maps is tile 0 (the boot ROM leaves its logo in VRAM)
    load_tiles(vm_tile_bank, 0x4000, 0, vm_tile_count);          // (the screen stays off while init() draws: vm_boot_done() switches it on)
    {   static const u16 ramp[4] = {0x0fff, 0x0aaa, 0x0555, 0x0000};          // VLY-1's power-on palettes: a grey ramp in every palette
        for (i = 0; i < 32; i++) { vm_bgpal_set(i, ramp[i & 3]); vm_objpal_set(i, ramp[i & 3]); }
        lcd(LCD_BG);
    }
}

// ---- sprite table -> shadow OAM, once a frame, when something changed (or the crowd rule is alternating): the objects of every visible sprite in table order (lower number = in front, as VLY-1),
// 8x8 and 8x16 as one object, 16x16 as two, 32x32 as eight; objects off screen take no slot; at most 40. The runtime's sprite() allocator (3,000-5,000 cycles per moved sprite) is not used.
// When three adjacent 8-line bands hold more than 10 objects the runtime's crowd rule (ents_frame_end) draws sprites 1.. at half rate, alternating, for 12 frames: flicker instead of a fixed loss.
extern u8 ent_sc[12], ents_prev, ents_thin, ents_phase;
extern void ents_frame_end(void);
void vm_boot_done(void) { screen_on(); }
static u8 oam_n;                                         // bytes written to shadow OAM
extern u8 vm_ob_n, vm_ob_thin, vm_ob_phase, vm_ob_o; extern void vm_oam_build(void);          // vmoam.s
void vm_frame_end(void) {
    u8 s, j, any = 0;
    if (au_dirty) { for (s = 0; s < 4; s++) if (au_dirty & (1 << s)) audio_apply(s); au_dirty = 0; }
    for (j = 0; j < (VM_SPRITES + 7) / 8; j++) { any |= oam_dirty[j]; oam_dirty[j] = 0; }
#ifdef VM_DIRECT
    return;
#endif
    if (!any && !ents_thin) return;
    vm_ob_n = VM_SPRITES; vm_ob_thin = ents_thin; vm_ob_phase = ents_phase;
    vm_oam_build();
    oam_n = vm_ob_o;
    if (ents_prev > oam_n) { u8 k; for (k = oam_n; k < ents_prev; k += 4) *(volatile u8 *)(0xC000 + k) = 0; }
    ents_prev = oam_n; ent_sc[5] = oam_n;
    ents_frame_end();
}
#ifdef VM_SPR
extern int vm_spr_n, vm_spr_prev; extern u8 vm_spr_ready;
int vm_spr_end(void) {
#ifdef VM_DIRECT
    oam_n = vm_ob_o;                                         // the objects of this frame are in shadow OAM already: clear what the last frame had beyond them and apply the crowd rule
    if (ents_prev > oam_n) { u8 k; for (k = oam_n; k < ents_prev; k += 4) *(volatile u8 *)(0xC000 + k) = 0; }
    ents_prev = oam_n; ent_sc[5] = oam_n;
    ents_frame_end();
#else
    int top = vm_spr_prev, i;
    if (!vm_spr_ready) { top = 64; vm_spr_ready = 1; }
    for (i = vm_spr_n; i < top; i++) vm_hide(i);
    vm_spr_prev = vm_spr_n;
#endif
    return 0;
}
#endif
// ---- maps
extern u8 sh_lo[], sh_at[];                              // the runtime's shadow of the maps: an unchanged cell is recognised here, without the call into the runtime
static void cell_set(u8 win, unsigned off, int v) {
    u8 c = (u8)((off >> 1) & 31), r = (u8)((off >> 6) & 31);
    u16 t = vm_bgt((u16)v & 0x1FF) | ((u16)v & 0xFE00);
    u8 attr = ((t >> 12) & 7) | ((t >> 5) & 0x68) | ((t >> 2) & 0x80);
    unsigned i = ((unsigned)r << 5) + c;
    if (win) { if (r >= VGB_WIN_ROWS) return; i += 1024; }
    if (sh_lo[i] == (u8)t && sh_at[i] == attr) return;
    vm_cell_changes++;
    if (win) set_wcell(c, r, t); else set_cell(c, r, t);
}
int vm_bg_set(unsigned off, int v) { cell_set(0, off, v); return v; }
int vm_win_set(unsigned off, int v) { cell_set(1, off, v); return v; }
// std set_cell / fill_cells: the address arithmetic of poke(BG_MAP + ((row << 5) + col) * 2, v)
int vm_set_cell(int col, int row, int v) { unsigned off = (unsigned)((((unsigned)row << 5) + (unsigned)col) << 1); if (off < 2048u) cell_set(0, off, v); else vm_poke(A_BGMAP + off, v); return 0; }
int vm_fill_cells(int col, int row, int w, int h, int v) {
    int y, x;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) vm_set_cell(col + x, row + y, v);
    return 0;
}
static int cell_get(u8 win, unsigned off) {
    u8 c = (u8)((off >> 1) & 31), r = (u8)((off >> 6) & 31);
    u16 g; if (win) { vm_faults++; return 0; }      /* the runtime keeps no readable copy of the window map */
    g = get_cell(c, r);
    return (int)(vm_revt(g & 0x1FF) | (g & 0xFE00));
}
int vm_bg_get(unsigned off) { return cell_get(0, off); }
int vm_win_get(unsigned off) { return cell_get(1, off); }

// std text(): put_text(map, col, row, s) of stdlib.js with its two globals passed in
int vm_put_text(int map, int col, int row, int s, int font_base, int text_pal) {
    unsigned start = (unsigned)map + (((unsigned)(row << 5) + (unsigned)col) << 1), a = start;
    unsigned p = (unsigned)s;
    int c = vm_peek8(p);
    while (c != 0) {
        if (c == 10) { start += 64; a = start; }
        else {
            if (c >= 32 && c <= 126) { int v = (c - 32) + font_base + (text_pal << 12); if (map == (int)A_BGMAP) cell_set(0, a - A_BGMAP, v); else if (map == (int)A_WINMAP) cell_set(1, a - A_WINMAP, v); else vm_poke(a, v); }
            a += 2;
        }
        p++; c = vm_peek8(p);
    }
    return 0;
}

// ---- palettes (VLY-1 words are RGB444)
int vm_bgpal_set(unsigned i, int v) { u16 c; c = rgb12((u16)v); bg_pals(&c, (u8)(i & 31), 1); return v; }
int vm_objpal_set(unsigned i, int v) { u16 c; c = rgb12((u16)v); obj_pals(&c, (u8)(i & 31), 1); return v; }

// ---- audio channels as memory: hz word, volume byte, control byte (bit 7 = sounding, low bits duty)
static void audio_apply(u8 ch) {
    if (au_ctl[ch] & 0x80) tone(ch, au_hz[ch], au_vol[ch], au_ctl[ch] & 3); else tone_off(ch);
}

int vm_tone(int ch, int hz, int vol, int duty) {         // std tone(): the three pokes of the channel's registers, kept and applied once a frame
    u8 c = (u8)ch;
    if (ch < 0 || ch > 3) { unsigned a = A_AUDIO + ((unsigned)ch << 2); vm_poke(a, hz); vm_poke8(a + 2, vol); vm_poke8(a + 3, 0x80 | duty); return 0; }
    au_hz[c] = (u16)hz; au_vol[c] = (u8)vol; au_ctl[c] = (u8)(0x80 | duty); au_dirty |= (u8)(1 << c);
    return 0;
}
int vm_tone_off(int ch) {
    u8 c = (u8)ch;
    if (ch < 0 || ch > 3) { vm_poke8(A_AUDIO + ((unsigned)ch << 2) + 3, 0); return 0; }
    au_ctl[c] = 0; au_dirty |= (u8)(1 << c);
    return 0;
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
    if (a >= A_OAM && a < A_OAM + VM_SPRITES * 8u) { u16 w = vm_oam_w[(a - A_OAM) >> 1]; return (a & 1) ? (w >> 8) : (w & 255); }
    if (a >= A_BGPAL && a < A_BGPAL + 64u) { u16 w = vm_bgpal_get((a - A_BGPAL) >> 1); return (a & 1) ? (w >> 8) : (w & 255); }
    if (a >= A_OBJPAL && a < A_OBJPAL + 64u) { u16 w = vm_objpal_get((a - A_OBJPAL) >> 1); return (a & 1) ? (w >> 8) : (w & 255); }
    if (a >= A_BGMAP && a < A_BGMAP + 2048u) { int w = vm_bg_get(a - A_BGMAP); return (a & 1) ? (w >> 8) & 255 : w & 255; }
    if (a >= A_WINMAP && a < A_WINMAP + 2048u) { int w = vm_win_get(a - A_WINMAP); return (a & 1) ? (w >> 8) & 255 : w & 255; }
    if (a >= A_AUDIO && a < A_AUDIO + 16u) { u8 ch = (u8)((a - A_AUDIO) >> 2), k = (u8)((a - A_AUDIO) & 3); return k == 0 ? au_hz[ch] & 255 : k == 1 ? au_hz[ch] >> 8 : k == 2 ? au_vol[ch] : au_ctl[ch]; }
    if (a >= A_LCDC && a < A_LCDC + 0x50u) return reg_get8(a);
    return 0;
}
int vm_peek(unsigned a) {
    if (a >= 0xC000u && a < 0xE000u) return *(const volatile u8 *)a | (*(const volatile u8 *)(a + 1) << 8);
    if (a >= A_OAM && a < A_OAM + VM_SPRITES * 8u) return vm_oam_w[(a - A_OAM) >> 1];
    if (a >= A_BGMAP && a < A_BGMAP + 2048u) return vm_bg_get(a - A_BGMAP);
    if (a >= A_WINMAP && a < A_WINMAP + 2048u) return vm_win_get(a - A_WINMAP);
    if (a >= A_BGPAL && a < A_BGPAL + 64u) return vm_bgpal_get((a - A_BGPAL) >> 1);
    if (a >= A_OBJPAL && a < A_OBJPAL + 64u) return vm_objpal_get((a - A_OBJPAL) >> 1);
    if (a >= A_SAVE && a < A_SAVE + 1024u) return save_get(a - A_SAVE);
    return vm_peek8(a) | (vm_peek8(a + 1) << 8);
}
int vm_poke8(unsigned a, int v) {
    u8 b = (u8)v;
    if (a >= 0xC000u && a < 0xE000u) { *(volatile u8 *)a = b; return v; }
    if (a >= A_SAVE && a < A_SAVE + 1024u) { save_set8(a - A_SAVE, b); return v; }
    if (a >= A_OAM && a < A_OAM + VM_SPRITES * 8u) { unsigned i = (a - A_OAM) >> 1; u16 w = vm_oam_w[i]; vm_oam_set(i, (a & 1) ? ((w & 255) | ((u16)b << 8)) : ((w & 0xFF00) | b)); return v; }
    if (a >= A_BGPAL && a < A_BGPAL + 64u) { unsigned i = (a - A_BGPAL) >> 1; u16 w = vm_bgpal_get(i); vm_bgpal_set(i, (a & 1) ? ((w & 255) | ((u16)b << 8)) : ((w & 0xFF00) | b)); return v; }
    if (a >= A_OBJPAL && a < A_OBJPAL + 64u) { unsigned i = (a - A_OBJPAL) >> 1; u16 w = vm_objpal_get(i); vm_objpal_set(i, (a & 1) ? ((w & 255) | ((u16)b << 8)) : ((w & 0xFF00) | b)); return v; }
    if (a >= A_BGMAP && a < A_BGMAP + 2048u) { unsigned o = (a - A_BGMAP) & ~1u; int w = vm_bg_get(o); vm_bg_set(o, (a & 1) ? ((w & 255) | (b << 8)) : ((w & 0xFF00) | b)); return v; }
    if (a >= A_WINMAP && a < A_WINMAP + 2048u) { unsigned o = (a - A_WINMAP) & ~1u; int w = vm_win_get(o); vm_win_set(o, (a & 1) ? ((w & 255) | (b << 8)) : ((w & 0xFF00) | b)); return v; }
    if (a >= A_AUDIO && a < A_AUDIO + 16u) {
        u8 ch = (u8)((a - A_AUDIO) >> 2), k = (u8)((a - A_AUDIO) & 3);
        if (k == 0) { au_hz[ch] = (au_hz[ch] & 0xFF00) | b; } else if (k == 1) { au_hz[ch] = (au_hz[ch] & 255) | ((u16)b << 8); } else if (k == 2) { au_vol[ch] = b; } else { au_ctl[ch] = b; }
        if (k >= 2 || au_ctl[ch] & 0x80) au_dirty |= (u8)(1 << ch);       // applied once per frame with the final values (tone() is three pokes)
        return v;
    }
    if (a >= A_LCDC && a < A_LCDC + 0x50u) { reg_set8(a, b); return v; }
    if (a >= A_TILES && a < A_TILES + 0x2000u) vm_faults++;      // tile RAM is loaded by load_tiles() / load_font() at build time; a runtime write is not supported
    return v;
}
int vm_poke(unsigned a, int v) {
    if (a >= 0xC000u && a < 0xE000u) { *(volatile u8 *)a = (u8)v; *(volatile u8 *)(a + 1) = (u8)(v >> 8); return v; }
    if (a >= A_OAM && a < A_OAM + VM_SPRITES * 8u) return vm_oam_set((a - A_OAM) >> 1, v);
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
    vm_gen++;
    if (d >= A_BGMAP && d + k <= A_BGMAP + 2048u && !(d & 1) && !(k & 1)) { unsigned o = d - A_BGMAP; int w = (v & 255) | ((v & 255) << 8); for (k >>= 1; k; k--, o += 2) vm_bg_set(o, w); return 0; }
    if (d >= A_WINMAP && d + k <= A_WINMAP + 2048u && !(d & 1) && !(k & 1)) { unsigned o = d - A_WINMAP; int w = (v & 255) | ((v & 255) << 8); for (k >>= 1; k; k--, o += 2) vm_win_set(o, w); return 0; }
    while (k--) vm_poke8(d++, v);
    return 0;
}
int vm_select_bank(int b) { vm_bank = (u8)b; return 0; }


