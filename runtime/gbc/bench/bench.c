// bench.c: micro-benchmarks for the runtime's calls. The test harness (bench.py) writes `bench_id` into WRAM; each frame the game runs the chosen operation
// K times and the runtime's own frame counter (vgb_lines: lines of 154 a frame, 456 clock cycles a line) says how long the frame took.
#include "vgb.h"
volatile u8 bench_id;
#define K 40
extern u8 spr[]; extern const void *eb_s; extern u8 eb_slot; extern void emit_dispatch(void);
static void nop_f(void) {}
static void ops(u8 id) {
    u8 k, i; static u8 phase; u16 v;
    phase++;
    switch (id) {
    case 1: for (k = 0; k < K; k++) ; break;                                                                                 // the loop alone
    case 2: for (k = 0; k < 8; k++) sprite(k, 20 + 8 * k, 8 + 17 * k, 2, SPR_16X16); break;                                      // 8 sprites of 16x16 on different rows, unchanged after the first frame
    case 3: for (k = 0; k < 8; k++) sprite(k, 20 + 8 * k + (phase & 7), 8 + 17 * k, 2, SPR_16X16); break;                     // the same, moved in x every frame
    case 4: for (k = 0; k < 8; k++) sprite(k, 20 + 8 * k, 8 + 17 * k + (phase & 3), 2, SPR_16X16); break;                     // moved in y (a band changes now and then: the general path)
    case 5: for (k = 0; k < 8; k++) sprite(k, 8 * k + (phase & 7), 8 + 17 * k, 2, SPR_8X8); break;                            // 8 sprites of 8x8 moved in x
    case 6: for (k = 0; k < 4; k++) sprite(k, 20 + 40 * k, 40 + (phase & 31), 2, SPR_32X32); break;                           // four 32x32 sprites, moving in y (always the general path)
    case 7: for (k = 0; k < K; k++) set_cellp(k & 31, 3, 1 + (phase & 1), 0); break;                                          // cells that change every call (queued for VBlank)
    case 8: for (k = 0; k < K; k++) set_cellp(k & 31, 3, 1, 0); break;                                                        // cells that do not change
    case 9: put_text(0, 5, "HELLO WORLD 12345678"); put_text(0, 6, (phase & 1) ? "HELLO WORLD 12345678" : "WORLD HELLO 87654321"); break;      // 20 characters, half of them change
    case 10: print_u(2, 8, phase * 37u); break;
    case 11: for (k = 0; k < 8; k++) tone(0, 440 + k * 10, 8, 2); break;                                                       // 8 tone() calls: new pitch each (a pulse note continues)
    case 12: for (k = 0; k < 10; k++) { v = rand16(); } (void)v; break;
    case 13: for (k = 0; k < 20; k++) fill_cells(0, 10 + (k & 3), 20, 1, (phase & 1) ? 1 : 2); break;                          // fill a 20x1 row 20 times (cells change every other call)
    case 14: fade_set(4 - (phase & 1)); break;                                                                                  // a whole-screen fade step (rescale 64 colours)
    case 15: for (k = 0; k < 20; k++) { i = btn(BTN_A); (void)i; } break;
    case 16: for (k = 0; k < 8; k++) { sprite(k, 8 + 17 * k, 60, 2, SPR_16X16); } if (phase & 1) hide_sprite(3); break;          // layout changes: a sprite appears and disappears
    case 17: for (k = 0; k < 25; k++) sprite(k, (k % 5) * 30, 2 + (k / 5) * 28, 100, SPR_16X16); break;                       // 25 sprites of 16x16 spread out (50 objects: only 40 fit: rotation every frame)
    case 18: for (k = 0; k < 20; k++) sprite(k, (k & 3) * 36, 2 + (k >> 2) * 28, 100, SPR_16X16); break;                       // 20 sprites of 16x16 spread out (40 objects, no rotation)
    case 19: sprite_fixed(25); for (k = 0; k < 25; k++) sprite(k, (k % 5) * 30, 2 + (k / 5) * 28, 100, SPR_16X16); break;       // the same, all fixed (no rotation, but the layout is rebuilt every frame: crowded)
    case 20: sprite(0, 40, 40, 2, SPR_16X16); for (k = 0; k < 20; k++) { eb_s = spr; eb_slot = k + 2; emit_dispatch(); } break;     // emit_dispatch alone, 16x16, x20
    case 21: sprite_fixed(1 + (phase & 1)); for (k = 0; k < 20; k++) sprite(k, (k & 3) * 36, 2 + (k >> 2) * 28, 100, SPR_16X16); break;   // 20 sprites, layout rebuilt every frame (no crowding)
    case 22: for (k = 0; k < K; k++) nop_f(); break;                                                                          // 40 plain calls of an empty function
    case 23: for (k = 0; k < K; k++) bank_call(1, nop_f); break;                                                              // 40 calls through the banking trampoline
    default: break;
    }
}
void game_init(void) {
    u8 i;
    screen_off();
    clear_maps();
    for (i = 0; i < 16; i++) { u16 c[4]; c[0] = 0; c[1] = rgb(15, 0, 0); c[2] = rgb(0, 15, 0); c[3] = rgb(15, 15, 15); bg_pals(c, 0, 4); obj_pals(c, 0, 4); }
    lcd(LCD_BG | LCD_OBJ);
    screen_on();
}
void game_frame(void) { ops(bench_id); }
