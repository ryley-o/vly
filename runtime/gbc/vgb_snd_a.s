; vgb_snd_a.s: floor(N / hz) for N = 131072 (pulse period registers) or 65536 (wave) by shift and subtract (two library 16-bit divisions cost about 5,000 cycles; this is about 1,300).
;   in: rc_hz (u16, >= 1), rc_top (u8: 17 for 131072, 16 for 65536)   out: bc = the low 16 bits of the quotient (callers handle hz < 64, where it does not fit)
        .module vgb_snd_a
        .globl  _vgb_recip
        .globl  _rc_hz
        .globl  _rc_top
        .area   _CODE
_vgb_recip::
        ld      hl,#_rc_hz
        ld      a,(hl+)
        ld      c,a
        ld      b,(hl)                  ; bc = hz
        ld      hl,#1                   ; remainder: the single set bit of N has entered
        ld      de,#0                   ; quotient
        ld      a,b
        or      a,a
        jr      nz,1$
        ld      a,c
        cp      a,#1
        jr      nz,1$
        ld      hl,#0                   ; hz = 1: 1 / 1
        inc     e
1$:     ld      a,(_rc_top)
        ldh     (0x90),a
2$:     sla     e
        rl      d
        add     hl,hl
        jr      c,4$                    ; the remainder overflowed 16 bits: certainly >= hz
        ld      a,l
        sub     a,c
        ld      a,h
        sbc     a,b
        jr      c,5$
4$:     ld      a,l
        sub     a,c
        ld      l,a
        ld      a,h
        sbc     a,b
        ld      h,a
        inc     e
5$:     ldh     a,(0x90)
        dec     a
        ldh     (0x90),a
        jr      nz,2$
        ld      b,d
        ld      c,e
        ret
