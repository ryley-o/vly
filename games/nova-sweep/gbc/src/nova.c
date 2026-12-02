// nova.c: NOVA SWEEP on the VLY-1 Game Boy Color runtime, ported by hand from ../../src/main.vly.
// Same rules, same integers, same random numbers (VLY-1's xorshift32 seeded 7, 99), the same pictures. What is different is the drawing: every thing owns a fixed slot of
// shadow OAM (see nova_a.s) and the per-frame loops (move, saucer behaviour, collisions, objects) are assembly; the C here is the control flow, the player and the HUD.
#include "vgb.h"
#include <stdint.h>
#include "art.h"
#include "romdata_inc.h"

// the VLY variables, by their VLY names (the tests and `vly port trace` read them by name through the linker map)
i16 state, px, py, lives, score, best, cool, inv, spawn_t, tick, scy, snd_t, flash_t;
u16 vm_oam_drop;                                  // every test expects vm_oam_drop = 0 (a sprite fell off a too small table); this port has no sprite table

extern u8 shots[24], bolts[24], foes[96];
extern u8 mq_m;
extern void upd_shots(void), upd_bolts(void), upd_foes(void), cull_bolts(void);
extern u8 hits(void), hit_player(void), vrand(void);

#define OAM ((volatile u8 *)0xC000)
#define PX (*(u8 *)&px)                           // the high bytes of these stay 0 (all values are 0..255): the code works on the low byte
#define PY (*(u8 *)&py)
#define INV (*(u8 *)&inv)
#define COOL (*(u8 *)&cool)
#define SPAWN_T (*(u8 *)&spawn_t)

#ifdef PROF
u8 mk0, mk1, mk2, mk3, mk4, mk5, mk6, mk7, mk8;
#define MK(n) do { u8 l_ = rLY; mk##n = (l_ >= 144 ? l_ - 144 : l_ + 10); } while (0)
#else
#define MK(n)
#endif
#define S_TITLE 0
#define S_PLAY 1
#define S_OVER 2

// ---- the window row 0 (HUD / GAME OVER text): a target row of 20 cell values; hud_flush() writes the cells that differ, at most HUD_PER_FRAME a frame, so a screen change
// (START, game over) costs a few frames of presentation instead of one frame of 37 cell writes (150 lines). hud_cur is what the window row holds now.
#define HUD_PER_FRAME 5
#define TXT(c) ((u16)(FONT_BASE + (c) - 32) | 0x1000)          // a text cell: font tile, palette 1 (text_pal)
static u16 hud_tgt[20], hud_cur[20]; static u8 hud_dirty, hud_lives; static u16 hud_score;
static void hud_text(u8 col, const char *s) { while (*s) hud_tgt[col++] = TXT(*s++); }
static void hud_num(u8 col, u16 n) {                         // utoa, left-aligned in 5 columns padded with blanks (VLY-1's wprint_u)
    static const u16 p10[4] = { 10000, 1000, 100, 10 };
    u8 i, k = 0, c;
    char d[6];
    for (i = 0; i < 4; i++) {
        c = 0; while (n >= p10[i]) { n -= p10[i]; c++; }
        if (c || k) d[k++] = '0' + c;
    }
    d[k++] = '0' + (u8)n;
    for (i = 0; i < 5; i++) hud_tgt[col + i] = TXT(i < k ? d[i] : ' ');
}
static void hud_build_play(void) {
    u8 i;
    for (i = 0; i < 20; i++) hud_tgt[i] = 0;
    hud_text(0, "SC"); hud_num(2, score); hud_text(9, "LIVES"); hud_num(15, lives);
    hud_score = score; hud_lives = (u8)lives; hud_dirty = 1;
}
static void hud_build_over(void) {
    u8 i;
    for (i = 0; i < 20; i++) hud_tgt[i] = 0;
    hud_text(0, "GAME OVER  START");
    hud_dirty = 1;
}
static void hud_flush(void) {
    u8 c, n = 0;
    for (c = 0; c < 20; c++) {
        if (hud_tgt[c] != hud_cur[c]) {
            set_wcell(c, 0, hud_tgt[c]); hud_cur[c] = hud_tgt[c];
            if (++n == HUD_PER_FRAME) return;
        }
    }
    hud_dirty = 0;
}

static void new_game(void) {
    u8 i;
    // srand(7, 99): the seed is 7 << 16 | 99
    { extern u8 prng[4]; prng[0] = 99; prng[1] = 0; prng[2] = 7; prng[3] = 0; }
    for (i = 0; i < 24; i += 4) { shots[i] = 0; bolts[i] = 0; OAM[8 + i] = 0; OAM[96 + i] = 0; }
    for (i = 0; i < 96; i += 12) foes[i] = 0;
    for (i = 0; i < 16; i++) OAM[32 + i * 4] = 0;
    px = 72; py = 104; lives = 3; score = 0; cool = 0; inv = 0; spawn_t = 30; tick = 0; snd_t = 0;
    state = S_PLAY;
    window_pos(0, 136);
    hud_build_play();
}

static void hurt(void) {
    u8 i;
    lives--;
    inv = 90;
    for (i = 0; i < 24; i += 4) { bolts[i] = 0; OAM[96 + i] = 0; }
    tone(3, 400, 9, 0); snd_t = 12;
    if (lives == 0) {
        state = S_OVER;
        if (score > best) best = score;
        hud_build_over();
    }
}

static void spawn_foe(void) {
    u8 r, k, xx, i; u8 *f;
    mq_m = 10; r = vrand();
    k = 0;
    if (r >= 5) k = 1;
    if (r >= 8) k = 2;
    mq_m = 130; xx = vrand();
    f = foes;
    for (i = 0; i < 8; i++, f += 12) {
        if (!f[0]) {
            volatile u8 *o = OAM + 32 + i * 8;
            f[0] = 1; f[1] = k; f[2] = xx + 68; f[3] = 0; f[4] = 48; f[5] = 0;
            f[6] = k == 1 ? 12 : 0; f[7] = 14 + k * 8; f[8] = 0; f[9] = k == 2 ? 2 : 1;
            o[0] = 0; o[4] = 0; o[1] = xx + 12; o[5] = xx + 20;
            o[2] = ART_saucer + k * 4; o[6] = ART_saucer + k * 4 + 2;
            break;
        }
    }
}

static void play_update(void) {
    u8 h = btn_held;
    MK(0);
    tick++;
    { u8 p = PX;                                   // px = clamp(px + (right - left) * 2, 0, 144)
      if (h & BTN_RIGHT) { if (!(h & BTN_LEFT) && p < 144) p += 2; }
      else if (h & BTN_LEFT) { if (p >= 2) p -= 2; }
      PX = p; }
    { u8 p = PY;                                   // py = clamp(py + (down - up) * 2, 24, 112)
      if (h & BTN_DOWN) { if (!(h & BTN_UP) && p < 112) p += 2; }
      else if (h & BTN_UP) { if (p > 24) p -= 2; }
      PY = p; }
    if (COOL) COOL--;
    if ((h & BTN_A) && COOL == 0) {
        u8 i; u8 *s = shots;
        for (i = 0; i < 6; i++, s += 4) {
            if (!s[0]) { s[0] = 1; s[1] = PY + 58; s[2] = PX + 68; OAM[8 + i * 4 + 1] = PX + 12; break; }
        }
        COOL = 6; tone(1, 900, 4, 1); snd_t = 3;
    }
    MK(1);
    upd_shots(); upd_bolts(); upd_foes(); cull_bolts();
    MK(2);
    if (hits()) { tone(3, 1500, 7, 0); snd_t = 5; }
    MK(3);
    if (INV) INV--;
    else if (hit_player()) hurt();
    MK(4);
    if (--SPAWN_T == 0) {
        u16 s;
        spawn_foe();
        s = (u16)score >> 6; if (s > 10) s = 10;
        SPAWN_T = 18 - (u8)s;
    }
    MK(5);
    scy -= 2;
    scroll(0, scy & 255);
}

static void draw(void) {
    // the ship: objects 0 and 1
    if (state == S_PLAY && (INV == 0 || ((INV >> 2) & 1) == 0)) {
        OAM[0] = PY + 16; OAM[1] = PX + 8; OAM[4] = PY + 16; OAM[5] = PX + 16;
    } else { OAM[0] = 0; OAM[4] = 0; }
    if (state == S_PLAY) {
        if ((u16)score != hud_score) { hud_score = score; hud_num(2, score); hud_dirty = 1; }
        if ((u8)lives != hud_lives) { hud_lives = (u8)lives; hud_num(15, lives); hud_dirty = 1; }
    }
    if (hud_dirty) hud_flush();
}

void game_frame(void) {
    if (snd_t > 0) { snd_t--; if (snd_t == 0) { tone_off(1); tone_off(3); } }
    if (state == S_TITLE) { if (btn_new & (BTN_START | BTN_A)) new_game(); }
    else if (state == S_PLAY) play_update();
    else { scy -= 1; scroll(0, scy & 255); if (btn_new & BTN_START) new_game(); }
    MK(6);
    draw();
    MK(7);
}

static u8 bg_cell_h(u8 x, u8 y) { return ((u8)(x * 73) ^ (u8)(y * 151) ^ (u8)(x * y)) & 63; }

void game_init(void) {
    u8 x, y, i;
    screen_off();                                  // the game_init checklist (runtime/gbc/vgb.h): the runtime already enters with the screen off and the maps blank; saying it keeps the order visible
    clear_maps();                                  // (VRAM and palette writes are dropped silently while the screen is on)
    load_tiles(BLOB_tiles_BANK, BLOB_tiles_OFF, 0, TILE_COUNT);
    font_base = FONT_BASE;
    // palettes: VLY-1 words 0xRGB (4 bits a channel)
    bg_pal(0, rgb(0, 0, 2), rgb(8, 8, 9), rgb(4, 4, 10), rgb(15, 15, 15));
    bg_pal(1, rgb(1, 1, 3), rgb(1, 1, 3), rgb(15, 13, 3), rgb(15, 15, 15));
    obj_pal(0, 0, rgb(9, 15, 15), rgb(3, 9, 15), rgb(1, 2, 6));
    obj_pal(1, 0, rgb(15, 15, 14), rgb(15, 13, 2), rgb(15, 7, 0));
    obj_pal(2, 0, rgb(15, 11, 15), rgb(10, 5, 13), rgb(4, 1, 7));
    obj_pal(3, 0, rgb(15, 15, 15), rgb(15, 4, 11), rgb(9, 0, 2));
    text_pal = 1;
    for (y = 0; y < 32; y++) for (x = 0; x < 32; x++) {
        u8 h = bg_cell_h(x, y);
        set_cell(x, y, h == 5 ? ART_star_a : h == 29 ? ART_star_b : 0);
    }
    // the title is the window layer over the whole screen
    window_pos(0, 0);
    fill_wcells(0, 0, 20, 18, 0);
    put_wtext(5, 5, "NOVA SWEEP");
    put_wtext(3, 9, "A FIRE  START GO");
    put_wtext(3, 12, "BEST");
    wprint_u(8, 12, best);
    // objects: fixed slots, tiles and palettes set once (see nova_a.s)
    for (i = 0; i < 40; i++) { OAM[i * 4] = 0; OAM[i * 4 + 1] = 0; OAM[i * 4 + 2] = 0; OAM[i * 4 + 3] = 0; }
    OAM[2] = ART_ship; OAM[6] = ART_ship + 2; OAM[3] = 0; OAM[7] = 0;
    for (i = 2; i < 8; i++) { OAM[i * 4 + 2] = SPR_shot; OAM[i * 4 + 3] = 1; }
    for (i = 8; i < 24; i++) { OAM[i * 4 + 3] = 2; }
    for (i = 24; i < 30; i++) { OAM[i * 4 + 2] = SPR_ebolt; OAM[i * 4 + 3] = 3; }
    lcd(LCD_BG | LCD_WIN | LCD_OBJ);
    screen_on();
}
