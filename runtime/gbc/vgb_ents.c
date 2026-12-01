// vgb_ents.c: data and the per-frame bookkeeping of the entity-list OAM builder (the loop itself is assembly: vgb_ents.s).
//
// The sprite allocator in vgb_spr.c implements VLY-1's `sprite(i, ...)` faithfully and so costs 1,100-5,000 cycles a call. A game that keeps its things in
// arrays of fixed-size records (bullets, enemies, items ...) can instead hand the runtime those arrays: ents_build() walks every list in priority order once a
// frame and writes the objects of every record whose `on` byte is not zero, straight into shadow OAM: no allocation, no re-pack, exact priority (the order of the
// lists, then of the records), objects off screen skipped, at most 40 objects (the lowest priority ones are dropped). It also counts objects per band of 8 lines;
// when some three adjacent bands hold more than 10 objects (so a scanline could), the lists marked THIN are drawn at half rate, alternating halves each frame,
// for a few frames: flicker instead of the hardware always dropping the same sprites.
// A record starts with the 6-byte header { u8 on, tile, attr, fl, xb, yb; } (on = 0: not drawn; attr = the Game Boy attribute byte: palette | 0x20 flip X | 0x80 behind
// background; fl bit 0: 16x16, two objects (an 8x8 sprite needs a blank tile after `tile`; tiles at most 253); fl bit 1: skip this record; xb, yb = pixel x, y + 64 as a byte, 0 or 255
// when far off screen: the game keeps them up to date wherever it moves a thing, so the builder does no arithmetic on positions); the rest of the record is the game's.
#include "vgb.h"

u8 ents_thin, ents_phase;                 // set by ents_frame_end(): draw the THIN lists at half rate, and which half
u8 ent_sc[12];                            // scratch of the assembly
u8 ent_max3;                              // the most objects in three adjacent bands, last build
u8 ents_prev;                             // OAM bytes used by the previous build
u8 vgb_ent_used;                          // objects written by the last build
u16 vgb_ent_thin_frames;                  // frames drawn at half rate
static u8 hold;
const EntList *ents_tab; u8 ents_nl;

void ents_init(const EntList *lists, u8 n) { ents_tab = lists; ents_nl = n; ents_thin = 0; ents_phase = 0; hold = 0; ents_prev = 0; }
extern void ents_crowd(void);
void ents_frame_end(void) {                // call after ents_build()
    vgb_ent_used = ent_sc[5] >> 2;
    ents_crowd();
    if (ent_max3 > 10) hold = 12;
    if (hold) { hold--; ents_thin = 1; ents_phase ^= 1; vgb_ent_thin_frames++; } else ents_thin = 0;
}
