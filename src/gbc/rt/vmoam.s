; vmoam.s: the VM sprite table (vm_oam_w: 4 words per slot: x, y, tile, attribute) -> shadow OAM at 0xC000, once a frame.
;   The same rules as the C code this replaced: slot order = priority (lower in front), a hidden slot (y word 0x7FFF) takes nothing, 8x8 and 8x16 are one object,
;   16x16 is two (8x16 objects side by side), 32x32 is eight; an object off screen takes no slot; at most 40 objects. VM tile -> Game Boy tile through the loaded segments.
;   in: vm_ob_n (slots), vm_ob_thin, vm_ob_phase (the crowd rule: slots 1.. alternate by parity)   out: vm_ob_o = bytes written
        .module vmoam
        .globl  _vm_oam_build
        .globl  _vm_ob_n
        .globl  _vm_ob_thin
        .globl  _vm_ob_phase
        .globl  _vm_ob_o
        .globl  _vm_dspr_begin
        .globl  _vm_dspr
        .globl  _vm_sx
        .globl  _vm_sy
        .globl  _vm_st
        .globl  _vm_sa
        .globl  _vm_oam_w
        .globl  _vm_nseg
        .globl  _vm_segs
        .globl  _vm_seg_first
        .area   _DATA
_vm_ob_n:       .ds 1
_vm_ob_thin:    .ds 1
_vm_ob_phase:   .ds 1
_vm_ob_o:       .ds 1
_vm_sx:         .ds 2
_vm_sy:         .ds 2
_vm_st:         .ds 2
_vm_sa:         .ds 2
ob_s:           .ds 1                       ; the slot being built
ob_sg:          .ds 1                       ; segment index in the tile lookup
pt_xl:          .ds 1
pt_xh:          .ds 1
pt_yl:          .ds 1
pt_yh:          .ds 1
pt_tl:          .ds 1
pt_th:          .ds 1
pt_a:           .ds 1                       ; the Game Boy attribute byte
sl_a:           .ds 1                       ; the VLY attribute word's low byte
ob_x0:          .ds 2                       ; a 32x32 sprite's base position and tile
ob_y0:          .ds 2
ob_tl:          .ds 1
ob_th:          .ds 1
ob_r:           .ds 1
ob_c:           .ds 1
ob_cv:          .ds 1                       ; the last segment that held a tile: valid flag, first, n, object table
ob_cf:          .ds 2
ob_cn:          .ds 2
ob_cp:          .ds 2
        .area   _CODE

; put: one object at (pt_x, pt_y) with tile pt_t and attribute pt_a, when it is on screen and there is room
put:
        ld      a,(_vm_ob_o)
        cp      a,#160
        ret     nc
        ld      a,(pt_yl)                   ; visible for y in -15..143
        add     a,#15
        ld      c,a
        ld      a,(pt_yh)
        adc     a,#0
        ret     nz
        ld      a,c
        cp      a,#159
        ret     nc
        ld      a,(pt_xl)                   ; visible for x in -7..159
        add     a,#7
        ld      c,a
        ld      a,(pt_xh)
        adc     a,#0
        ret     nz
        ld      a,c
        cp      a,#167
        ret     nc
        ld      a,(_vm_ob_o)
        ld      l,a
        ld      h,#0xC0
        ld      a,(pt_yl)
        add     a,#16
        ld      (hl+),a
        ld      a,(pt_xl)
        add     a,#8
        ld      (hl+),a
        ld      a,(pt_tl)
        ld      (hl+),a
        ld      a,(pt_th)                   ; tile >= 256: the second tile bank (attribute bit 3)
        and     a,#1
        add     a,a
        add     a,a
        add     a,a
        ld      c,a
        ld      a,(pt_a)
        or      a,c
        ld      (hl+),a
        ld      a,l
        ld      (_vm_ob_o),a
        ret

; objt: VM tile (pt_tl, pt_th = v, v < 512) -> Game Boy tile (pt_tl, pt_th) through the loaded segments (0 when none holds it)
objt:
        ld      a,(ob_cv)
        or      a,a
        jr      z,0$
        ld      a,(ob_cf)
        ld      c,a
        ld      a,(pt_tl)
        sub     a,c
        ld      e,a
        ld      a,(ob_cf+1)
        ld      c,a
        ld      a,(pt_th)
        sbc     a,c
        ld      d,a                         ; de = v - first
        ld      a,(ob_cn)
        ld      c,a
        ld      a,(ob_cn+1)
        ld      b,a
        ld      a,e
        sub     a,c
        ld      a,d
        sbc     a,b
        jr      nc,0$
        ld      a,(ob_cp)
        ld      l,a
        ld      a,(ob_cp+1)
        ld      h,a
        add     hl,de
        add     hl,de
        ld      a,(hl+)
        ld      (pt_tl),a
        ld      a,(hl)
        ld      (pt_th),a
        ret
0$:     ld      a,(_vm_nseg)
        ld      (ob_sg),a
1$:     ld      a,(ob_sg)
        or      a,a
        jp      z,9$
        dec     a
        ld      (ob_sg),a
        add     a,a
        ld      e,a
        ld      d,#0
        ld      hl,#_vm_seg_first
        add     hl,de
        ld      a,(hl+)
        ld      e,a
        ld      a,(hl)
        ld      d,a                         ; de = first
        ld      a,(pt_tl)
        sub     a,e
        ld      e,a
        ld      a,(pt_th)
        sbc     a,d
        ld      d,a                         ; de = v - first
        ld      a,(ob_sg)                   ; segment record: 12 bytes
        ld      c,a
        add     a,a
        add     a,a
        ld      b,a                         ; 4s
        add     a,a                         ; 8s
        add     a,b                         ; 12s (s < 21)
        ld      c,a
        ld      b,#0
        ld      hl,#_vm_segs
        add     hl,bc
        ld      a,(hl+)                     ; n
        ld      c,a
        ld      a,(hl+)
        ld      b,a
        ld      a,e
        sub     a,c
        ld      a,d
        sbc     a,b
        jr      nc,1$                       ; not in this segment
        push    de
        ld      de,#6                       ; obj table pointer at +8 (hl is at +2 now)
        add     hl,de
        pop     de
        ld      a,(hl+)
        ld      c,a
        ld      a,(hl)
        ld      h,a
        ld      l,c
        ld      a,l
        ld      (ob_cp),a
        ld      a,h
        ld      (ob_cp+1),a
        push    hl
        push    de
        ld      a,(ob_sg)                   ; remember this segment (first, n) for the next lookups
        add     a,a
        ld      e,a
        ld      d,#0
        ld      hl,#_vm_seg_first
        add     hl,de
        ld      a,(hl+)
        ld      (ob_cf),a
        ld      a,(hl)
        ld      (ob_cf+1),a
        ld      a,(ob_sg)
        ld      c,a
        add     a,a
        add     a,a
        ld      b,a
        add     a,a
        add     a,b
        ld      c,a
        ld      b,#0
        ld      hl,#_vm_segs
        add     hl,bc
        ld      a,(hl+)
        ld      (ob_cn),a
        ld      a,(hl)
        ld      (ob_cn+1),a
        ld      a,#1
        ld      (ob_cv),a
        pop     de
        pop     hl
        add     hl,de
        add     hl,de
        ld      a,(hl+)
        ld      (pt_tl),a
        ld      a,(hl)
        ld      (pt_th),a
        ret
9$:     xor     a,a
        ld      (pt_tl),a
        ld      (pt_th),a
        ret

_vm_oam_build::
        xor     a,a
        ld      (ob_cv),a
        ld      (_vm_ob_o),a
        ld      (ob_s),a
        ld      hl,#_vm_oam_w
10$:    ld      a,(ob_s)                    ; ---- next slot
        ld      c,a
        ld      a,(_vm_ob_n)
        cp      a,c
        jp      z,99$
        ld      a,(hl+)                     ; x
        ld      (pt_xl),a
        ld      a,(hl+)
        ld      (pt_xh),a
        ld      a,(hl+)                     ; y
        ld      (pt_yl),a
        ld      b,a
        ld      a,(hl+)
        ld      (pt_yh),a
        cp      a,#0x7F                     ; hidden: y word 0x7FFF
        jr      nz,11$
        ld      a,b
        cp      a,#0xFF
        jp      z,80$
11$:    ld      a,(_vm_ob_thin)             ; the crowd rule
        or      a,a
        jr      z,12$
        ld      a,c
        or      a,a
        jr      z,12$
        dec     a
        and     a,#1
        ld      b,a
        ld      a,(_vm_ob_phase)
        cp      a,b
        jp      nz,80$
12$:    ld      a,(hl+)                     ; tile word & 0x1FF
        ld      (pt_tl),a
        ld      a,(hl+)
        and     a,#1
        ld      (pt_th),a
        ld      a,(hl+)                     ; attribute word (low byte; the high byte is not used)
        ld      (sl_a),a
        inc     hl
        push    hl                          ; the next slot
        call    emit_sprite
        pop     hl
        jr      81$
80$:    inc     hl                          ; hidden or thinned out: skip the other 4 bytes
        inc     hl
        inc     hl
        inc     hl
81$:    ld      a,(ob_s)
        inc     a
        ld      (ob_s),a
        jp      10$
99$:    ret
; emit_sprite: the sprite in pt_x, pt_y, pt_t (VM tile) and sl_a (VLY attribute low byte) as one, two or eight objects
emit_sprite:
        call    objt
        ld      a,(sl_a)                    ; Game Boy attribute: palette | behind -> 0x80 | flip x -> 0x20 | flip y -> 0x40
        ld      c,a
        and     a,#7
        ld      b,a
        ld      a,c
        and     a,#8
        swap    a
        or      a,b
        ld      b,a
        ld      a,c
        and     a,#0x30
        add     a,a
        or      a,b
        ld      (pt_a),a
        ld      a,c
        rlca
        rlca
        and     a,#3                        ; size: 0 8x8, 1 8x16, 2 16x16, 3 32x32
        cp      a,#2
        jr      c,20$
        jr      z,30$
        jp      40$
20$:    call    put                         ; ---- one object
        ret
30$:    ld      a,(sl_a)                    ; ---- two objects: the right half's tile is +2 (flipped in x: the left half's)
        and     a,#0x10
        jr      nz,31$
        call    put
        call    right8
        ld      a,(pt_tl)
        add     a,#2
        ld      (pt_tl),a
        jr      nc,32$
        ld      a,(pt_th)
        inc     a
        ld      (pt_th),a
32$:    call    put
        ret
31$:    ld      a,(pt_tl)                   ; flipped: left object takes tile + 2, right takes tile
        ld      e,a
        ld      a,(pt_th)
        ld      d,a
        inc     de
        inc     de
        ld      a,e
        ld      (pt_tl),a
        ld      a,d
        ld      (pt_th),a
        call    put
        call    right8
        ld      a,(pt_tl)
        sub     a,#2
        ld      (pt_tl),a
        jr      nc,33$
        ld      a,(pt_th)
        dec     a
        ld      (pt_th),a
33$:    call    put
        ret
40$:    ; ---- 32x32: eight objects, t + (fx ? 3 - c : c) * 4 + 2 * (fy ? 1 - r : r), at (x + 8c, y + 16r)
        ld      a,(pt_yl)
        ld      (ob_y0),a
        ld      a,(pt_yh)
        ld      (ob_y0+1),a
        ld      a,(pt_tl)
        ld      (ob_tl),a
        ld      a,(pt_th)
        ld      (ob_th),a
        ld      a,(pt_xl)
        ld      (ob_x0),a
        ld      a,(pt_xh)
        ld      (ob_x0+1),a
        xor     a,a
        ld      (ob_r),a
41$:    xor     a,a
        ld      (ob_c),a
42$:    ld      a,(ob_c)                    ; column index used for the tile
        ld      b,a
        ld      a,(sl_a)
        and     a,#0x10
        jr      z,43$
        ld      a,#3
        sub     a,b
        ld      b,a
43$:    ld      a,b
        add     a,a
        add     a,a
        ld      b,a                         ; (fx ? 3 - c : c) * 4
        ld      a,(ob_r)
        ld      c,a
        ld      a,(sl_a)
        and     a,#0x20
        jr      z,44$
        ld      a,#1
        sub     a,c
        ld      c,a
44$:    ld      a,c
        add     a,a
        add     a,b                         ; tile offset
        ld      c,a
        ld      a,(ob_tl)
        add     a,c
        ld      (pt_tl),a
        ld      a,(ob_th)
        adc     a,#0
        ld      (pt_th),a
        ld      a,(ob_c)                    ; x + 8c
        add     a,a
        add     a,a
        add     a,a
        ld      c,a
        ld      a,(ob_x0)
        add     a,c
        ld      (pt_xl),a
        ld      a,(ob_x0+1)
        adc     a,#0
        ld      (pt_xh),a
        ld      a,(ob_y0)                   ; y + 16r
        ld      c,a
        ld      a,(ob_r)
        swap    a
        add     a,c
        ld      (pt_yl),a
        ld      a,(ob_y0+1)
        adc     a,#0
        ld      (pt_yh),a
        call    put
        ld      a,(ob_c)
        inc     a
        ld      (ob_c),a
        cp      a,#4
        jr      nz,42$
        ld      a,(ob_r)
        inc     a
        ld      (ob_r),a
        cp      a,#2
        jr      nz,41$
        ret

; direct mode: sprites go straight into shadow OAM (no table): vm_dspr_begin(), then vm_dspr() with vm_dx, vm_dy (i16), vm_dt, vm_da
_vm_dspr_begin::
        xor     a,a
        ld      (_vm_ob_o),a
        ld      (ob_cv),a
        ret
_vm_dspr::
        ld      a,(_vm_sx)
        ld      (pt_xl),a
        ld      a,(_vm_sx+1)
        ld      (pt_xh),a
        ld      a,(_vm_sy)
        ld      (pt_yl),a
        ld      a,(_vm_sy+1)
        ld      (pt_yh),a
        ld      a,(_vm_st)
        ld      (pt_tl),a
        ld      a,(_vm_st+1)
        and     a,#1
        ld      (pt_th),a
        ld      a,(_vm_sa)
        ld      (sl_a),a
        jp      emit_sprite

right8:                                     ; pt_x += 8
        ld      a,(pt_xl)
        add     a,#8
        ld      (pt_xl),a
        ret     nc
        ld      a,(pt_xh)
        inc     a
        ld      (pt_xh),a
        ret
