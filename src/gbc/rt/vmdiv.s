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
