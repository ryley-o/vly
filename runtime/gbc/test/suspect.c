// suspect.c: a ROM that breaks the game_init rules on purpose, for the test of `vly port diff`'s suspects (test/gbc-runtime.test.js): a map cell written straight to video memory (the
// runtime's shadow never saw it: what the boot logo looks like) and a cell that shows a tile nobody loaded (what a dropped load_tiles looks like).
#include "vgb.h"
void game_init(void) {
    screen_off();
    *(volatile u8 *)(0x9800 + 9 * 32 + 9) = 5;        // not through set_cell
    set_cell(3, 3, 40);                                // tile 40 is never loaded
    lcd(LCD_BG); screen_on();
}
void game_frame(void) {}
