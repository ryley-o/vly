// selftest.c: a tiny game that exercises the runtime's calls; selftest.test.json (run with `vly test --target gbc`) reads its variables and the shadow OAM.
// Which scenario runs is chosen by the test with "set": { "script": N } (written into WRAM before the first frame after boot).
#include "vgb.h"
volatile u8 script, go;
u8 f;
extern u16 pal_obj[32];
u8 r_seen, r_btnp_seen, r_bank_ok, r_save8; u16 r_cell, r_text, r_save16, r_rand1, r_rand2, r_get_prio, r_pal_full, r_pal_half, r_m4, r_m3, r_m2, r_m1, r_m0, r_o3;
u8 r_len, r_frames_ok, r_dropped, r_used; u16 r_font_base;
extern u16 pal_bg[32];
static void scenario(void) {
    u8 i;
    switch (script) {
    case 0:       // one of each size, one off screen
        sprite(0, 10, 20, 100, SPR_16X16);
        sprite(1, 50, 60, 10, 3 | SPR_FLIPX | SPR_8X16);
        sprite(2, 70, 90, 20, SPR_8X8 | SPR_FLIPY);
        sprite(3, 100, 40, 40, SPR_32X32);
        sprite(4, 200, 200, 60, SPR_16X16);
        break;
    case 1:       // the same, then sprite 2 is hidden: objects close up
        sprite(0, 10, 20, 100, SPR_16X16);
        sprite(1, 50, 60, 10, 3 | SPR_FLIPX | SPR_8X16);
        if (f < 3) sprite(2, 70, 90, 20, SPR_8X8 | SPR_FLIPY); else hide_sprite(2);
        sprite(3, 100, 40, 40, SPR_32X32);
        break;
    case 2:       // twelve 16x16 sprites in one row: 24 objects on the same lines -> flicker, sprite 0 stays first
        for (i = 0; i < 12; i++) sprite(i, 4 + 12 * i, 60, 100 + 4 * (i & 3), SPR_16X16);
        break;
    case 3:       // 25 sprites of 16x16 on separate rows and columns: 50 objects, 40 fit
        for (i = 0; i < 25; i++) sprite(i, (i % 5) * 30, 2 + (i / 5) * 28, 100, SPR_16X16);
        break;
    case 4:       // a sprite that moves: in place (same bands) and by a layout change (leaves the screen)
        sprite(0, 20 + (f < 30 ? f : 30), 30, 100, SPR_16X16);
        if (f == 6) sprite(1, 100, 100, 50, SPR_8X16);
        if (f >= 8) sprite(0, -20, 30, 100, SPR_16X16);
        break;
    }
}
void game_init(void) {
    u16 c[4];
    screen_off();
    clear_maps();
    load_font(200);
    r_font_base = font_base;
    set_cell(3, 4, 5 | (3 << 12) | CELL_FLIPX | CELL_PRIO);
    r_cell = get_cell(3, 4);
    text_pal = 2; put_text(0, 2, "HI"); r_text = get_cell(1, 2);
    r_len = text_len("HELLO");
    save_clear(); save_set8(5, 0x42); save_set(10, 0xBEEF); r_save8 = save_get8(5); r_save16 = save_get(10);
    r_bank_ok = bank_peek8(1, 0x4000) == *(volatile u8 *)0x4000 && bank_peek(1, 0x4000) == (*(volatile u8 *)0x4000 | (*(volatile u8 *)0x4001 << 8));
    srand(1); r_rand1 = rand16(); r_rand2 = rand16();
    c[0] = rgb(15, 15, 15); c[1] = 0; c[2] = 0; c[3] = 0; bg_pals(c, 4, 4);
    r_pal_full = pal_bg[4];
    fade_set(2); r_pal_half = pal_bg[4]; fade_set(4);
    c[0] = (29u << 10) | (19u << 5) | 7u; obj_pals(c, 8, 1); bg_pals(c, 8, 1);                   // a colour with three different channels, through every fade level (the assembly rescales 64 colours a step)
    r_m4 = pal_bg[8]; fade_set(3); r_m3 = pal_bg[8]; r_o3 = pal_obj[8]; fade_set(2); r_m2 = pal_bg[8]; fade_set(1); r_m1 = pal_bg[8]; fade_set(0); r_m0 = pal_bg[8]; fade_set(4);
    lcd(LCD_BG | LCD_OBJ);
    screen_on();
}
void game_frame(void) {
    r_dropped = vgb_obj_dropped; r_used = vgb_obj_used;      // the previous frame's flush (read here, not mid-flush by the test)
    r_seen |= btn_held; r_btnp_seen |= btn_new;
    r_frames_ok = (u8)frames();
    if (!go) return;
    f++;
    scenario();
}
