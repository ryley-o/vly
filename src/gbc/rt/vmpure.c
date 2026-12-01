// vmpure.c: the arithmetic of the VLY language that C does not give (exactly VLY-1's), in bank 0: no calls into the runtime, so it needs no bank gate. Each function is compiled in only if the program uses it (VM_*).
#include "vgbvm.h"
u16 vm_oam_w[256];
extern u8 oam_dirty[8];
// ---- the VM sprite table: plain memory writes plus a dirty bit, no calls into the runtime (so no bank gate)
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

int vm_oam_set(unsigned i, int v) {                   // i: word index into the sprite table
    if (vm_oam_w[i] != (u16)v) { vm_oam_w[i] = (u16)v; oam_dirty[i >> 5] |= 1 << ((i >> 2) & 7); }
    return v;
}

// ---- numbers (exactly VLY-1's)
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
