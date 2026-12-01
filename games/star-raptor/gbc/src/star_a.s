; star_a.s: the player-bullet hot loops of STAR RAPTOR in assembly (what SDCC makes of them costs about 2,700 cycles per enemy per pass). Same arithmetic as the C they replaced.
;   hit_boxes():  for every enemy record (struct Enm, 32 bytes: on +0, x +4, y +6; 12.4 fixed point) build the byte box { act, x0, x1, y0, y1 } (pixel + 64) a bullet must be inside.
;   pb_any():     returns 1 when some player bullet is active.
;   pb_scan():    from bullet number pb_i: move each active bullet (x += vx, y += vy; struct Bul, 16 bytes: on +0, x +4, y +6, vx +8, vy +10), drop the ones that left the area, and
;                 test the rest against the boxes. Returns the number of the enemy a bullet hit (that bullet is cleared and pb_i is the next bullet), or 255 when all are done.
        .module star_a
        .globl  _hit_boxes
        .globl  _pb_any
        .globl  _pb_scan
        .globl  _pb_i
        .globl  _enem
        .globl  _pbul
        .globl  _hbox
        .globl  _hb_sc
        .globl  _prng
        .globl  _mq_a
        .globl  _mq_m
        .globl  _en_x
        .globl  _en_y
        .globl  _en_w
        .globl  _en_h
        .globl  _px
        .globl  _py
        .globl  _ebul
        .globl  _eb_i
        .globl  _eb_chk
        .globl  _eb_px
        .globl  _eb_py
        .area   _CODE

_hit_boxes::
        ld      hl,#_enem
        ld      de,#_hbox
        ld      a,#8
        ld      (_hb_sc+8),a
        xor     a,a
        ld      (_hb_sc+9),a                ; boxes written
        ld      (_hb_sc+11),a               ; highest y1
        dec     a
        ld      (_hb_sc+10),a               ; lowest y0 (255 = none)
1$:     ld      a,(hl)                      ; on = the enemy type
        or      a,a
        jp      z,11$
        ld      c,a
        push    hl
        inc     hl
        inc     hl
        inc     hl
        inc     hl
        ld      a,(hl+)
        ld      b,a                         ; b = xb (header: pixel + 64)
        ld      a,(hl)                      ; yb
        cp      a,#54                       ; y < -10: not hittable
        jr      c,8$
        ldh     (0x90),a
        ld      a,b
        inc     a                           ; xb = 255 (x >= 191): not hittable
        jr      z,8$
        ld      a,c                         ; w = 28 for the boss (type 5), else 12
        cp      a,#5
        ld      c,#12
        jr      nz,2$
        ld      c,#28
2$:     ld      a,b
        sub     a,#5
        ld      (de),a                      ; x0 = xb - 5
        inc     de
        ld      a,b
        add     a,c
        jr      c,3$
        inc     a
        jr      nz,4$
3$:     ld      a,#255
4$:     ld      (de),a                      ; x1 = xb + 1 + w, or 255 if that wraps
        inc     de
        ldh     a,(0x90)
        sub     a,#6
        ld      (de),a                      ; y0 = yb - 6
        inc     de
        ld      b,a
        ld      a,(_hb_sc+10)
        cp      a,b
        jr      c,5$
        ld      a,b
        ld      (_hb_sc+10),a               ; lowest y0 so far
5$:     ldh     a,(0x90)
        add     a,c
        jr      c,6$
        add     a,#2
        jr      nc,7$
6$:     ld      a,#255
7$:     ld      (de),a                      ; y1 = yb + 2 + w, or 255
        inc     de
        ld      b,a
        ld      a,(_hb_sc+11)
        cp      a,b
        jr      nc,10$
        ld      a,b
        ld      (_hb_sc+11),a               ; highest y1 so far
10$:    ld      a,(_hb_sc+8)                ; the enemy's number: 8 - enemies left
        ld      b,a
        ld      a,#8
        sub     a,b
        ld      (de),a
        inc     de
        ld      a,(_hb_sc+9)
        inc     a
        ld      (_hb_sc+9),a
8$:     pop     hl
11$:    ld      a,#32
        add     a,l
        ld      l,a
        jr      nc,14$
        inc     h
14$:    ld      a,(_hb_sc+8)
        dec     a
        ld      (_hb_sc+8),a
        jp      nz,1$
        ret

_pb_any::
        ld      hl,#_pbul
        ld      de,#16
        ld      b,#8
1$:     ld      a,(hl)
        or      a,a
        jr      nz,2$
        add     hl,de
        dec     b
        jr      nz,1$
        xor     a,a
        ret
2$:     ld      a,#1
        ret

_pb_scan::
1$:     ld      a,(_pb_i)
        cp      a,#8
        jp      nc,90$
        ld      l,a                         ; hl = &pbul[pb_i]
        ld      h,#0
        add     hl,hl
        add     hl,hl
        add     hl,hl
        add     hl,hl
        ld      de,#_pbul
        add     hl,de
        ld      a,(hl)
        or      a,a
        jp      z,80$
        push    hl                          ; [rec]
        ld      de,#6
        add     hl,de
        ld      a,(hl+)
        ld      e,a
        ld      a,(hl+)
        ld      d,a                         ; de = x
        ld      a,(hl+)
        ld      c,a
        ld      a,(hl+)
        ld      b,a                         ; bc = y
        ld      a,(hl+)                     ; + vx
        add     a,e
        ld      e,a
        ld      a,(hl+)
        adc     a,d
        ld      d,a
        ld      a,(hl+)                     ; + vy
        add     a,c
        ld      c,a
        ld      a,(hl)
        adc     a,b
        ld      b,a
        pop     hl
        push    hl
        ld      a,#6
        add     a,l
        ld      l,a
        jr      nc,6$
        inc     h
6$:     ld      (hl),e
        inc     hl
        ld      (hl),d
        inc     hl
        ld      (hl),c
        inc     hl
        ld      (hl),b
        bit     7,b                         ; y < -128: gone
        jr      z,2$
        ld      a,b
        inc     a
        jp      nz,70$
        ld      a,c
        cp      a,#0x80
        jp      c,70$
2$:     bit     7,d                         ; x < -128 or x > 2575: gone
        jr      z,3$
        ld      a,d
        inc     a
        jp      nz,70$
        ld      a,e
        cp      a,#0x80
        jp      c,70$
        jr      4$
3$:     ld      a,d
        cp      a,#0x0A
        jr      c,4$
        jp      nz,70$
        ld      a,e
        cp      a,#0x10
        jp      nc,70$
4$:     ld      a,d                         ; xb, yb = pixel + 64 as bytes
        swap    a
        and     a,#0xF0
        ld      h,a
        ld      a,e
        swap    a
        and     a,#0x0F
        or      a,h
        add     a,#64
        ld      h,a                         ; h = xb
        ld      a,b
        swap    a
        and     a,#0xF0
        ld      l,a
        ld      a,c
        swap    a
        and     a,#0x0F
        or      a,l
        add     a,#64
        ld      c,a                         ; c = yb
        ld      b,h                         ; b = xb
        pop     hl
        push    hl
        inc     hl
        inc     hl
        inc     hl
        inc     hl
        ld      (hl),b                      ; header: xb, yb
        inc     hl
        ld      (hl),c
        ld      a,(_hb_sc+9)                ; no boxes: nothing to hit
        or      a,a
        jp      z,66$
        ld      d,a
        ld      a,(_hb_sc+10)               ; yb must be inside the window of all boxes: lowest y0 < yb < highest y1
        cp      a,c
        jp      nc,66$
        ld      a,c
        ld      e,a
        ld      a,(_hb_sc+11)
        cp      a,e
        jp      c,66$
        jp      z,66$
        ld      hl,#_hbox
5$:     ld      a,(hl+)                     ; x0 < xb ?
        cp      a,b
        jr      nc,63$
        ld      a,(hl+)                     ; xb < x1 ?
        ld      e,a
        ld      a,b
        cp      a,e
        jr      nc,62$
        ld      a,(hl+)                     ; y0 < yb ?
        cp      a,c
        jr      nc,61$
        ld      a,(hl+)                     ; yb < y1 ?
        ld      e,a
        ld      a,c
        cp      a,e
        jr      nc,60$
        ld      e,(hl)                      ; a hit: the enemy's number
        pop     hl
        xor     a,a
        ld      (hl),a                      ; the bullet is spent
        ld      a,(_pb_i)
        inc     a
        ld      (_pb_i),a
        ld      a,e
        ret
63$:    inc     hl
62$:    inc     hl
61$:    inc     hl
60$:    inc     hl
        dec     d
        jr      nz,5$
66$:    pop     hl                          ; no hit
        jp      80$
70$:    pop     hl                          ; left the area
        xor     a,a
        ld      (hl),a
80$:    ld      a,(_pb_i)
        inc     a
        ld      (_pb_i),a
        jp      1$
90$:    ld      a,#255
        ret

; eb_scan(): move the enemy bullets from eb_i on (x +6, y +8, vx +10, vy +12 of 16-byte records), drop the ones that left the screen, write xb/yb, and stop at the first one that overlaps the ship box (eb_chk set, ship at eb_px, eb_py = pixel + 64): that bullet is spent and 1 is returned; 0 when all are done.
_eb_scan::
1$:     ld      a,(_eb_i)
        cp      a,#14
        jp      nc,90$
        swap    a
        ld      l,a
        ld      h,#0
        ld      de,#_ebul
        add     hl,de
        ld      a,(hl)
        or      a,a
        jp      z,80$
        push    hl                          ; [rec]
        ld      de,#6
        add     hl,de
        ld      a,(hl+)
        ld      e,a
        ld      a,(hl+)
        ld      d,a                         ; de = x
        ld      a,(hl+)
        ld      c,a
        ld      a,(hl+)
        ld      b,a                         ; bc = y
        ld      a,(hl+)                     ; + vx
        add     a,e
        ld      e,a
        ld      a,(hl+)
        adc     a,d
        ld      d,a
        ld      a,(hl+)                     ; + vy
        add     a,c
        ld      c,a
        ld      a,(hl)
        adc     a,b
        ld      b,a
        pop     hl
        push    hl
        ld      a,#6
        add     a,l
        ld      l,a
        jr      nc,2$
        inc     h
2$:     ld      (hl),e
        inc     hl
        ld      (hl),d
        inc     hl
        ld      (hl),c
        inc     hl
        ld      (hl),b
        call    sat16                       ; a = yb
        ldh     (0x91),a
        ld      b,d
        ld      c,e
        call    sat16                       ; a = xb
        ld      b,a
        ldh     a,(0x91)
        ld      c,a                         ; b = xb, c = yb
        ld      a,b                         ; left the area: x < -12, x > 164, y < -16 or y > 130
        cp      a,#52
        jr      c,70$
        cp      a,#229
        jr      nc,70$
        ld      a,c
        cp      a,#48
        jr      c,70$
        cp      a,#195
        jr      nc,70$
        pop     hl
        push    hl
        inc     hl
        inc     hl
        inc     hl
        inc     hl
        ld      (hl),b                      ; header: xb, yb
        inc     hl
        ld      (hl),c
        ld      a,(_eb_chk)
        or      a,a
        jr      z,66$
        ld      a,(_eb_px)
        ld      e,a
        ld      a,b
        sub     a,e
        cp      a,#9
        jr      nc,66$
        ld      a,(_eb_py)
        ld      e,a
        ld      a,c
        sub     a,e
        cp      a,#9
        jr      nc,66$
        pop     hl                          ; a hit: the bullet is spent
        xor     a,a
        ld      (hl),a
        ld      a,(_eb_i)
        inc     a
        ld      (_eb_i),a
        ld      a,#1
        ret
66$:    pop     hl
        jr      80$
70$:    pop     hl                          ; left the area
        xor     a,a
        ld      (hl),a
80$:    ld      a,(_eb_i)
        inc     a
        ld      (_eb_i),a
        jp      1$
90$:    xor     a,a
        ret

; enm_pre(rec): the part every enemy shares at the top of update_enemy: x += vx; y += vy; if (f > 0) f--; a++; and the pixel position (x >> 4, y >> 4) left in en_x, en_y.
_enm_pre::
        push    de                          ; [rec]
        ld      hl,#6
        add     hl,de
        ld      a,(hl+)
        ld      c,a
        ld      a,(hl+)
        ld      b,a                         ; bc = x
        ld      a,(hl+)
        ld      e,a
        ld      a,(hl+)
        ld      d,a                         ; de = y
        ld      a,(hl+)                     ; + vx
        add     a,c
        ld      c,a
        ld      a,(hl+)
        adc     a,b
        ld      b,a
        ld      a,(hl+)                     ; + vy
        add     a,e
        ld      e,a
        ld      a,(hl)
        adc     a,d
        ld      d,a
        pop     hl
        push    hl
        ld      a,#6
        add     a,l
        ld      l,a
        jr      nc,1$
        inc     h
1$:     ld      (hl),c
        inc     hl
        ld      (hl),b
        inc     hl
        ld      (hl),e
        inc     hl
        ld      (hl),d
        sra     b                           ; pixel = value >> 4 (arithmetic)
        rr      c
        sra     b
        rr      c
        sra     b
        rr      c
        sra     b
        rr      c
        sra     d
        rr      e
        sra     d
        rr      e
        sra     d
        rr      e
        sra     d
        rr      e
        ld      a,c
        ld      (_en_x),a
        ld      a,b
        ld      (_en_x+1),a
        ld      a,e
        ld      (_en_y),a
        ld      a,d
        ld      (_en_y+1),a
        pop     hl
        ld      de,#16
        add     hl,de
        inc     (hl)                        ; a++ (16 bits)
        jr      nz,2$
        inc     hl
        inc     (hl)
        dec     hl
2$:     ld      de,#6                       ; f (+22): if (f > 0) f--
        add     hl,de
        ld      a,(hl)
        or      a,a
        ret     z
        dec     (hl)
        ret

; enm_hit(): 1 when the enemy box (x + 2, y + 2, en_w, en_h) overlaps the ship's box (px + 5, py + 5, 6, 6) and y > -8. Written as (x - px + w - 4) in 0 .. w + 4 and the same for y: one compare each instead of two.
_enm_hit::
        ld      hl,#_en_y                   ; y > -8
        ld      a,(hl+)
        add     a,#7
        ld      a,(hl)
        adc     a,#0
        bit     7,a
        jr      nz,9$
        ld      hl,#_px
        ld      a,(hl+)
        ld      c,a
        ld      b,(hl)                      ; bc = px
        ld      a,(_en_x)
        sub     a,c
        ld      l,a
        ld      a,(_en_x+1)
        sbc     a,b
        ld      h,a                         ; hl = x - px
        ld      a,(_en_w)
        ld      e,a
        sub     a,#4
        ld      c,a
        ld      b,#0
        add     hl,bc                       ; + w - 4
        ld      a,h
        or      a,a
        jr      nz,9$
        ld      a,e
        add     a,#4
        cp      a,l                         ; w + 4 < u: no
        jr      c,9$
        ld      hl,#_py
        ld      a,(hl+)
        ld      c,a
        ld      b,(hl)                      ; bc = py
        ld      a,(_en_y)
        sub     a,c
        ld      l,a
        ld      a,(_en_y+1)
        sbc     a,b
        ld      h,a
        ld      a,(_en_h)
        ld      e,a
        sub     a,#4
        ld      c,a
        ld      b,#0
        add     hl,bc
        ld      a,h
        or      a,a
        jr      nz,9$
        ld      a,e
        add     a,#4
        cp      a,l
        jr      c,9$
        ld      a,#1
        ret
9$:     xor     a,a
        ret

; modq_(): a = mq_a % mq_m (16-bit by 8-bit, shift and subtract; SDCC's 16-bit modulo is a library call that costs about twice as much)
_modq_::
        ld      hl,#_mq_a
        ld      a,(hl+)
        ld      e,a
        ld      d,(hl)
        ld      a,(_mq_m)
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

; vrnd(): VLY-1's xorshift32 (x ^= x << 13; x ^= x >> 17; x ^= x << 5) on the four bytes of prng; returns x >> 16 in bc. SDCC's 32-bit shifts are library calls (about 1,500 cycles for the three).
_vrnd::
        ld      hl,#_prng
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
        ld      hl,#_prng+1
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
        ld      hl,#_prng
        ld      a,(hl)
        xor     a,e
        ld      (hl+),a
        ld      a,(hl)
        xor     a,d
        ld      (hl),a
        ld      hl,#_prng                   ; x << 5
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
        ld      hl,#_prng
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

; sync16(rec): set the header bytes xb (+4) and yb (+5) of a record from its 12.4 fixed point x (+6) and y (+8): pixel + 64 saturated to 0..255. rec in de.
        .globl  _sync16
_sync16::
        push    de
        ld      h,d
        ld      l,e
        ld      de,#6
        add     hl,de
        ld      c,(hl)
        inc     hl
        ld      b,(hl)
        inc     hl                          ; bc = x
        ld      a,(hl+)
        ld      e,a
        ld      d,(hl)                      ; de = y
        call    sat16
        ldh     (0x90),a                    ; xb
        ld      b,d
        ld      c,e
        call    sat16
        ld      c,a                         ; yb
        pop     hl
        inc     hl
        inc     hl
        inc     hl
        inc     hl
        ldh     a,(0x90)
        ld      (hl+),a
        ld      (hl),c
        ret
; sat16: bc = 12.4 fixed point v -> a = clamp((v >> 4) + 64, 0, 255)
sat16:
        ld      a,b
        add     a,#4
        cp      a,#16
        jr      nc,1$
        ld      a,b
        swap    a
        and     a,#0xF0
        ld      b,a
        ld      a,c
        swap    a
        and     a,#0x0F
        or      a,b
        add     a,#64
        ret
1$:     ld      a,b
        bit     7,a
        ld      a,#255
        ret     z
        xor     a,a
        ret
