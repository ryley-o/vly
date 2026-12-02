// vgb_rand.c: VLY-1's random generator, bit for bit (rnd(), srand(hi, lo), rand(n), umod by a byte), for hand ports; the assembly is vgb_rand_a.s.
// The compiler's glue (src/gbc/rt/vmpure.c) has the same generator in C; a test (test/gbc-runtime.test.js) checks both against the VLY-1 machine.
#include "vgb.h"
u8 vgb_prng[4] = { 0xB9, 0x79, 0x37, 0x9E };            // 0x9E3779B9: VLY-1's state at power-on
u16 vgb_mq_a; u8 vgb_mq_m;
extern u8 vgb_modq(void);
void vgb_srand(u16 hi, u16 lo) {                       // VLY-1's srand(hi, lo): the state is hi << 16 | lo (0 means the power-on state)
    if (!hi && !lo) { vgb_prng[0] = 0xB9; vgb_prng[1] = 0x79; vgb_prng[2] = 0x37; vgb_prng[3] = 0x9E; return; }
    vgb_prng[0] = (u8)lo; vgb_prng[1] = (u8)(lo >> 8); vgb_prng[2] = (u8)hi; vgb_prng[3] = (u8)(hi >> 8);
}
u8 vgb_mod8(u16 a, u8 m) { vgb_mq_a = a; vgb_mq_m = m; return vgb_modq(); }          // VLY-1's umod(a, m), m = 1..255
u8 vgb_rand(u8 n) { u16 r = vgb_rnd(); vgb_mq_a = r; vgb_mq_m = n; return vgb_modq(); }   // VLY-1's rand(n) = umod(rnd(), n), n = 1..255
