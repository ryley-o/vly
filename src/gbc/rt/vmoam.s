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
        .globl  _vm_pool_update_asm ;;P
        .globl  _vm_pool_scan_asm ;;P
        .globl  _vm_pu_p ;;P
        .globl  _vm_pu_n ;;P
        .globl  _vm_ps_p ;;P
        .globl  _vm_ps_n ;;P
        .globl  _vm_ps_xlo ;;P
        .globl  _vm_ps_xhi ;;P
        .globl  _vm_ps_ylo ;;P
        .globl  _vm_ps_yhi ;;P
        .globl  _vm_ps_left ;;P
        .globl  _vm_pool_collide_asm ;;P
        .globl  _vm_pc_a ;;P
        .globl  _vm_pc_na ;;P
        .globl  _vm_pc_b ;;P
        .globl  _vm_pc_nb ;;P
        .globl  _vm_pc_kxl ;;P
        .globl  _vm_pc_kxh ;;P
        .globl  _vm_pc_kyl ;;P
        .globl  _vm_pc_kyh ;;P
        .globl  _vm_pc_res ;;P
        .globl  _vm_pool_draw_asm ;;P
        .globl  _vm_pd_p ;;P
        .globl  _vm_pd_n ;;P
        .globl  _vm_pd_tile ;;P
        .globl  _vm_pd_attr ;;P
        .globl  _vm_pd_k ;;P
        .globl  _vm_spr_n
        .globl  _ents_thin
        .globl  _ents_phase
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
ob_lv:          .ds 1                       ; last tile translated: valid flag, VM tile (2 bytes), Game Boy tile (2 bytes)
ob_lvv:         .ds 2
ob_ltt:         .ds 2
ob_la:          .ds 1                       ; last attribute converted: valid flag, VLY byte, Game Boy byte
ob_lav:         .ds 1
ob_lat:         .ds 1
;;P-begin
_vm_pu_p:       .ds 2
_vm_pu_n:       .ds 2
_vm_ps_p:       .ds 2
_vm_ps_n:       .ds 2
_vm_ps_xlo:     .ds 2
_vm_ps_xhi:     .ds 2
_vm_ps_ylo:     .ds 2
_vm_ps_yhi:     .ds 2
_vm_ps_left:    .ds 2
_vm_pc_a:       .ds 2
_vm_pc_na:      .ds 2
_vm_pc_b:       .ds 2
_vm_pc_nb:      .ds 2
_vm_pc_kxl:     .ds 2
_vm_pc_kxh:     .ds 2
_vm_pc_kyl:     .ds 2
_vm_pc_kyh:     .ds 2
_vm_pc_res:     .ds 2
pc_q:           .ds 2
pc_i:           .ds 1
pc_xb:          .ds 1
pc_yb:          .ds 1
_vm_pd_p:       .ds 2
_vm_pd_n:       .ds 2
_vm_pd_tile:    .ds 2
_vm_pd_attr:    .ds 2
_vm_pd_k:       .ds 2
pd_q:           .ds 2
pd_left:        .ds 2
pd_kind:        .ds 1
;;P-end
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
        ld      a,(ob_lv)                   ; the same tile as the last lookup?
        or      a,a
        jr      z,objt_slow
        ld      a,(ob_lvv)
        ld      c,a
        ld      a,(pt_tl)
        cp      a,c
        jr      nz,objt_slow
        ld      a,(ob_lvv+1)
        ld      c,a
        ld      a,(pt_th)
        cp      a,c
        jr      nz,objt_slow
        ld      a,(ob_ltt)
        ld      (pt_tl),a
        ld      a,(ob_ltt+1)
        ld      (pt_th),a
        ret
objt_slow:
        ld      a,(pt_tl)
        ld      (ob_lvv),a
        ld      a,(pt_th)
        ld      (ob_lvv+1),a
        call    objt_seg
        ld      a,(pt_tl)
        ld      (ob_ltt),a
        ld      a,(pt_th)
        ld      (ob_ltt+1),a
        ld      a,#1
        ld      (ob_lv),a
        ret
objt_seg:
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
        ld      (ob_lv),a
        ld      (ob_la),a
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
        ld      a,(ob_la)                   ; the same as the last one?
        or      a,a
        jr      z,conv
        ld      a,(ob_lav)
        cp      a,c
        jr      nz,conv
        ld      a,(ob_lat)
        ld      (pt_a),a
        jr      conv_done
conv:   ld      a,c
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
        ld      (ob_lat),a
        ld      a,c
        ld      (ob_lav),a
        ld      a,#1
        ld      (ob_la),a
conv_done:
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
        ld      (ob_lv),a
        ld      (ob_la),a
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

;;P-begin
; vm_pool_draw_asm: the loop of std pool_draw (vm_pd_p things, vm_pd_n of them, tile vm_pd_tile + kind * vm_pd_k, attribute vm_pd_attr; 0 <= k <= 255): one sprite per live thing, as vm_spr
_vm_pool_draw_asm::
        ld      a,(_vm_pd_p)
        ld      (pd_q),a
        ld      a,(_vm_pd_p+1)
        ld      (pd_q+1),a
        ld      a,(_vm_pd_n)
        ld      (pd_left),a
        ld      a,(_vm_pd_n+1)
        ld      (pd_left+1),a
        ld      a,(_vm_pd_attr)
        ld      (sl_a),a
pd_next:
        ld      a,(pd_left)
        ld      c,a
        ld      a,(pd_left+1)
        or      a,c
        ret     z
        ld      a,c
        sub     a,#1
        ld      (pd_left),a
        jr      nc,pd_n1
        ld      a,(pd_left+1)
        dec     a
        ld      (pd_left+1),a
pd_n1:  ld      a,(pd_q)
        ld      l,a
        ld      a,(pd_q+1)
        ld      h,a
        ld      a,(hl)                      ; on
        or      a,a
        jp      z,pd_skip
        ld      a,(_vm_spr_n+1)             ; slot cap: spr() returns -1 from slot 64
        or      a,a
        jr      nz,pd_full
        ld      a,(_vm_spr_n)
        cp      a,#64
        jr      c,pd_ok
pd_full:
        ret
pd_ok:  ld      c,a                         ; slot
        inc     a
        ld      (_vm_spr_n),a
        ld      a,(_ents_thin)              ; the crowd rule: half of the sprites each frame
        or      a,a
        jr      z,pd_draw
        ld      a,c
        or      a,a
        jr      z,pd_draw
        dec     a
        and     a,#1
        ld      b,a
        ld      a,(_ents_phase)
        cp      a,b
        jp      nz,pd_skip
pd_draw:
        inc     hl
        ld      a,(hl+)                     ; kind
        ld      (pd_kind),a
        ld      a,(hl+)                     ; xb
        sub     a,#64
        ld      (pt_xl),a
        sbc     a,a
        ld      (pt_xh),a
        inc     hl
        ld      a,(hl)                      ; yb
        sub     a,#64
        ld      (pt_yl),a
        sbc     a,a
        ld      (pt_yh),a
        ld      a,(_vm_pd_tile)             ; tile + kind * k
        ld      c,a
        ld      a,(_vm_pd_tile+1)
        ld      b,a
        ld      a,(pd_kind)
        or      a,a
        jr      z,pd_t
        ld      d,a
        ld      a,(_vm_pd_k)
        ld      e,a
pd_mul: ld      a,c
        add     a,e
        ld      c,a
        jr      nc,pd_m2
        inc     b
pd_m2:  dec     d
        jr      nz,pd_mul
pd_t:   ld      a,c
        ld      (pt_tl),a
        ld      a,b
        and     a,#1
        ld      (pt_th),a
        call    emit_sprite
pd_skip:
        ld      a,(pd_q)
        add     a,#12
        ld      (pd_q),a
        jp      nc,pd_next
        ld      a,(pd_q+1)
        inc     a
        ld      (pd_q+1),a
        jp      pd_next

; ---- std pool_update: every live thing (12 bytes: on kind xb xf yb yf vx vy ...) moves by its velocity; it dies when a position byte leaves 0..255. n <= 255.
; one axis: hl -> position byte, de -> velocity byte (signed, sixteenths of a pixel); carry set = dead (nothing written), else both bytes updated. hl is kept.
;   position = byte * 16 + fraction; f + v = s - 128 with s = f + (v ^ 128) (9 bits): byte += (s >> 4) - 8, fraction = s & 15
pu_axis:
        ld      a,(de)
        xor     a,#0x80
        inc     hl
        add     a,(hl)                      ; s8, carry = bit 8 of s
        ld      c,a
        ld      a,#0
        adc     a,#0
        swap    a                           ; (s >> 8) << 4
        ld      d,a
        ld      a,c
        and     a,#0x0F
        ld      e,a                         ; the new fraction
        ld      a,c
        swap    a
        and     a,#0x0F
        or      a,d                         ; s >> 4 (0..16)
        dec     hl
        add     a,(hl)                      ; byte + (s >> 4)
        jr      c,pa_over
        cp      a,#8
        jr      c,pa_dead
        sub     a,#8
        ld      (hl+),a
        ld      (hl),e
        dec     hl
        and     a,a
        ret
pa_over:
        cp      a,#8
        jr      nc,pa_dead
        sub     a,#8
        ld      (hl+),a
        ld      (hl),e
        dec     hl
        and     a,a
        ret
pa_dead:
        scf
        ret
_vm_pool_update_asm::
        ld      a,(_vm_pu_n)
        ld      b,a
        or      a,a
        ret     z
        ld      a,(_vm_pu_p)
        ld      l,a
        ld      a,(_vm_pu_p+1)
        ld      h,a
pu_next:
        ld      a,(hl)
        or      a,a
        jr      z,pu_skip
        push    hl
        ld      a,l                         ; de -> q + 6 (vx)
        add     a,#6
        ld      e,a
        ld      a,h
        adc     a,#0
        ld      d,a
        inc     hl
        inc     hl                          ; xb
        call    pu_axis
        jr      c,pu_dead
        pop     hl
        push    hl
        ld      a,l                         ; de -> q + 7 (vy)
        add     a,#7
        ld      e,a
        ld      a,h
        adc     a,#0
        ld      d,a
        inc     hl
        inc     hl
        inc     hl
        inc     hl                          ; yb
        call    pu_axis
        jr      c,pu_dead
        pop     hl
        jr      pu_skip
pu_dead:
        pop     hl
        xor     a,a
        ld      (hl),a
pu_skip:
        ld      a,l
        add     a,#12
        ld      l,a
        jr      nc,pu_nc
        inc     h
pu_nc:  dec     b
        jr      nz,pu_next
        ret

; ---- std pool_overlap: the first live thing whose biased position bytes lie in x: [vm_ps_xlo, vm_ps_xhi], y: [vm_ps_ylo, vm_ps_yhi] (the C side turned the box into these bounds); n <= 255
; out: vm_ps_left = things left when it was found (n - left = its index), 0 when none
_vm_pool_scan_asm::
        ld      a,(_vm_ps_n)
        ld      b,a
        ld      a,(_vm_ps_p)
        ld      l,a
        ld      a,(_vm_ps_p+1)
        ld      h,a
        ld      a,(_vm_ps_xlo)
        ld      d,a
        ld      a,(_vm_ps_xhi)
        ld      e,a
        ld      a,(_vm_ps_ylo)
        ld      c,a
ps_next:
        ld      a,(hl)
        or      a,a
        jr      z,ps_s0
        inc     hl
        inc     hl
        ld      a,(hl+)                     ; xb
        cp      a,d
        jr      c,ps_s3
        cp      a,e
        jr      z,ps_xok
        jr      nc,ps_s3
ps_xok: inc     hl                          ; yb
        ld      a,(hl)
        cp      a,c
        jr      c,ps_s4
        ld      a,(_vm_ps_yhi)
        cp      a,(hl)
        jr      c,ps_s4
        ld      a,b
        ld      (_vm_ps_left),a
        ret
ps_s4:  ld      a,l
        add     a,#8
        jr      ps_adv
ps_s3:  ld      a,l
        add     a,#9
        jr      ps_adv
ps_s0:  ld      a,l
        add     a,#12
ps_adv: ld      l,a
        jr      nc,ps_nc
        inc     h
ps_nc:  dec     b
        jr      nz,ps_next
        xor     a,a
        ld      (_vm_ps_left),a
        ret

; ---- std pool_collide: the first pair (a in A, b in B, both live) whose boxes overlap. The C side turned the two boxes into constants: b's position byte must lie in
; [a's byte + k.l, a's byte + k.h] on each axis. out: vm_pc_res = a * 256 + b, or -1. na, nb in 1..255.
pc_lo:                                      ; hl = byte + constant -> a = lower bound clamped to 0; carry set: above every byte
        ld      a,h
        or      a,a
        jr      z,pcl_ok
        bit     7,a
        jr      z,pcl_none
        xor     a,a
        ret
pcl_ok: ld      a,l
        and     a,a
        ret
pcl_none:
        scf
        ret
pc_hi:                                      ; hl = byte + constant -> a = upper bound clamped to 255; carry set: below every byte
        ld      a,h
        or      a,a
        jr      z,pch_ok
        bit     7,a
        jr      nz,pch_none
        ld      a,#255
        and     a,a
        ret
pch_ok: ld      a,l
        and     a,a
        ret
pch_none:
        scf
        ret
_vm_pool_collide_asm::
        ld      a,(_vm_pc_a)
        ld      (pc_q),a
        ld      a,(_vm_pc_a+1)
        ld      (pc_q+1),a
        xor     a,a
        ld      (pc_i),a
        ld      a,(_vm_pc_b)
        ld      (_vm_ps_p),a
        ld      a,(_vm_pc_b+1)
        ld      (_vm_ps_p+1),a
        ld      a,(_vm_pc_nb)
        ld      (_vm_ps_n),a
pc_next:
        ld      a,(_vm_pc_na)
        ld      c,a
        ld      a,(pc_i)
        cp      a,c
        jp      z,pc_end
        ld      a,(pc_q)
        ld      l,a
        ld      a,(pc_q+1)
        ld      h,a
        ld      a,(hl)
        or      a,a
        jp      z,pc_adv
        inc     hl
        inc     hl
        ld      a,(hl+)
        ld      (pc_xb),a
        inc     hl
        ld      a,(hl)
        ld      (pc_yb),a
        ld      a,(pc_xb)
        ld      e,a
        ld      d,#0
        ld      a,(_vm_pc_kxl)
        ld      l,a
        ld      a,(_vm_pc_kxl+1)
        ld      h,a
        add     hl,de
        call    pc_lo
        jp      c,pc_adv
        ld      (_vm_ps_xlo),a
        ld      a,(_vm_pc_kxh)
        ld      l,a
        ld      a,(_vm_pc_kxh+1)
        ld      h,a
        add     hl,de
        call    pc_hi
        jp      c,pc_adv
        ld      (_vm_ps_xhi),a
        ld      a,(pc_yb)
        ld      e,a
        ld      a,(_vm_pc_kyl)
        ld      l,a
        ld      a,(_vm_pc_kyl+1)
        ld      h,a
        add     hl,de
        call    pc_lo
        jp      c,pc_adv
        ld      (_vm_ps_ylo),a
        ld      a,(_vm_pc_kyh)
        ld      l,a
        ld      a,(_vm_pc_kyh+1)
        ld      h,a
        add     hl,de
        call    pc_hi
        jp      c,pc_adv
        ld      (_vm_ps_yhi),a
        call    _vm_pool_scan_asm
        ld      a,(_vm_ps_left)
        or      a,a
        jr      z,pc_adv
        ld      b,a
        ld      a,(_vm_pc_nb)
        sub     a,b
        ld      (_vm_pc_res),a
        ld      a,(pc_i)
        ld      (_vm_pc_res+1),a
        ret
pc_adv: ld      a,(pc_q)
        add     a,#12
        ld      (pc_q),a
        jr      nc,pc_i1
        ld      a,(pc_q+1)
        inc     a
        ld      (pc_q+1),a
pc_i1:  ld      a,(pc_i)
        inc     a
        ld      (pc_i),a
        jp      pc_next
pc_end: ld      a,#0xFF
        ld      (_vm_pc_res),a
        ld      (_vm_pc_res+1),a
        ret

;;P-end
right8:                                     ; pt_x += 8
        ld      a,(pt_xl)
        add     a,#8
        ld      (pt_xl),a
        ret     nc
        ld      a,(pt_xh)
        inc     a
        ld      (pt_xh),a
        ret
