// randtest.c: VLY-1's random generator in the runtime (vgb_srand / vgb_rnd / vgb_rand / vgb_mod8), 60 frames of 40 draws of each kind, checksummed. test/gbc-runtime.test.js
// runs the same loops as a VLY program on the VLY-1 machine and compares the checksums (bit exact).
#include "vgb.h"
u16 i, fr, ca, cb, cc, cd, done;
void game_init(void) { lcd(LCD_BG); screen_on(); }
void game_frame(void) {
    u8 k;
    if (done) return;
    if (fr == 0) vgb_srand(7, 99);
    for (k = 0; k < 40; k++) { ca = ca * 31 + vgb_rnd(); cb = cb * 31 + vgb_rand((u8)(i % 250 + 1)); cc = cc * 31 + vgb_mod8(ca + i * 977, (u8)(i % 253 + 2)); i++; }
    fr++;
    if (fr == 60) { vgb_srand(0, 0); cd = vgb_rnd(); cd = cd * 31 + vgb_rnd(); vgb_srand(0x1234, 0xFFFF); cd = cd * 31 + vgb_rnd(); done = 1; }
}
