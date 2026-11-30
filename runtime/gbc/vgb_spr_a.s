; vgb_spr_a.s: the hot paths of the sprite allocator in assembly (SDCC's code for 16-bit struct work costs about 5,000 cycles a sprite() call; this is a few hundred).
;   sprite(i, x, y, tile, attr)  (SDCC calling convention: i in A, x in DE, y, tile, attr on the stack, popped by the callee)
;     - nothing changed: returns at once;
;     - same size, same bands of 8 scanlines, still on screen, and it has objects: stores the new x, y, tile and rewrites its objects in place;
;     - anything else: jumps to sprite_slow() (C, vgb_spr.c), which keeps the running totals and the layout.
;   emit_dispatch: writes the 1, 1 or 2 objects of a 8x8 / 8x16 / 16x16 sprite (32x32 goes to the C function emit32).
; Sprite record (16 bytes, spr[i]): +0 x (i16), +2 y (i16), +4 tile (u16), +6 attr, +7 st (0 hidden, 1 shown, 2 off screen), +8 b0, +9 b1, +10 cols, +11 objs, +12 slot.
        .module vgb_spr_a
        .globl  _sprite
        .globl  _sprite_slow
        .globl  _emit_dispatch
        .globl  _emit32
        .globl  _spr
        .globl  _spr_moved
        .globl  _vgb_flicker
        .globl  _spr_sa
        .globl  _spr_band
        .globl  _spr_n_same
        .globl  _spr_n_fast
        .globl  _spr_n_slow
        .globl  _spr_eo
        .globl  _spr_ep
        .globl  _spr_sp
        .globl  _eb_s
        .globl  _eb_slot
        .area   _CODE
vsz_w:  .db     8, 8, 16, 32
vsz_h:  .db     16, 16, 16, 32

_sprite::
        ld      (_spr_sa+8),a               ; sa: 0-1 x, 2-3 y, 4-5 tile, 6 attr, 8 i  (same order as the record)
        ld      a,e
        ld      (_spr_sa),a
        ld      a,d
        ld      (_spr_sa+1),a
        ldhl    sp,#2
        ld      a,(hl+)
        ld      (_spr_sa+2),a
        ld      a,(hl+)
        ld      (_spr_sa+3),a
        ld      a,(hl+)
        ld      (_spr_sa+4),a
        ld      a,(hl+)
        ld      (_spr_sa+5),a
        ld      a,(hl)
        ld      (_spr_sa+6),a
        ld      a,(_spr_sa+8)               ; hl = &spr[i & 63]
        and     a,#63
        ld      l,a
        ld      h,#0
        add     hl,hl
        add     hl,hl
        add     hl,hl
        add     hl,hl
        ld      de,#_spr
        add     hl,de
        ld      a,l
        ld      (_spr_sp),a
        ld      a,h
        ld      (_spr_sp+1),a
        ld      de,#_spr_sa                 ; unchanged? (7 bytes equal and st != 0)
        ld      b,#7
1$:     ld      a,(de)
        cp      a,(hl)
        jr      nz,2$
        inc     de
        inc     hl
        dec     b
        jr      nz,1$
        ld      a,(hl)
        or      a,a
        jr      z,2$
        ld      hl,#_spr_n_same
        inc     (hl)
        jp      9$
2$:     ld      a,(_spr_sp)                 ; the fast path needs: st == 1, same attribute, size 8x8 / 8x16 / 16x16, still on screen, same bands of 8 scanlines
        ld      l,a
        ld      a,(_spr_sp+1)
        ld      h,a
        ld      de,#6
        add     hl,de
        ld      b,(hl)                      ; old attr
        inc     hl
        ld      a,(hl)                      ; st
        cp      a,#1
        jp      nz,8$
        ld      a,(_spr_sa+6)
        cp      a,b
        jp      nz,8$                       ; palette, flips or size changed: general case
        and     a,#0xC0
        cp      a,#0xC0
        jp      z,8$                        ; 32x32: general case
        ld      a,(_spr_sa+6)               ; width: 8 for sizes 0 and 1, 16 for size 2 (height is 16 for all three)
        and     a,#0xC0
        ld      b,#8
        cp      a,#0x80
        jr      nz,20$
        ld      b,#16
20$:     ld      a,(_spr_sa)                 ; x + w - 1 must be below 159 + w (unsigned), else the sprite is off screen: general case
        ld      l,a
        ld      a,(_spr_sa+1)
        ld      h,a
        ld      e,b
        dec     e
        ld      d,#0
        add     hl,de
        ld      a,h
        or      a,a
        jp      nz,8$
        ld      a,b
        add     a,#159
        ld      d,a
        ld      a,l
        cp      a,d
        jp      nc,8$
        ld      a,(_spr_sa+2)               ; y + 15 must be below 159
        ld      l,a
        ld      a,(_spr_sa+3)
        ld      h,a
        ld      de,#15
        add     hl,de
        ld      a,h
        or      a,a
        jp      nz,8$
        ld      a,l
        cp      a,#159
        jp      nc,8$
        cp      a,#144                      ; last band = min(y + 15, 143) >> 3
        jr      c,21$
        ld      a,#143
21$:     srl     a
        srl     a
        srl     a
        ld      d,a
        ld      a,(_spr_sa+3)               ; first band: 0 for a negative y, else y >> 3
        bit     7,a
        jr      z,22$
        xor     a,a
        jr      23$
22$:     ld      a,(_spr_sa+2)
        srl     a
        srl     a
        srl     a
23$:    ld      e,a                         ; e = new first band, d = new last band
        ld      a,e
        ld      (_spr_ep),a
        ld      a,d
        ld      (_spr_ep+1),a
        ld      a,(_spr_sp)
        ld      l,a
        ld      a,(_spr_sp+1)
        ld      h,a
        ld      bc,#8
        add     hl,bc
        ld      a,(hl+)
        cp      a,e
        jr      nz,24$
        ld      a,(hl)
        cp      a,d
        jr      z,26$
24$:    ld      a,(_spr_sa+6)               ; the bands changed: take the old range off the band counts, put the new one on, store it (cols: 1, or 2 for a 16x16)
        and     a,#0xC0
        ld      c,#1
        cp      a,#0x80
        jr      nz,25$
        ld      c,#2
25$:    ld      a,c
        ld      (_spr_sa+7),a               ; cols
        cpl
        inc     a
        ld      c,a                         ; c = -cols
        ld      a,(_spr_sp)
        ld      l,a
        ld      a,(_spr_sp+1)
        ld      h,a
        ld      de,#8
        add     hl,de
        ld      a,(hl+)
        ld      b,(hl)                      ; a = old first band, b = old last band
        call    band_adj
        ld      a,(_spr_sa+7)
        ld      c,a
        ld      a,(_spr_ep+1)
        ld      b,a
        ld      a,(_spr_ep)
        call    band_adj                    ; new range: first (_spr_ep), last (_spr_ep+1), +cols
        ld      a,(_spr_sp)
        ld      l,a
        ld      a,(_spr_sp+1)
        ld      h,a
        ld      de,#8
        add     hl,de
        ld      a,(_spr_ep)
        ld      (hl+),a
        ld      a,(_spr_ep+1)
        ld      (hl),a
26$:
        ld      hl,#_spr_n_fast
        inc     (hl)
        ld      a,(_spr_sp)                 ; copy x, y, tile, attr into the record
        ld      l,a
        ld      a,(_spr_sp+1)
        ld      h,a
        ld      de,#_spr_sa
        ld      a,(de)
        ld      (hl+),a
        inc     de
        ld      a,(de)
        ld      (hl+),a
        inc     de
        ld      a,(de)
        ld      (hl+),a
        inc     de
        ld      a,(de)
        ld      (hl+),a
        inc     de
        ld      a,(de)
        ld      (hl+),a
        inc     de
        ld      a,(de)
        ld      (hl+),a
        inc     de
        ld      a,(de)
        ld      (hl+),a                     ; hl = record + 7
        ld      a,#1
        ld      (_spr_moved),a
        ld      a,(_vgb_flicker)
        or      a,a
        jp      nz,9$
        ld      de,#5                       ; slot is at record + 12
        add     hl,de
        ld      a,(hl)
        cp      a,#255
        jp      z,9$
        ld      (_eb_slot),a
        ; objects: wholly inside the screen (x 0..128, y 1..112) -> straight into shadow OAM; near an edge -> the general writer (clips each object)
        ld      a,(_spr_sa+1)
        or      a,a
        jr      nz,14$
        ld      a,(_spr_sa)
        cp      a,#129
        jr      nc,14$
        ld      a,(_spr_sa+3)
        or      a,a
        jr      nz,14$
        ld      a,(_spr_sa+2)
        or      a,a
        jr      z,14$
        cp      a,#113
        jr      c,15$
14$:    ld      a,(_spr_sp)                 ; general writer: eb_s = record, eb_slot = slot
        ld      (_eb_s),a
        ld      a,(_spr_sp+1)
        ld      (_eb_s+1),a
        ld      a,(_eb_slot)
        call    _emit_dispatch
        jp      9$
15$:     ld      a,(_eb_slot)
        ; ---- the objects, straight into shadow OAM (everything is on screen: no clipping)
        ld      l,a                         ; hl = 0xC000 + slot * 4
        ld      h,#0
        add     hl,hl
        add     hl,hl
        ld      de,#0xC000
        add     hl,de
        ld      a,(_spr_sa+6)               ; raw attr -> c; Game Boy attribute -> d
        ld      c,a
        and     a,#7
        ld      d,a
        ld      a,c
        and     a,#8
        swap    a
        or      a,d
        ld      d,a
        ld      a,c
        and     a,#0x30
        add     a,a
        or      a,d
        ld      d,a
        ld      a,(_spr_sa+2)               ; b = y + 16
        add     a,#16
        ld      b,a
        ld      a,c
        and     a,#0xC0
        jr      nz,4$
        bit     5,c                         ; 8x8 flipped in Y: its art is in the lower half of the object: move up 8
        jr      z,5$
        ld      a,b
        sub     a,#8
        ld      b,a
        jr      5$
4$:     cp      a,#0x80
        jr      z,6$
5$:     ld      a,b                         ; one object
        ld      (hl+),a
        ld      a,(_spr_sa)
        add     a,#8
        ld      (hl+),a
        ld      a,(_spr_sa+4)
        ld      (hl+),a
        ld      a,(_spr_sa+5)
        and     a,#1
        add     a,a
        add     a,a
        add     a,a
        or      a,d
        ld      (hl),a
        jp      9$
6$:     ld      a,(_spr_sa)                 ; 16x16: x + 8, plus 8 more for the object on the right (the other way round when flipped in X)
        add     a,#8
        ld      e,a                         ; e = x + 8
        ld      a,b
        ld      (hl+),a
        bit     4,c
        jr      z,7$
        ld      a,e                         ; flipped: first object (tile t) on the right
        add     a,#8
        ld      (hl+),a
        jr      11$
7$:     ld      a,e
        ld      (hl+),a
11$:    ld      a,(_spr_sa+4)               ; tile of the first object
        ld      (hl+),a
        ld      a,(_spr_sa+5)
        and     a,#1
        add     a,a
        add     a,a
        add     a,a
        or      a,d
        ld      (hl+),a
        ld      a,b                         ; second object: y, x (the left one when flipped), tile + 2
        ld      (hl+),a
        bit     4,c
        jr      z,12$
        ld      a,e
        ld      (hl+),a
        jr      13$
12$:    ld      a,e
        add     a,#8
        ld      (hl+),a
13$:    ld      a,(_spr_sa+4)
        add     a,#2
        ld      (hl+),a
        ld      a,(_spr_sa+5)
        adc     a,#0
        and     a,#1
        add     a,a
        add     a,a
        add     a,a
        or      a,d
        ld      (hl),a
        jr      9$
8$:     ld      hl,#_spr_n_slow             ; not a fast case: C does it (arguments restored, stack untouched)
        inc     (hl)
        ld      a,(_spr_sa)
        ld      e,a
        ld      a,(_spr_sa+1)
        ld      d,a
        ld      a,(_spr_sa+8)
        jp      _sprite_slow
9$:     pop     hl                          ; return, popping the 5 bytes of stack arguments
        add     sp,#5
        jp      (hl)

; emit_dispatch: objects of the sprite at (_eb_s) into OAM slot (_eb_slot)
_emit_dispatch::
        ld      a,(_eb_s)
        ld      l,a
        ld      a,(_eb_s+1)
        ld      h,a
        ld      de,#_spr_eo
        ld      b,#7
1$:     ld      a,(hl+)
        ld      (de),a
        inc     de
        dec     b
        jr      nz,1$
        ld      a,(_eb_slot)                ; OAM entry address = 0xC000 + slot * 4
        ld      l,a
        ld      h,#0
        add     hl,hl
        add     hl,hl
        ld      de,#0xC000
        add     hl,de
        ld      a,l
        ld      (_spr_ep),a
        ld      a,h
        ld      (_spr_ep+1),a
        ld      a,(_spr_eo+6)               ; raw attr
        ld      c,a
        rlca
        rlca
        and     a,#3
        cp      a,#3
        jp      z,_emit32
        ld      b,a                         ; b = size
        ld      a,c                         ; Game Boy attribute: palette | behind << 7 | flipx << 5 | flipy << 6
        and     a,#7
        ld      d,a
        ld      a,c
        and     a,#8
        swap    a
        or      a,d
        ld      d,a
        ld      a,c
        and     a,#0x30
        add     a,a
        or      a,d
        ld      (_spr_eo+6),a
        ld      a,c
        and     a,#0x10
        ld      (_spr_eo+7),a               ; flip X flag
        ld      a,b
        cp      a,#2
        jr      z,6$
        or      a,a                         ; size 0: an 8x8 sprite flipped in Y shows its art in the lower half of the object: move it up 8
        jr      nz,3$
        bit     5,c
        jr      z,3$
        ld      a,(_spr_eo+2)
        sub     a,#8
        ld      (_spr_eo+2),a
        ld      a,(_spr_eo+3)
        sbc     a,#0
        ld      (_spr_eo+3),a
3$:     ld      a,(_spr_ep)                 ; one object
        ld      e,a
        ld      a,(_spr_ep+1)
        ld      d,a
        jp      put_obj
6$:     ld      a,(_spr_eo+7)               ; 16x16: left object at x (x + 8 when flipped) with the left tile pair
        or      a,a
        jr      z,7$
        ld      a,(_spr_eo)
        add     a,#8
        ld      (_spr_eo),a
        ld      a,(_spr_eo+1)
        adc     a,#0
        ld      (_spr_eo+1),a
7$:     ld      a,(_spr_ep)
        ld      e,a
        ld      a,(_spr_ep+1)
        ld      d,a
        call    put_obj
        ld      a,(_spr_eo+7)               ; right object: 16 px from the first the other way round
        or      a,a
        jr      z,8$
        ld      a,(_spr_eo)
        sub     a,#8
        ld      (_spr_eo),a
        ld      a,(_spr_eo+1)
        sbc     a,#0
        ld      (_spr_eo+1),a
        jr      9$
8$:     ld      a,(_spr_eo)
        add     a,#8
        ld      (_spr_eo),a
        ld      a,(_spr_eo+1)
        adc     a,#0
        ld      (_spr_eo+1),a
9$:     ld      a,(_spr_eo+4)               ; tile + 2
        add     a,#2
        ld      (_spr_eo+4),a
        ld      a,(_spr_eo+5)
        adc     a,#0
        ld      (_spr_eo+5),a
        ld      a,(_spr_ep)                 ; second entry
        add     a,#4
        ld      e,a
        ld      a,(_spr_ep+1)
        adc     a,#0
        ld      d,a

; put_obj: write one object at de from _spr_eo (x, y as i16, tile, attribute); hidden (y = 0) when it is off screen
put_obj:
        ld      a,(_spr_eo)
        add     a,#7
        ld      b,a
        ld      a,(_spr_eo+1)
        adc     a,#0
        jr      nz,1$
        ld      a,b
        cp      a,#167
        jr      nc,1$
        ld      a,(_spr_eo+2)
        add     a,#15
        ld      c,a
        ld      a,(_spr_eo+3)
        adc     a,#0
        jr      nz,1$
        ld      a,c
        cp      a,#159
        jr      nc,1$
        inc     c
        ld      a,c
        ld      (de),a
        inc     de
        inc     b
        ld      a,b
        ld      (de),a
        inc     de
        ld      a,(_spr_eo+4)
        ld      (de),a
        inc     de
        ld      a,(_spr_eo+5)
        and     a,#1
        add     a,a
        add     a,a
        add     a,a
        ld      b,a
        ld      a,(_spr_eo+6)
        or      a,b
        ld      (de),a
        ret
1$:     xor     a,a
        ld      (de),a
        ret

; band_adj: band[a .. b] += c (c is cols or -cols)
band_adj:
        ld      hl,#_spr_band
        ld      e,a
        ld      d,#0
        add     hl,de
        ld      a,b
        sub     a,e
        inc     a
        ld      b,a                         ; b = number of bands
1$:     ld      a,(hl)
        add     a,c
        ld      (hl+),a
        dec     b
        jr      nz,1$
        ret
