// vgb_snd.c: tone() on the Game Boy sound registers, plus std/sfx and std/music ported.
//   ch 0 -> pulse 1, ch 1 -> pulse 2, ch 2 (triangle) -> wave channel with a 32-sample triangle, ch 3 -> noise.
//   The Game Boy cannot change a pulse's volume while it sounds, so a note is started once with a hardware envelope (decay) instead of VLY-1's per-frame volume writes.
#include "vgb.h"

u8 audio_hold[4];
static u8 cur_wave_lvl;
static u8 st_on[4], st_vol[4], st_duty[4]; static u16 st_hz[4];       // what tone() last started, to tell a new note from the same one

void sfx_tab_init(void);
void snd_init(void) {
    u8 i;
    rNR52 = 0x80; rNR50 = 0x66; rNR51 = 0xFF; rNR10 = 0;            // no frequency sweep on pulse 1 (the boot state may have one set, which silences high notes)
    rNR30 = 0;
    for (i = 0; i < 16; i++) {                                       // triangle wave table: 0,1,..15,15,..,0 (32 four-bit samples, two per byte)
        u8 a, b;
        a = (2 * i < 16) ? 2 * i : 31 - 2 * i; b = (2 * i + 1 < 16) ? 2 * i + 1 : 31 - (2 * i + 1);
        WAVE_RAM[i] = (a << 4) | b;
    }
    rNR30 = 0x80;
    sfx_tab_init();
}
// 131072 / hz and 65536 / hz in 16-bit arithmetic only (a 32-bit division costs thousands of cycles on the Game Boy's CPU): 65536 = q*hz + r + 1
u16 rc_hz; u8 rc_top;
extern u16 vgb_recip(void);
static u16 pulse_x(u16 hz) { u16 d; if (!hz) hz = 1; if (hz < 64) return 0; rc_hz = hz; rc_top = 17; d = vgb_recip(); return d > 2047 ? 0 : 2048 - d; }          // 2048 - 131072 / hz
static u16 wave_x(u16 hz) { u16 d; if (!hz) hz = 1; if (hz < 32) return 0; rc_hz = hz; rc_top = 16; d = vgb_recip(); return d > 2047 ? 0 : 2048 - d; }          // 2048 - 65536 / hz
static u8 wave_level(u8 vol) { return vol == 0 ? 0 : vol >= 9 ? 1 : vol >= 4 ? 2 : 3; }
static u8 nz_nr43(u16 hz) {                      // LFSR shift rate 262144 / 2^s (divider code 1): the pitch moves in octave steps
    u8 s = 3; u16 f = 32768u, thr = hz + (hz >> 1);
    while (s < 13 && f > thr) { f >>= 1; s++; }
    return (s << 4) | 1;
}

void tone_x(u8 ch, u16 x, u8 vol, u8 duty, u8 decay) {            // pulse note with the period register value already worked out
    u8 env = (vol << 4) | decay;                                  // direction bit 3 = 0: decrease
    st_on[ch] = 1; st_vol[ch] = 255;
    if (ch == 0) { rNR11 = duty << 6; rNR12 = env; rNR13 = (u8)x; rNR14 = 0x80 | (x >> 8); }
    else { rNR21 = duty << 6; rNR22 = env; rNR23 = (u8)x; rNR24 = 0x80 | (x >> 8); }
}
void tone_wave_x(u16 x, u8 vol) {
    u8 lvl = wave_level(vol);
    rNR30 = 0x80; rNR32 = lvl << 5; rNR33 = (u8)x; rNR34 = 0x80 | (x >> 8); cur_wave_lvl = lvl; st_on[2] = 1; st_vol[2] = 255;
}
void tone_env(u8 ch, u16 hz, u8 vol, u8 duty, u8 decay) {         // start a note: vol 0-15, duty 0-3, decay = envelope period (0: constant volume, 1-7: falls by 1 every decay/64 s)
    if (ch == 3) { rNR41 = 0; rNR42 = (vol << 4) | decay; rNR43 = nz_nr43(hz); rNR44 = 0x80; st_on[3] = 1; st_vol[3] = 255; }
    else if (ch == 2) tone_wave_x(wave_x(hz), vol);
    else tone_x(ch, pulse_x(hz), vol, duty, decay);
}
void tone_pitch(u8 ch, u16 hz) {                                  // change pitch without restarting the note
    u16 x;
    if (ch == 3) { rNR43 = nz_nr43(hz); return; }
    if (ch == 2) { x = wave_x(hz); rNR33 = (u8)x; rNR34 = x >> 8; return; }
    x = pulse_x(hz);
    if (ch == 0) { rNR13 = (u8)x; rNR14 = (x >> 8); } else { rNR23 = (u8)x; rNR24 = (x >> 8); }
}
void tone_wave_vol(u8 vol) { u8 lvl = wave_level(vol); if (lvl != cur_wave_lvl) { rNR32 = lvl << 5; cur_wave_lvl = lvl; } }
void tone_off(u8 ch) {
    st_on[ch] = 0;
    if (ch == 0) rNR12 = 0x08, rNR14 = 0x80;       // volume 0, trigger: silent
    else if (ch == 1) rNR22 = 0x08, rNR24 = 0x80;
    else if (ch == 2) { rNR32 = 0; cur_wave_lvl = 0; }
    else rNR42 = 0x08, rNR44 = 0x80;
}
static u16 px_hz[2], px_x[2];
void tone(u8 ch, u16 hz, u8 vol, u8 duty) {                       // VLY-1's tone(): a note that goes on (same volume and duty) only moves its pitch
    if (vol == 0) { if (st_on[ch]) tone_off(ch); return; }
    if (st_on[ch] && st_vol[ch] == vol && st_duty[ch] == duty) { if (st_hz[ch] != hz) { st_hz[ch] = hz; tone_pitch(ch, hz); } return; }
    if (ch < 2) { if (px_hz[ch] != hz) { px_hz[ch] = hz; px_x[ch] = pulse_x(hz); } tone_x(ch, px_x[ch], vol, duty, 0); }       // a falling volume restarts the note every frame or two: the period of the same pitch is kept
    else tone_env(ch, hz, vol, duty, 0);
    st_vol[ch] = vol; st_duty[ch] = duty; st_hz[ch] = hz;
}

// ---------------------------------------------------------------- std/sfx: one row per segment: channel, hz start, hz end, vol start, vol end, frames, duty
static const u16 sfx_tab[20][7] = {
  {1, 280, 620, 12, 6, 8, 2}, {3, 300, 120, 10, 0, 6, 0}, {1, 988, 988, 12, 10, 3, 1}, {1, 1319, 1319, 12, 0, 9, 1}, {3, 700, 150, 14, 0, 12, 0},
  {1, 523, 523, 11, 9, 4, 2}, {1, 659, 659, 11, 9, 4, 2}, {1, 784, 784, 11, 9, 4, 2}, {1, 1047, 1047, 11, 0, 10, 2}, {1, 880, 880, 10, 6, 3, 2},
  {1, 660, 440, 9, 0, 5, 2}, {3, 400, 60, 15, 0, 28, 0}, {1, 1200, 300, 10, 0, 6, 1}, {1, 600, 80, 13, 0, 36, 2}, {1, 660, 660, 10, 8, 3, 2},
  {1, 440, 440, 10, 0, 5, 2}, {1, 523, 523, 12, 10, 6, 2}, {1, 659, 659, 12, 10, 6, 2}, {1, 784, 784, 12, 10, 6, 2}, {1, 1047, 1047, 12, 0, 16, 2} };
static const u8 sfx_start[12] = {0, 1, 2, 4, 5, 9, 10, 11, 12, 13, 14, 16};
static const u8 sfx_count[12] = {1, 1, 2, 1, 4, 1, 1, 1, 1, 1, 2, 4};
static u8 sfx_on, sfx_seg, sfx_end, sfx_chan, sfx_duty; static i16 sfx_left, sfx_len, sfx_h0, sfx_h1; static i32 sfx_acc, sfx_dh;
static i32 sfx_dh_t[20]; static u8 sfx_p_t[20];      // per segment, worked out once (sfx_tab_init, from snd_init): a 32-bit division costs about 10,000 cycles, which showed as a 25,000 cycle spike on the frame an effect starts
void sfx_tab_init(void) {
    u8 k;
    for (k = 0; k < 20; k++) {
        const u16 *r = sfx_tab[k];
        i16 steps = (i16)r[3] - (i16)r[4], len = (i16)r[5]; u8 p = 0;
        sfx_dh_t[k] = (((i32)(i16)r[2] - (i16)r[1]) * 256L) / len;
        if (steps > 0) { p = (u8)(((i16)len * 16) / (steps * 15)); if (p < 1) p = 1; if (p > 7) p = 7; }
        sfx_p_t[k] = p;
    }
}
static void sfx_begin(void) {
    const u16 *r = sfx_tab[sfx_seg];
    sfx_chan = r[0]; sfx_h0 = r[1]; sfx_h1 = r[2]; sfx_len = r[5]; sfx_duty = r[6]; sfx_left = sfx_len;
    sfx_acc = 0; sfx_dh = sfx_dh_t[sfx_seg];
    audio_hold[sfx_chan] = sfx_len + 2;
    tone_env(sfx_chan, sfx_h0, r[3], sfx_duty, sfx_p_t[sfx_seg]);
}
static u8 sfx_tn[4];
void sfx_tone(u8 ch, u16 hz, u8 vol, u8 duty, u8 frames) { audio_hold[ch] = frames; sfx_tn[ch] = 1; tone(ch, hz, vol, duty); }
u8 sfx_busy(void) { return sfx_on; }
void sfx_stop(void) { if (sfx_on) { tone_off(sfx_chan); sfx_on = 0; } }
void sfx_play(u8 id) { sfx_stop(); sfx_seg = sfx_start[id]; sfx_end = sfx_seg + sfx_count[id]; sfx_on = 1; sfx_begin(); }
void sfx_update(void) {
    u8 c; i16 h;
    for (c = 0; c < 4; c++) if (audio_hold[c] > 0) { audio_hold[c]--; if (audio_hold[c] == 0 && sfx_tn[c]) { sfx_tn[c] = 0; tone_off(c); } }       // a sfx_tone() stops when its hold runs out
    if (!sfx_on) return;
    sfx_left--;
    if (sfx_left <= 0) { sfx_seg++; if (sfx_seg >= sfx_end) { sfx_on = 0; return; } sfx_begin(); return; }
    if (sfx_h0 != sfx_h1) { sfx_acc += sfx_dh; h = sfx_h0 + (i16)(sfx_acc >> 8); tone_pitch(sfx_chan, h); }
    audio_hold[sfx_chan] = sfx_left + 2;
}

// ---------------------------------------------------------------- std/music: three voices, each a table of (note, steps) pairs
static const u8 *mus_song[3]; static u8 mus_pos[3], mus_wait[3], mus_ch[3], mus_vol[3], mus_cur[3];
u8 mus_duty[3];
static u8 mus_step = 8, mus_tick;
static const u16 *mus_pp, *mus_pw;
void music_init(const u16 *pulse_period, const u16 *wave_period) { mus_pp = pulse_period; mus_pw = wave_period; }
void music_tempo(u8 f) { mus_step = f; }
void music_play(u8 v, u8 ch, const u8 *song, u8 vol) { mus_song[v] = song; mus_pos[v] = 0; mus_wait[v] = 0; mus_ch[v] = ch; mus_vol[v] = vol; mus_cur[v] = 0; mus_duty[v] = 2; }
void music_stop(u8 v) { if (mus_song[v]) tone_off(mus_ch[v]); mus_song[v] = 0; }
void music_stop_all(void) { music_stop(0); music_stop(1); music_stop(2); }
static void mus_tone(u8 ch, u8 nn, u8 vol, u8 duty) { if (ch == 2) tone_wave_x(mus_pw[nn], vol); else tone_x(ch, mus_pp[nn], vol, duty, 6); }
void music_update(void) {
    u8 v, step = 0, nn;
    mus_tick++;
    if (mus_tick >= mus_step) { mus_tick = 0; step = 1; }
    for (v = 0; v < 3; v++) {
        const u8 *s = mus_song[v];
        if (!s) continue;
        if (step) {
            if (mus_wait[v] > 0) mus_wait[v]--;
            if (mus_wait[v] == 0) {
                nn = s[mus_pos[v]];
                if (nn == 255) { mus_pos[v] = 0; nn = s[0]; if (nn == 255) nn = 254; }
                if (nn == 254) { music_stop(v); continue; }
                mus_wait[v] = s[mus_pos[v] + 1];
                mus_pos[v] += 2;
                if (audio_hold[mus_ch[v]] > 0) mus_cur[v] = 0;
                else if (nn != 0) { mus_cur[v] = mus_vol[v]; mus_tone(mus_ch[v], nn, mus_vol[v], mus_duty[v]); }
                else { mus_cur[v] = 0; tone_off(mus_ch[v]); }
                continue;
            }
        }
        if (mus_ch[v] == 2 && (mus_tick & 3) == 3 && mus_cur[v] > (mus_vol[v] >> 1) + 1) { mus_cur[v]--; tone_wave_vol(mus_cur[v]); }
    }
}
