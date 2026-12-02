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
#ifdef VM_POOL
// std/pool and std/tween (docs portable): a thing is 12 bytes { on, kind, xb, xf, yb, yf, vx, vy, a, b, c, d }, pixel position = byte - 64, sixteenths in xf / yf
int vm_pool_clear(int p, int n) { u8 *q = (u8 *)p; unsigned k = (unsigned)n * 12u; while (k--) *q++ = 0; return 0; }
int vm_pool_spawn(int p, int n, int kind, int x, int y, int vx, int vy) {
    int xb = x + 64, yb = y + 64, i; u8 *q = (u8 *)p;
    if (xb < 0 || xb > 255 || yb < 0 || yb > 255) return -1;
    for (i = 0; i < n; i++, q += 12) if (!q[0]) { q[0] = 1; q[1] = (u8)kind; q[2] = (u8)xb; q[3] = 0; q[4] = (u8)yb; q[5] = 0; q[6] = (u8)vx; q[7] = (u8)vy; q[8] = q[9] = q[10] = q[11] = 0; return i; }
    return -1;
}
int vm_pool_spawn16(int p, int n, int kind, int x16, int y16, int vx, int vy) {
    int xb = (x16 >> 4) + 64, yb = (y16 >> 4) + 64, i; u8 *q = (u8 *)p;
    if (xb < 0 || xb > 255 || yb < 0 || yb > 255) return -1;
    for (i = 0; i < n; i++, q += 12) if (!q[0]) { q[0] = 1; q[1] = (u8)kind; q[2] = (u8)xb; q[3] = (u8)(x16 & 15); q[4] = (u8)yb; q[5] = (u8)(y16 & 15); q[6] = (u8)vx; q[7] = (u8)vy; q[8] = q[9] = q[10] = q[11] = 0; return i; }
    return -1;
}
int vm_pool_kill(int p, int i) { ((u8 *)p)[(unsigned)i * 12u] = 0; return 0; }
int vm_pool_x(int p, int i) { return (int)((u8 *)p)[(unsigned)i * 12u + 2] - 64; }
int vm_pool_y(int p, int i) { return (int)((u8 *)p)[(unsigned)i * 12u + 4] - 64; }
int vm_pool_set(int p, int i, int x, int y) { u8 *q = (u8 *)p + (unsigned)i * 12u; q[2] = (u8)(x + 64); q[3] = 0; q[4] = (u8)(y + 64); q[5] = 0; return 0; }
int vm_pool_alive(int p, int n) { u8 *q = (u8 *)p; int i, c = 0; for (i = 0; i < n; i++, q += 12) if (q[0]) c++; return c; }
extern int vm_pu_p, vm_pu_n, vm_ps_p, vm_ps_n, vm_ps_xlo, vm_ps_xhi, vm_ps_ylo, vm_ps_yhi, vm_ps_left; extern void vm_pool_update_asm(void), vm_pool_scan_asm(void), vm_pool_collide_asm(void); extern int vm_pc_a, vm_pc_na, vm_pc_b, vm_pc_nb, vm_pc_kxl, vm_pc_kxh, vm_pc_kyl, vm_pc_kyh, vm_pc_res;      // vmoam.s
int vm_pool_update(int p, int n) {
    u8 *q = (u8 *)p; int i, x, y;
    if (n > 0 && n <= 255) { vm_pu_p = p; vm_pu_n = n; vm_pool_update_asm(); return 0; }
    for (i = 0; i < n; i++, q += 12) {
        if (!q[0]) continue;
        x = q[2] * 16 + q[3] + (int)(signed char)q[6];
        if (x < 0 || x > 4095) { q[0] = 0; continue; }
        q[2] = (u8)(x >> 4); q[3] = (u8)(x & 15);
        y = q[4] * 16 + q[5] + (int)(signed char)q[7];
        if (y < 0 || y > 4095) q[0] = 0; else { q[4] = (u8)(y >> 4); q[5] = (u8)(y & 15); }
    }
    return 0;
}
#ifdef VM_SPR
#ifdef VM_DIRECT
extern int vm_pd_p, vm_pd_n, vm_pd_tile, vm_pd_attr, vm_pd_k; extern void vm_pool_draw_asm(void);
int vm_pool_draw(int p, int n, int tile, int attr, int kstep) {
    if (kstep >= 0 && kstep <= 255) { vm_pd_p = p; vm_pd_n = n; vm_pd_tile = tile; vm_pd_attr = attr; vm_pd_k = kstep; vm_pool_draw_asm(); return 0; }
    { u8 *q = (u8 *)p; int i; for (i = 0; i < n; i++, q += 12) if (q[0]) vm_spr((int)q[2] - 64, (int)q[4] - 64, tile + (int)q[1] * kstep, attr); }
    return 0;
}
#else
int vm_pool_draw(int p, int n, int tile, int attr, int kstep) {
    u8 *q = (u8 *)p; int i;
    for (i = 0; i < n; i++, q += 12) if (q[0]) vm_spr((int)q[2] - 64, (int)q[4] - 64, tile + (int)q[1] * kstep, attr);
    return 0;
}
#endif
#endif
int vm_pool_overlap(int p, int n, int x, int y, int w, int h, int ew, int eh) {
    u8 *q = (u8 *)p; int i, ex, ey;
    if (n > 0 && n <= 255) {                       // the box as bounds on the biased position bytes: x < ex + ew && ex < x + w  <=>  x + 64 - ew < xb < x + 64 + w
        int xlo = x + 65 - ew, xhi = x + 63 + w, ylo = y + 65 - eh, yhi = y + 63 + h;
        if (xlo > 255 || xhi < 0 || xlo > xhi || ylo > 255 || yhi < 0 || ylo > yhi) return -1;
        vm_ps_p = p; vm_ps_n = n; vm_ps_xlo = xlo < 0 ? 0 : xlo; vm_ps_xhi = xhi > 255 ? 255 : xhi; vm_ps_ylo = ylo < 0 ? 0 : ylo; vm_ps_yhi = yhi > 255 ? 255 : yhi;
        vm_pool_scan_asm();
        return vm_ps_left ? n - vm_ps_left : -1;
    }
    for (i = 0; i < n; i++, q += 12) {
        if (!q[0]) continue;
        ex = (int)q[2] - 64; ey = (int)q[4] - 64;
        if (x < ex + ew && ex < x + w && y < ey + eh && ey < y + h) return i;
    }
    return -1;
}
int vm_pool_cull(int p, int n, int x0, int y0, int x1, int y1) {
    u8 *q = (u8 *)p; int i, x, y;
    for (i = 0; i < n; i++, q += 12) {
        if (!q[0]) continue;
        x = (int)q[2] - 64; y = (int)q[4] - 64;
        if (x < x0 || y < y0 || x > x1 || y > y1) q[0] = 0;
    }
    return 0;
}
int vm_pool_collide(int a, int na, int b, int nb, int ax, int ay, int aw, int ah, int bx, int by, int bw, int bh) {
    u8 *qa = (u8 *)a; int i, j; u8 *qb = (u8 *)b;
    int kxl = ax - bx - bw + 1, kxh = ax - bx + aw - 1, kyl = ay - by - bh + 1, kyh = ay - by + ah - 1;     // b's position byte in [a's byte + kl, a's byte + kh]
    if (na > 0 && na <= 255 && nb > 0 && nb <= 255) {
        if (kxl > kxh || kyl > kyh) return -1;
        vm_pc_a = a; vm_pc_na = na; vm_pc_b = b; vm_pc_nb = nb; vm_pc_kxl = kxl; vm_pc_kxh = kxh; vm_pc_kyl = kyl; vm_pc_kyh = kyh;
        vm_pool_collide_asm();
        return vm_pc_res;
    }
    {
        qa = (u8 *)a;
    for (i = 0; i < na; i++, qa += 12) {
        if (!qa[0]) continue;
        for (j = 0, qb = (u8 *)b; j < nb; j++, qb += 12) {
            if (!qb[0]) continue;
            if ((int)qa[2] - 64 + ax < (int)qb[2] - 64 + bx + bw && (int)qb[2] - 64 + bx < (int)qa[2] - 64 + ax + aw && (int)qa[4] - 64 + ay < (int)qb[4] - 64 + by + bh && (int)qb[4] - 64 + by < (int)qa[4] - 64 + ay + ah) return i * 256 + j;
        }
    }
    }
    return -1;
}
int vm_tween(int a, int b, int s, int k) {
    int d = b - a, acc = 0; u8 t;
    if (s < 0 || s > 255) return a + ((d * s) >> (k & 15));
    for (t = (u8)s; t; t >>= 1) { if (t & 1) acc += d; d += d; }
    return a + (acc >> (k & 15));
}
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
