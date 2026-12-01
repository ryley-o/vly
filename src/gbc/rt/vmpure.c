// vmpure.c: the arithmetic of the VLY language that C does not give (exactly VLY-1's), in bank 0: no calls into the runtime, so it needs no bank gate. Each function is compiled in only if the program uses it (VM_*).
#include "vgbvm.h"
u16 vm_oam_w[VM_SPRITES * 4];
u16 vm_gen;
u16 vm_oam_changes, vm_cell_changes, vm_cache_bad, vm_cache_last, vm_oam_drop;      // vm_oam_drop: sprite() calls for a slot beyond the table (the "sprites" hint is too small)
// ---- the VM sprite table: plain memory writes plus a dirty bit, no calls into the runtime (so no bank gate)
int vm_sprite(int i, int x, int y, int t, int a) {
    u8 s = (u8)i & 63; u16 *o = &vm_oam_w[s * 4]; if (s >= VM_SPRITES) { vm_oam_drop++; return 0; }
    if (o[0] != (u16)x || o[1] != (u16)y || o[2] != (u16)t || o[3] != (u16)a) { o[0] = (u16)x; o[1] = (u16)y; o[2] = (u16)t; o[3] = (u16)a; oam_dirty[s >> 3] |= 1 << (s & 7); vm_oam_changes++; }
    return 0;
}
int vm_msprite(int i, int x, int y) {
    u8 s = (u8)i & 63; u16 *o = &vm_oam_w[s * 4]; if (s >= VM_SPRITES) return 0;
    if (o[0] != (u16)x || o[1] != (u16)y) { o[0] = (u16)x; o[1] = (u16)y; oam_dirty[s >> 3] |= 1 << (s & 7); vm_oam_changes++; }
    return 0;
}
int vm_hide(int i) { u8 s = (u8)i & 63; u16 *o = &vm_oam_w[s * 4]; if (s >= VM_SPRITES) return 0; if (o[1] != 0x7FFF) { o[1] = 0x7FFF; oam_dirty[s >> 3] |= 1 << (s & 7); vm_oam_changes++; } return 0; }
#ifdef VM_DIRECT
extern u8 vm_ob_o, ents_prev;
int vm_hide_all(void) { u8 i; vm_gen++; for (i = 0; i < 160; i++) *(volatile u8 *)(0xC000 + i) = 0; vm_ob_o = 0; ents_prev = 0; return 0; }          // direct mode: the shadow OAM is the only copy
#else
int vm_hide_all(void) { u8 i; vm_gen++; for (i = 0; i < VM_SPRITES; i++) vm_hide(i); return 0; }
#endif

int vm_oam_set(unsigned i, int v) {
    if (i >= VM_SPRITES * 4u) return v;                   // i: word index into the sprite table
    if (vm_oam_w[i] != (u16)v) { vm_oam_w[i] = (u16)v; oam_dirty[i >> 5] |= 1 << ((i >> 2) & 7); vm_oam_changes++; }
    return v;
}

// ---- numbers (exactly VLY-1's)
int vm_spr_n, vm_spr_prev; u8 vm_spr_ready;
#ifdef VM_SPR
// std/sprites (spr_begin / spr / spr_end / spr_used) with their state here, called without a bank gate. VM_DIRECT (a program that uses only these, no sprite() / hide_sprite() / OAM pokes):
// no table, each spr() becomes its objects in shadow OAM at once (vmoam.s); spr_end() (vgbvm.c) closes the frame.
#ifdef VM_DIRECT
extern void vm_dspr_begin(void); extern void vm_dspr(void); extern int vm_sx, vm_sy, vm_st, vm_sa; extern u8 ents_thin, ents_phase;
int vm_spr_begin(int first) { vm_spr_n = first; vm_dspr_begin(); return 0; }
int vm_spr(int x, int y, int t, int a) {
    int s;
    if (vm_spr_n >= 64) return -1;
    s = vm_spr_n; vm_spr_n++;
    if (ents_thin && s >= 1 && (u8)((s - 1) & 1) != ents_phase) return s;       // the crowd rule: half of the sprites each frame
    vm_sx = x; vm_sy = y; vm_st = t; vm_sa = a;
    vm_dspr();
    return s;
}
#else
int vm_spr_begin(int first) { vm_spr_n = first; return 0; }
int vm_spr(int x, int y, int t, int a) {
    u8 s; u16 *o;
    if (vm_spr_n >= 64) return -1;
    s = (u8)vm_spr_n; vm_spr_n++;
    if (s >= VM_SPRITES) { vm_oam_drop++; return s; }
    o = &vm_oam_w[s * 4];
    if (o[0] != (u16)x || o[1] != (u16)y || o[2] != (u16)t || o[3] != (u16)a) { o[0] = (u16)x; o[1] = (u16)y; o[2] = (u16)t; o[3] = (u16)a; oam_dirty[s >> 3] |= 1 << (s & 7); vm_oam_changes++; }
    return s;
}
#endif
int vm_spr_used(void) { return vm_spr_n; }
#endif
#ifdef VM_DIVK
unsigned vm_da, vm_db, vm_dr16; unsigned char vm_dk, vm_dr, vm_dc;
extern unsigned vm_div16(void);
extern unsigned vm_divk(void);
unsigned vm_udivq(unsigned a, unsigned char k) { vm_da = a; vm_dk = k; return vm_divk(); }
unsigned vm_umodq(unsigned a, unsigned char k) { vm_da = a; vm_dk = k; vm_divk(); return vm_dr; }
#endif
#ifdef VM_RND
static u32 prng = 0x9e3779b9ul;
int vm_rnd(void) { u32 x = prng; x ^= x << 13; x ^= x >> 17; x ^= x << 5; prng = x; return (int)(x >> 16); }
int vm_srand(int hi, int lo) { u32 s = ((u32)(u16)hi << 16) | (u16)lo; prng = s == 0 ? 0x9e3779b9ul : s; return 0; }
#endif
#ifdef VM_FMUL
int vm_fmul(int a, int b) { return (int)(((i32)a * (i32)b) >> 8); }
#endif
#ifdef VM_UDIV
int vm_udiv(int a, int b) { if ((u16)b == 0) return -1; vm_da = (u16)a; vm_db = (u16)b; return (int)vm_div16(); }
int vm_umod(int a, int b) { if ((u16)b == 0) return a; vm_da = (u16)a; vm_db = (u16)b; vm_div16(); return (int)vm_dr16; }
#endif
#ifdef VM_SDIV
int vm_sdiv(int a, int b) {
    u16 q; if (b == 0) return a < 0 ? 1 : -1; if (b == -1) return (int)(0u - (u16)a);
    vm_da = a < 0 ? 0u - (u16)a : (u16)a; vm_db = b < 0 ? 0u - (u16)b : (u16)b; q = vm_div16();
    return ((a < 0) != (b < 0)) ? (int)(0u - q) : (int)q;
}
int vm_smod(int a, int b) {
    if (b == 0) return a; if (b == -1) return 0;
    vm_da = a < 0 ? 0u - (u16)a : (u16)a; vm_db = b < 0 ? 0u - (u16)b : (u16)b; vm_div16();
    return a < 0 ? (int)(0u - vm_dr16) : (int)vm_dr16;
}
#endif
#ifdef VM_SHIFT
int vm_shl(int a, int b) { return (int)((u16)a << (b & 15)); }
int vm_sar(int a, int b) { return a >> (b & 15); }
int vm_shr(int a, int b) { return (int)((u16)a >> (b & 15)); }
#endif

// ---- line marks inside the frame (vm_prof[0..2]: lines since VBlank at the start of f_frame, after it, after vm_frame_end) for `vly build --target gbc` with config.prof
extern volatile u8 vgb_v0;
u16 vm_prof[4]; u16 vm_child;
u16 vm_lines_now(void) { u8 l = rLY; return (u16)(u8)(vbl_count - vgb_v0) * 154 + (l >= 144 ? l - 144 : l + 10); }
