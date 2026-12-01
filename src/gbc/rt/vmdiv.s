; vmdiv.s: unsigned 16-bit divide by a byte constant (shift and subtract, ~600 cycles; SDCC's __divsint / __moduint are several times slower).
;   in: vm_da (u16), vm_dk (u8, 1..255)   out: bc = quotient (SDCC returns 16 bits in bc), vm_dr = remainder
        .module vmdiv
        .globl  _vm_divk
        .globl  _vm_da
        .globl  _vm_dk
        .globl  _vm_dr
        .area   _CODE
_vm_divk::
        ld      hl,#_vm_da
        ld      a,(hl+)
        ld      h,(hl)
        ld      l,a
        ld      a,(_vm_dk)
        ld      c,a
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
        ld      (_vm_dr),a
        ld      b,h
        ld      c,l
        ret

; _vm_div16: unsigned 16 / 16 (restoring division, 8 iterations when the dividend fits a byte). in: vm_da, vm_db (divisor, not 0)   out: bc = quotient, vm_dr16 = remainder
        .globl  _vm_div16
        .globl  _vm_db
        .globl  _vm_dr16
_vm_div16::
        ld      hl,#_vm_da
        ld      a,(hl+)
        ld      h,(hl)
        ld      l,a                     ; hl = dividend
        ld      a,(_vm_db)
        ld      e,a
        ld      a,(_vm_db+1)
        ld      d,a                     ; de = divisor
        ld      bc,#0                   ; remainder
        ld      a,#16
        ld      (_vm_dc),a
        ld      a,h
        or      a,a
        jr      nz,1$
        ld      h,l                     ; the high byte is 0: shift the dividend up a byte and do 8 steps
        ld      l,#0
        ld      a,#8
        ld      (_vm_dc),a
1$:     add     hl,hl
        rl      c
        rl      b
        jr      c,3$
        ld      a,c
        sub     a,e
        ld      a,b
        sbc     a,d
        jr      c,4$
3$:     ld      a,c
        sub     a,e
        ld      c,a
        ld      a,b
        sbc     a,d
        ld      b,a
        inc     l
4$:     ld      a,(_vm_dc)
        dec     a
        ld      (_vm_dc),a
        jr      nz,1$
        ld      a,c
        ld      (_vm_dr16),a
        ld      a,b
        ld      (_vm_dr16+1),a
        ld      b,h
        ld      c,l
        ret
        .globl  _vm_dc
