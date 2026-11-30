// vgb_spr.c: VLY-1's 64 sprites (8x8, 8x16, 16x16, 32x32) on the Game Boy's 40 objects of 8x16, with an allocator and flicker rotation.
//
// sprite() records the sprite and keeps two running totals for the whole set: how many objects touch each band of 8 scanlines (an object is 16 lines
// tall, so a band count bounds any line in it) and how many objects the set needs. Then:
//   * a sprite that only moved or changed tile keeps its objects: they are rewritten in place at once (cheap, no allocation);
//   * a sprite that appears (or comes on screen, or changes size) takes the first free run of objects (no other sprite moves); one that disappears frees its objects
//     (y = 0). So the objects of the sprites that are on screen are in the order they arrived, not in sprite-number order, until the next full layout;
//   * a full layout (sprite_flush(), called by the library after game_frame()) gives every visible sprite its objects again in sprite order (lower index = in front, as in VLY-1);
//     it happens when there is no free run left, when the set is crowded (below), when crowding ends, and after sprite_fixed() or hide_all_sprites();
//   * when some band has more than 10 objects, or the set needs more than 40, the frame is "crowded": the flush rotates the order of the sprites after the
//     first `sprite_fixed()` ones by one more place every frame, so the hardware (which keeps the first 10 objects of a line in OAM order and the first 40
//     in all) drops a different sprite each frame instead of always the last ones: flicker, not disappearance.
// A sprite with only some objects on screen keeps all its objects (the ones off screen are hidden with y = 0), so slots stay stable.
#include "vgb.h"

typedef struct { i16 x, y; u16 tile; u8 attr, st, b0, b1, cols, objs, slot, pad[3]; } Spr;     // 16 bytes, so spr[i] is a shift, not a multiply. st: 0 hidden, 1 shown (has objects), 2 set but wholly off screen
Spr spr[64];
u8 spr_band[19];                      // objects touching each band of 8 scanlines (vgb_spr_a.s updates it too)
#define band spr_band
static u8 total_objs, hi_n, layout_dirty, fixed_n = 1, rot;
static u8 occ[40];                    // 1 where an object is in use
u8 spr_moved;                         // (read by the assembly fast path in vgb_spr_a.s)
#define moved spr_moved
u8 vgb_obj_used, vgb_obj_dropped, vgb_flicker, vgb_line_peak, vgb_peak_objs;
u16 vgb_flicker_frames;

void spr_init(void) { u8 i; for (i = 0; i < 40; i++) OAM_SHADOW[i].y = 0; vgb_obj_used = 0; }
void sprite_fixed(u8 n) { fixed_n = n; layout_dirty = 1; }

static const u8 sz_w[4] = {8, 8, 16, 32};
static const u8 sz_h[4] = {16, 16, 16, 32};          // an 8x8 sprite is an 8x16 object: it occupies 16 lines
static const u8 sz_cols[4] = {1, 1, 2, 4};
static const u8 sz_objs[4] = {1, 1, 2, 8};

// scratch of the assembly (vgb_spr_a.s): the arguments of the sprite() call being looked at, the sprite being written, the pointer to its objects
u8 spr_n_same, spr_n_fast, spr_n_slow;      // calls answered: nothing changed / moved in place / by the general C path (counters, wrap at 256)
u8 spr_sa[9], spr_eo[8], spr_ep[2], spr_sp[2];
const Spr *eb_s; u8 eb_slot;
extern void emit_dispatch(void);               // writes the objects of *eb_s at OAM slot eb_slot: sizes 8x8, 8x16, 16x16 in assembly, 32x32 through emit32()
static void obj_put(Obj *o, i16 x, i16 y, u16 tile, u8 attr) {
    if ((u16)(x + 7) >= 167 || (u16)(y + 15) >= 159) { o->y = 0; return; }          // x in -7..159 and y in -15..143 (one unsigned compare each)
    o->y = (u8)(y + 16); o->x = (u8)(x + 8); o->tile = (u8)tile;
    o->attr = attr | ((u8)(tile >> 8) << 3);
}
void emit32(void) {                              // 32x32: four columns, two 8x16 objects each; the attribute is already in the Game Boy's bit order in spr_eo[6]
    const Spr *s = eb_s; Obj *o = &OAM_SHADOW[eb_slot];
    u8 a = s->attr, fx = (a & 0x10), fy = (a & 0x20), base = (a & 7) | ((a & 8) << 4) | (fx << 1) | (fy << 1), c, r;
    i16 x = s->x, y = s->y; u16 t = s->tile;
    for (c = 0; c < 4; c++) for (r = 0; r < 2; r++)
        obj_put(o++, x + (c << 3), y + (r << 4), t + (u16)((fx ? 3 - c : c) << 2) + (u16)((fy ? 1 - r : r) << 1), base);
}
static void emit_at(const Spr *s, u8 slot) { eb_s = s; eb_slot = slot; emit_dispatch(); }
static u8 slot_alloc(u8 n) {           // first free run of n objects, or 255
    u8 i, j;
    for (i = 0; i + n <= 40; i++) {
        if (occ[i]) continue;
        for (j = 1; j < n && !occ[i + j]; j++) ;
        if (j == n) { for (j = 0; j < n; j++) occ[i + j] = 1; return i; }
    }
    return 255;
}
static void slot_free(const Spr *s) {
    u8 j;
    if (s->slot == 255) return;
    for (j = 0; j < s->objs; j++) { occ[s->slot + j] = 0; OAM_SHADOW[s->slot + j].y = 0; }
}
static void band_add(const Spr *s) { u8 b, c = s->cols; for (b = s->b0; b <= s->b1; b++) band[b] += c; }
static void band_sub(const Spr *s) { u8 b, c = s->cols; for (b = s->b0; b <= s->b1; b++) band[b] -= c; }
void sprite_slow(u8 i, i16 x, i16 y, u16 tile, u8 attr) {     // the general case; sprite() in vgb_spr_a.s answers the common ones (unchanged, or only moved) itself
    Spr *s = &spr[i & 63];
    u8 old_st = s->st, old_objs = s->objs, sz = (attr >> 6) & 3, w = sz_w[sz], h = sz_h[sz], vis, nb0 = 0, nb1 = 0;
    i16 y1;
    if (old_st && s->x == x && s->y == y && s->tile == tile && s->attr == attr) return;
    vis = (u16)(x + w - 1) < 159u + w && (u16)(y + h - 1) < 143u + h;          // not wholly off screen
    if (vis) {
        nb0 = y < 0 ? 0 : (u8)y >> 3;
        y1 = y + h - 1; if (y1 > 143) y1 = 143;
        nb1 = (u8)y1 >> 3;
    }
    if (old_st == 1 && vis && !((s->attr ^ attr) & 0xC0) && nb0 == s->b0 && nb1 == s->b1) {      // same size, same bands, still on screen: just new x, y, tile
        s->x = x; s->y = y; s->tile = tile; s->attr = attr; moved = 1;
        if (!vgb_flicker && s->slot != 255) emit_at(s, s->slot);
        return;
    }
    if (old_st == 1) { band_sub(s); total_objs -= old_objs; }
    if (old_st == 1 && (!vis || sz_objs[sz] != old_objs)) slot_free(s);               // its objects go (it left the screen, or changed size)
    s->x = x; s->y = y; s->tile = tile; s->attr = attr;
    s->objs = sz_objs[sz]; s->cols = sz_cols[sz];
    if (!vis) s->st = 2;
    else { s->st = 1; s->b0 = nb0; s->b1 = nb1; band_add(s); total_objs += s->objs; }
    if ((i & 63) >= hi_n) hi_n = (i & 63) + 1;
    if (s->st == 1 && (old_st != 1 || s->objs != old_objs)) {                          // new on screen: first free run of objects, nothing else moves
        s->slot = slot_alloc(s->objs);
        if (s->slot == 255) layout_dirty = 1; else if (!vgb_flicker) emit_at(s, s->slot);
        moved = 1;
    } else if (s->st == 1) { moved = 1; if (!vgb_flicker && s->slot != 255) emit_at(s, s->slot); }          // same objects, new place: rewrite them in place
}
void move_sprite(u8 i, i16 x, i16 y) { Spr *s = &spr[i & 63]; if (s->st) sprite(i, x, y, s->tile, s->attr); }
void hide_sprite(u8 i) {
    Spr *s = &spr[i & 63];
    if (!s->st) return;
    if (s->st == 1) { band_sub(s); total_objs -= s->objs; slot_free(s); moved = 1; }
    s->st = 0;
}
void hide_all_sprites(void) { u8 i; for (i = 0; i < hi_n; i++) spr[i].st = 0; for (i = 0; i < 19; i++) band[i] = 0; for (i = 0; i < 40; i++) { occ[i] = 0; OAM_SHADOW[i].y = 0; } total_objs = 0; vgb_obj_used = 0; }

void sprite_flush(void) {
    u8 i, j, k, n, cnt = 0, peak = 0, crowded, nfix = 0, rest, start; Spr *s;
    u8 order[64];
    if (!layout_dirty && !moved && !vgb_flicker) return;
    moved = 0;
    for (i = 0; i < 18; i++) if (band[i] > peak) peak = band[i];
    vgb_line_peak = peak;
    crowded = peak > 10 || total_objs > 40;
    if (!layout_dirty && !crowded && !vgb_flicker) {             // the in-place rewrites were all there was to do
        for (k = 0, n = 0; k < 40; k++) n += occ[k];
        vgb_obj_used = n; if (n > vgb_peak_objs) vgb_peak_objs = n;
        return;
    }
    layout_dirty = 0;
    for (i = 0, s = spr; i < hi_n; i++, s++) if (s->st == 1) order[cnt++] = i;
    while (nfix < cnt && order[nfix] < fixed_n) nfix++;          // the sprites that keep their place
    rest = cnt - nfix;
    if (crowded && rest > 1) { start = rot % rest; rot = start + 1; } else { start = 0; rot = 0; }
    vgb_flicker = crowded && rest > 1;
    if (vgb_flicker) vgb_flicker_frames++;
    vgb_obj_dropped = 0; n = 0;
    for (k = 0; k < 40; k++) occ[k] = 0;
    for (k = 0; k < cnt; k++) {                                  // fixed ones first, then the rest from `start`
        if (k < nfix) i = order[k]; else { i = start + (k - nfix); if (i >= rest) i -= rest; i = order[nfix + i]; }
        s = &spr[i];
        if (n + s->objs <= 40) { s->slot = n; emit_at(s, n); for (j = 0; j < s->objs; j++) occ[n + j] = 1; n += s->objs; }
        else { s->slot = 255; vgb_obj_dropped += s->objs; }
    }
    for (k = n; k < 40; k++) OAM_SHADOW[k].y = 0;
    vgb_obj_used = n;
    if (n > vgb_peak_objs) vgb_peak_objs = n;
}
