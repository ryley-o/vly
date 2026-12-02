; nova_a.s: the per-frame loops of NOVA SWEEP in assembly. Things live in small records; every thing owns a FIXED object slot of shadow OAM (0xC000..), so the
; loops write the objects as they move things: no sprite(), no entity-list pass.
;   OAM slots: 0-1 ship, 2-7 shots (8x16 object with a blank lower half), 8-23 saucers (two objects each), 24-29 enemy bolts.
;   y_oam = yb - 48, x_oam = xb - 56 (xb, yb = pixel + 64 as a byte); the hardware hides a y outside 1..159 / an x outside 1..167, so the byte wrap-around does the clipping.
;   shots[6] : { on, yb, xb, 0 }           (4 bytes)   vx = 0, vy = -64/16 = -4 pixels a frame
;   bolts[6] : { on, yb, xb, yf }          (4 bytes)   vx = 0, vy = 36/16 pixels a frame (yf = fraction, sixteenths)
;   foes[8]  : { on, kind, xb, xf, yb, yf, vx, vy, age, hp, 0, 0 }   (12 bytes)
        .module nova_a
        .globl  _shots
        .globl  _bolts
        .globl  _foes
        .globl  _prng
        .globl  _mq_m
        .globl  _score
        .globl  _px
        .globl  _py
        .globl  _upd_shots
        .globl  _upd_bolts
        .globl  _upd_foes
        .globl  _cull_bolts
        .globl  _hits
        .globl  _hit_player
        .globl  _vrand

        .area   _DATA
_shots: .ds     24
_bolts: .ds     24
_foes:  .ds     96
_prng:  .ds     4
_mq_m:  .ds     1

        .area   _CODE

; ---------------------------------------------------------------- shots: yb -= 4; dies when yb < 4 (the y of the thing would be negative)
_upd_shots::
        ld      hl,#_shots
        ld      de,#0xC008
        ld      b,#6
1$:     ld      a,(hl+)             ; on
        or      a,a
        jr      z,4$
        ld      a,(hl)              ; yb
        sub     a,#4
        jr      c,3$
        ld      (hl),a
        sub     a,#48
        ld      (de),a              ; OAM y
        jr      4$
3$:     xor     a,a
        ld      (de),a              ; OAM y = 0
        dec     hl
        ld      (hl+),a             ; on = 0
4$:     inc     hl                  ; hl was at +1 (yb): next record is +4
        inc     hl
        inc     hl
        ld      a,e
        add     a,#4
        ld      e,a
        dec     b
        jr      nz,1$
        ret

; ---------------------------------------------------------------- bolts: yf += 36; yb += yf >> 4
_upd_bolts::
        ld      hl,#_bolts
        ld      de,#0xC060
        ld      b,#6
1$:     ld      a,(hl+)             ; on
        or      a,a
        jr      z,4$
        inc     hl
        inc     hl                  ; yf (+3)
        ld      a,(hl)
        add     a,#36
        ld      c,a
        and     a,#15
        ld      (hl-),a             ; yf
        dec     hl                  ; yb
        ld      a,c
        swap    a
        and     a,#15
        add     a,(hl)
        ld      (hl),a
        sub     a,#48
        ld      (de),a
        inc     hl                  ; (+2)
        inc     hl                  ; (+3)
        jr      5$
4$:     inc     hl                  ; skip path: hl at +1 -> +3
        inc     hl
5$:     inc     hl                  ; next record
        ld      a,e
        add     a,#4
        ld      e,a
        dec     b
        jr      nz,1$
        ret

; ---------------------------------------------------------------- bolts that left the playfield (pool_y > 140: yb > 204)
_cull_bolts::
        ld      hl,#_bolts
        ld      de,#0xC060
        ld      b,#6
1$:     ld      a,(hl+)
        or      a,a
        jr      z,3$
        ld      a,(hl)              ; yb
        cp      a,#205
        jr      c,3$
        xor     a,a
        ld      (de),a
        dec     hl
        ld      (hl+),a
3$:     inc     hl
        inc     hl
        inc     hl
        ld      a,e
        add     a,#4
        ld      e,a
        dec     b
        jr      nz,1$
        ret

; spawn_bolt: in d = xb, e = yb of the new bolt. First free bolt (lowest index) takes it; nothing when all six are in use. Keeps bc, hl.
spawn_bolt:
        push    hl
        push    bc
        ld      hl,#_bolts
        ld      b,#6
        ld      c,#0x60
1$:     ld      a,(hl)
        or      a,a
        jr      z,2$
        inc     hl
        inc     hl
        inc     hl
        inc     hl
        ld      a,c
        add     a,#4
        ld      c,a
        dec     b
        jr      nz,1$
        jr      9$
2$:     ld      (hl),#1
        inc     hl
        ld      a,e
        ld      (hl+),a             ; yb
        ld      a,d
        ld      (hl+),a             ; xb
        xor     a,a
        ld      (hl),a              ; yf
        ld      h,#0xC0
        ld      l,c
        ld      a,e
        sub     a,#48
        ld      (hl+),a             ; OAM y
        ld      a,d
        sub     a,#56
        ld      (hl),a              ; OAM x
9$:     pop     bc
        pop     hl
        ret

; ---------------------------------------------------------------- saucers: move, then what they do (age, zig-zag, fire, leave), then their objects
;   kind 0 and 2 only fall (their x never changes after the spawn, which wrote it; their age is never looked at): a short path. Kind 1 zig-zags and fires: the long path.
_upd_foes::
        ld      hl,#_foes
        ld      de,#0xC020
        ld      b,#8
1$:     ld      a,(hl+)             ; on
        or      a,a
        jp      z,94$
        ld      a,(hl)              ; kind
        dec     a
        jr      z,100$
        inc     hl
        inc     hl
        inc     hl
        inc     hl                  ; yf (+5)
        ld      a,(hl)
        inc     hl
        inc     hl                  ; vy (+7)
        add     a,(hl)
        ld      c,a
        and     a,#15
        dec     hl
        dec     hl                  ; yf
        ld      (hl-),a             ; yf; hl at yb (+4)
        ld      a,c
        swap    a
        and     a,#15
        add     a,(hl)
        ld      (hl),a              ; yb
        cp      a,#195              ; pool_y > 130: leaves
        jr      nc,96$
        sub     a,#48
        ld      (de),a              ; y0
        inc     e
        inc     e
        inc     e
        inc     e
        ld      (de),a              ; y1
        dec     e
        dec     e
        dec     e
        dec     e
        ld      a,l                 ; next record: hl (at +4) += 8, de += 8
        add     a,#8
        ld      l,a
        jr      nc,95$
        inc     h
95$:    ld      a,e
        add     a,#8
        ld      e,a
        dec     b
        jr      nz,1$
        ret
96$:    dec     hl
        dec     hl
        dec     hl
        dec     hl                  ; on
        xor     a,a
        ld      (hl),a
        ld      (de),a              ; both objects off
        inc     e
        inc     e
        inc     e
        inc     e
        ld      (de),a
        dec     e
        dec     e
        dec     e
        dec     e
        jr      91$
94$:    dec     hl                  ; dead: hl back at its base
91$:    ld      a,l                 ; next record: hl (at base) += 12, de += 8
        add     a,#12
        ld      l,a
        jr      nc,92$
        inc     h
92$:    ld      a,e
        add     a,#8
        ld      e,a
        dec     b
        jp      nz,1$
        ret

; ---- kind 1 (hl at +1)
100$:   dec     hl                  ; base
        push    hl
        push    de
        push    bc
        inc     hl
        inc     hl                  ; xb (+2)
        inc     hl
        ld      a,(hl)              ; xf (+3)
        inc     hl
        inc     hl
        inc     hl                  ; vx (+6)
        add     a,(hl)              ; xf + vx (signed byte)
        dec     hl
        dec     hl
        dec     hl                  ; xf
        bit     7,a
        jr      z,111$
        add     a,#16               ; negative: borrow one pixel
        ld      (hl-),a
        dec     (hl)
        jr      110$
111$:   cp      a,#16
        jr      c,113$
        sub     a,#16               ; carry one pixel
        ld      (hl-),a
        inc     (hl)
        jr      110$
113$:   ld      (hl-),a             ; hl at xb (+2)
110$:   inc     hl
        inc     hl                  ; yb (+4)
        inc     hl                  ; yf (+5)
        ld      a,(hl)
        inc     hl
        inc     hl                  ; vy (+7)
        add     a,(hl)
        push    af
        and     a,#15
        dec     hl
        dec     hl                  ; yf
        ld      (hl-),a             ; yf; hl at yb (+4)
        pop     af
        swap    a
        and     a,#15
        add     a,(hl)
        ld      (hl),a              ; yb
        inc     hl
        inc     hl
        inc     hl
        inc     hl                  ; age (+8)
        inc     (hl)
        ld      a,(hl)              ; age
        and     a,#31
        jr      nz,121$
        dec     hl
        dec     hl                  ; vx (+6)
        ld      a,(hl)
        cpl
        inc     a
        ld      (hl),a              ; vx = 256 - vx
        inc     hl
        inc     hl                  ; age
121$:   ld      a,(hl)
        and     a,#63
        cp      a,#40
        jr      nz,120$
        push    hl
        dec     hl
        dec     hl
        dec     hl
        dec     hl                  ; yb (+4)
        ld      a,(hl)
        add     a,#14
        ld      e,a
        dec     hl
        dec     hl                  ; xb (+2)
        ld      a,(hl)
        add     a,#4
        ld      d,a
        call    spawn_bolt
        pop     hl                  ; age (+8)
120$:   dec     hl
        dec     hl
        dec     hl
        dec     hl                  ; yb (+4)
        ld      a,(hl)
        cp      a,#195              ; pool_y > 130: leaves
        jr      c,130$
        dec     hl
        dec     hl
        dec     hl
        dec     hl                  ; on
        xor     a,a
        ld      (hl),a
        pop     bc
        pop     de
        ld      (de),a              ; both objects off
        inc     e
        inc     e
        inc     e
        inc     e
        ld      (de),a
        dec     e
        dec     e
        dec     e
        dec     e
        jr      190$
130$:   pop     bc
        pop     de
        sub     a,#48               ; a = yb
        ld      (de),a              ; y0
        inc     e
        inc     e
        inc     e
        inc     e
        ld      (de),a              ; y1
        dec     hl
        dec     hl                  ; xb
        ld      a,(hl)
        sub     a,#48
        inc     e
        ld      (de),a              ; x1 (+5)
        sub     a,#8
        dec     e
        dec     e
        dec     e
        dec     e
        ld      (de),a              ; x0 (+1)
        dec     e
190$:   pop     hl
        jp      91$

; ---------------------------------------------------------------- shots against saucers: for each shot (lowest first) the first saucer whose box it overlaps.
;   shot box (x+1, y-1, 4, 6), saucer box (x, y, 14, 14): both are in the same bias, so dx = xs + 1 - xf in -3..13 and dy = ys - 1 - yf in -5..13.
;   The shot dies; the saucer loses a hit point and dies at 0 (score += 10 + 10 * kind). Returns a = 1 when a saucer died, else 0.
_hits::
        ld      hl,#_shots
        ld      de,#0xC008
        ld      b,#6
        xor     a,a
        ld      (_hit_kill),a
1$:     ld      a,(hl)
        or      a,a
        jp      z,80$
        push    hl
        push    de
        push    bc
        inc     hl
        ld      a,(hl+)             ; yb
        add     a,#4
        ld      e,a                 ; e = ya + 5 (ya = yb - 1)
        ld      a,(hl)              ; xb
        add     a,#4
        ld      d,a                 ; d = xa + 3 (xa = xb + 1)
        ld      hl,#_foes
        ld      b,#8
2$:     ld      a,(hl)
        or      a,a
        jr      z,4$
        inc     hl
        inc     hl                  ; xb (+2)
        ld      a,d
        sub     a,(hl)
        cp      a,#17
        jr      nc,3$
        inc     hl
        inc     hl                  ; yb (+4)
        ld      a,e
        sub     a,(hl)
        cp      a,#19
        jr      c,50$
        dec     hl
        dec     hl
3$:     dec     hl
        dec     hl
4$:     ld      a,l
        add     a,#12
        ld      l,a
        jr      nc,5$
        inc     h
5$:     dec     b
        jr      nz,2$
        pop     bc                  ; no hit
        pop     de
        pop     hl
        jr      80$
50$:    dec     hl                  ; the saucer: hl back to its base
        dec     hl
        dec     hl
        dec     hl
        ld      a,#8
        sub     a,b
        sla     a
        sla     a
        sla     a
        add     a,#0x20
        ld      c,a                 ; c = its OAM offset
        ld      de,#9
        add     hl,de               ; hp (+9)
        dec     (hl)
        jr      nz,60$
        ld      de,#-9
        add     hl,de               ; on
        xor     a,a
        ld      (hl),a
        inc     hl
        ld      a,(hl)              ; kind
        ld      d,a
        add     a,a
        add     a,a
        add     a,d
        add     a,a
        add     a,#10               ; 10 + 10 * kind
        ld      hl,#_score
        add     a,(hl)
        ld      (hl+),a
        ld      a,(hl)
        adc     a,#0
        ld      (hl),a
        ld      h,#0xC0
        ld      l,c
        xor     a,a
        ld      (hl),a              ; its two objects off
        ld      a,l
        add     a,#4
        ld      l,a
        xor     a,a
        ld      (hl),a
        ld      a,#1
        ld      (_hit_kill),a
60$:    pop     bc
        pop     de
        pop     hl
        xor     a,a
        ld      (hl),a              ; the shot dies
        ld      (de),a
80$:    inc     hl
        inc     hl
        inc     hl
        inc     hl
        ld      a,e
        add     a,#4
        ld      e,a
        dec     b
        jp      nz,1$
        ld      a,(_hit_kill)
        ret

; ---------------------------------------------------------------- the ship against saucers (box 8x8 at px+4, py+4 against 14x14) and bolts (6x8 at px+5, py+4 against 6x6). a = 1 when hit.
_hit_player::
        ld      a,(_px)
        add     a,#68
        ld      d,a                 ; d = px + 4 (+64)
        ld      a,(_py)
        add     a,#68
        ld      e,a                 ; e = py + 4
        ld      hl,#_foes
        ld      b,#8
1$:     ld      a,(hl)
        or      a,a
        jr      z,3$
        inc     hl
        inc     hl
        ld      a,d
        sub     a,(hl)              ; xb
        add     a,#7
        cp      a,#21
        jr      nc,2$
        inc     hl
        inc     hl
        ld      a,e
        sub     a,(hl)              ; yb
        add     a,#7
        cp      a,#21
        jr      c,9$
        dec     hl
        dec     hl
2$:     dec     hl
        dec     hl
3$:     ld      a,l
        add     a,#12
        ld      l,a
        jr      nc,4$
        inc     h
4$:     dec     b
        jr      nz,1$
        ld      hl,#_bolts
        ld      a,d
        inc     a
        ld      d,a                 ; d = px + 5
        ld      b,#6
5$:     ld      a,(hl+)             ; on
        or      a,a
        jr      z,7$
        ld      a,e
        sub     a,(hl)              ; yb
        add     a,#7
        cp      a,#13
        jr      nc,7$
        inc     hl
        ld      a,d
        sub     a,(hl)              ; xb
        add     a,#5
        cp      a,#11
        jr      c,9$
        dec     hl
7$:     inc     hl
        inc     hl
        inc     hl
        dec     b
        jr      nz,5$
        xor     a,a
        ret
9$:     ld      a,#1
        ret

; ---------------------------------------------------------------- VLY-1's xorshift32 on the four bytes of prng (x ^= x << 13; x ^= x >> 17; x ^= x << 5), then (x >> 16) % mq_m (16-bit by 8-bit, shift and subtract). Returns a.
_vrand::
        ld      hl,#_prng
        ld      a,(hl+)
        ld      d,a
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
        srl     a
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
        ld      hl,#_prng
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
        ld      b,a                 ; bc = x >> 16
        dec     hl
        ld      c,(hl)
        ld      a,(_mq_m)
        ld      e,a
        ld      h,b
        ld      l,c                 ; hl = dividend, e = divisor
        xor     a,a
        ld      b,#16
7$:     add     hl,hl
        rla
        jr      c,8$
        cp      a,e
        jr      c,9$
8$:     sub     a,e
        inc     l
9$:     dec     b
        jr      nz,7$
        ret

        .area   _DATA
_hit_kill:
        .ds     1
