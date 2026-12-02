; vgb_rand_a.s: VLY-1's exact random generator and the byte modulo, in assembly (SDCC's 32-bit shifts are library calls: about 1,500 cycles for the three of a xorshift32; its 16-bit modulo twice the cost of this).
;   vgb_rnd()  : VLY-1's rnd(): x ^= x << 13; x ^= x >> 17; x ^= x << 5 on the four bytes of vgb_prng (little endian); returns x >> 16 in bc (the 16-bit return of this SDCC setup)
;   vgb_modq() : a = vgb_mq_a % vgb_mq_m, 16-bit by 8-bit (m = 1..255), shift and subtract: VLY-1's umod(a, m) for a byte m. The C side is vgb_rand.c (vgb_srand, vgb_rand, vgb_mod8).
        .module vgb_rand_a
        .globl  _vgb_prng
        .globl  _vgb_mq_a
        .globl  _vgb_mq_m
        .globl  _vgb_rnd
        .globl  _vgb_modq
        .area   _CODE
; vgb_modq(): a = mq_a % mq_m (16-bit by 8-bit, shift and subtract; SDCC's 16-bit modulo is a library call that costs about twice as much)
_vgb_modq::
        ld      hl,#_vgb_mq_a
        ld      a,(hl+)
        ld      e,a
        ld      d,(hl)
        ld      a,(_vgb_mq_m)
        ld      c,a
        ld      h,d
        ld      l,e
        xor     a,a
        ld      b,#16
1$:     add     hl,hl
        rla
        jr      c,2$
        cp      a,c
        jr      c,3$
2$:     sub     a,c
        inc     l
3$:     dec     b
        jr      nz,1$
        ret

; vgb_rnd(): VLY-1's xorshift32 (x ^= x << 13; x ^= x >> 17; x ^= x << 5) on the four bytes of prng; returns x >> 16 in bc. SDCC's 32-bit shifts are library calls (about 1,500 cycles for the three).
_vgb_rnd::
        ld      hl,#_vgb_prng
        ld      a,(hl+)
        ld      d,a                         ; x << 13: bytes b2 b1 b0 0 shifted left 5 more
        ld      a,(hl+)
        ld      c,a
        ld      a,(hl)
        ld      b,a
        sla     d
        rl      c
        rl      b
        sla     d
        rl      c
        rl      b
        sla     d
        rl      c
        rl      b
        sla     d
        rl      c
        rl      b
        sla     d
        rl      c
        rl      b
        ld      hl,#_vgb_prng+1
        ld      a,(hl)
        xor     a,d
        ld      (hl+),a
        ld      a,(hl)
        xor     a,c
        ld      (hl+),a
        ld      a,(hl)
        xor     a,b
        ld      (hl),a
        srl     a                           ; x >> 17: (b3 b2) >> 1 into the low two bytes
        ld      d,a
        dec     hl
        ld      a,(hl)
        rra
        ld      e,a
        ld      hl,#_vgb_prng
        ld      a,(hl)
        xor     a,e
        ld      (hl+),a
        ld      a,(hl)
        xor     a,d
        ld      (hl),a
        ld      hl,#_vgb_prng                   ; x << 5
        ld      a,(hl+)
        ld      e,a
        ld      a,(hl+)
        ld      d,a
        ld      a,(hl+)
        ld      c,a
        ld      a,(hl)
        ld      b,a
        sla     e
        rl      d
        rl      c
        rl      b
        sla     e
        rl      d
        rl      c
        rl      b
        sla     e
        rl      d
        rl      c
        rl      b
        sla     e
        rl      d
        rl      c
        rl      b
        sla     e
        rl      d
        rl      c
        rl      b
        ld      hl,#_vgb_prng
        ld      a,(hl)
        xor     a,e
        ld      (hl+),a
        ld      a,(hl)
        xor     a,d
        ld      (hl+),a
        ld      a,(hl)
        xor     a,c
        ld      (hl+),a
        ld      a,(hl)
        xor     a,b
        ld      (hl),a
        ld      b,a
        dec     hl
        ld      c,(hl)                      ; (SDCC returns a 16-bit value in bc)
        ret

