; vgb_ents.s: ents_build(): write the objects of every active record of every entity list into shadow OAM (see vgb_ents.c).
;   EntList { u8 n; u8 flags (bit 1: THIN: may be drawn at half rate); u8 stride; u8 pad; void *base; } (6 bytes)
;   record: { u8 on; u8 tile; u8 attr; u8 fl (bit 0: 16x16, bit 1: not drawn); u8 xb; u8 yb; ... }  xb, yb = pixel position + 64 as a byte, saturated (0 or 255 = far off screen)
; Registers while a list is walked: de = record, b = records left, c = stride, hl = OAM write pointer (0xC0nn) for the whole build; `ent` keeps de and bc and advances hl.
; "On screen" is then two 8-bit compares: an object 8 wide is visible for x in -7..159 (xb 57..223), a 16-tall one for y in -15..143 (yb 49..207).
        .module vgb_ents
        .globl  _ents_build
        .globl  _ents_tab
        .globl  _ents_nl
        .globl  _ents_thin
        .globl  _ents_phase
        .globl  _ents_prev
        .globl  _ent_sc
        .globl  _ent_max3
HR_F    = 0x92                              ; record flags (high RAM 0xFF90..; the OAM DMA stub lives at 0xFF80)
HR_O    = 0x94                              ; OAM write offset while a list descriptor is read
HR_FLG  = 0x97                              ; current list flags
HR_STR  = 0x98                              ; current list stride
        .area   _CODE

; ent: an active record at de (on != 0). Keeps de, bc; advances hl.
ent:
        push    de
        push    bc
        inc     de
        ld      a,(de)
        inc     de
        ld      b,a                         ; b = tile
        ld      a,(de)
        inc     de
        ld      c,a                         ; c = attribute
        ld      a,(de)
        inc     de
        bit     1,a                         ; fl bit 1: not drawn
        jp      nz,90$
        ldh     (HR_F),a
        ld      a,l
        cp      a,#153                      ; room for two objects?
        jp      nc,88$
        ld      a,(de)
        inc     de
        push    af                          ; xb
        ld      a,(de)                      ; yb: on screen when 49 <= yb <= 207
        sub     a,#49
        cp      a,#159
        jp      nc,89$
        inc     a
        ld      d,a                         ; d = OAM y = yb - 48
        pop     af
        ld      e,a                         ; e = xb
        ldh     a,(HR_F)
        bit     0,a
        jr      nz,20$
        ld      a,e                         ; ---- 8x8 (an 8x16 object with a blank lower half): visible when xb in 57..223
        sub     a,#57
        cp      a,#167
        jp      nc,90$
        ld      a,d
        ld      (hl+),a
        ld      a,e
        sub     a,#56
        ld      (hl+),a
        ld      a,b
        ld      (hl+),a
        ld      a,c
        ld      (hl+),a
        jp      90$
20$:    bit     5,c                         ; ---- 16x16: the right half's tile is tile + 2
        jr      nz,30$
        ld      a,e                         ; left half at x
        sub     a,#57
        cp      a,#167
        jr      nc,21$
        ld      a,d
        ld      (hl+),a
        ld      a,e
        sub     a,#56
        ld      (hl+),a
        ld      a,b
        ld      (hl+),a
        ld      a,c
        ld      (hl+),a
21$:    ld      a,e                         ; right half at x + 8
        sub     a,#49
        cp      a,#167
        jp      nc,90$
        ld      a,d
        ld      (hl+),a
        ld      a,e
        sub     a,#48
        ld      (hl+),a
        ld      a,b
        add     a,#2
        ld      (hl+),a
        ld      a,c
        ld      (hl+),a
        jp      90$
30$:    ld      a,e                         ; flipped in X: the left half's tile goes to the right
        sub     a,#49
        cp      a,#167
        jr      nc,31$
        ld      a,d
        ld      (hl+),a
        ld      a,e
        sub     a,#48
        ld      (hl+),a
        ld      a,b
        ld      (hl+),a
        ld      a,c
        ld      (hl+),a
31$:    ld      a,e
        sub     a,#57
        cp      a,#167
        jp      nc,90$
        ld      a,d
        ld      (hl+),a
        ld      a,e
        sub     a,#56
        ld      (hl+),a
        ld      a,b
        add     a,#2
        ld      (hl+),a
        ld      a,c
        ld      (hl+),a
        jp      90$
89$:    pop     af                          ; off screen
        jp      90$
88$:    ld      l,#160                      ; OAM is full: nothing more is written
90$:    pop     bc
        pop     de
        ret

_ents_build::
        ld      hl,#0xC000
        ld      a,(_ents_tab)
        ld      (_ent_sc+9),a
        ld      a,(_ents_tab+1)
        ld      (_ent_sc+10),a
        ld      a,(_ents_nl)
        ld      (_ent_sc+8),a
        or      a,a
        jp      z,9$
10$:    ld      a,l                         ; the next list descriptor
        ldh     (HR_O),a
        ld      a,(_ent_sc+9)
        ld      l,a
        ld      a,(_ent_sc+10)
        ld      h,a
        ld      d,h
        ld      e,l
        ld      bc,#6
        add     hl,bc
        ld      a,l
        ld      (_ent_sc+9),a
        ld      a,h
        ld      (_ent_sc+10),a
        ld      h,d
        ld      l,e
        ld      a,(hl+)
        ld      b,a                         ; n
        ld      a,(hl+)
        ldh     (HR_FLG),a
        ld      a,(hl+)
        ldh     (HR_STR),a
        inc     hl
        ld      a,(hl+)
        ld      e,a
        ld      a,(hl)
        ld      d,a                         ; de = first record
        ld      h,#0xC0
        ldh     a,(HR_O)
        ld      l,a
        ldh     a,(HR_FLG)
        and     a,#2
        jr      z,20$
        ld      a,(_ents_thin)
        or      a,a
        jr      z,20$
        ld      a,(_ents_phase)             ; half rate: every other record, from record 0 or 1
        or      a,a
        jr      z,21$
        ldh     a,(HR_STR)
        add     a,e
        ld      e,a
        jr      nc,23$
        inc     d
23$:    srl     b
        jr      22$
21$:    inc     b
        srl     b
22$:    ldh     a,(HR_STR)
        add     a,a
        ldh     (HR_STR),a
20$:    ld      a,b
        or      a,a
        jr      z,31$
        ldh     a,(HR_STR)
        ld      c,a
30$:    ld      a,(de)
        or      a,a
        jr      z,32$
        call    ent
32$:    ld      a,e
        add     a,c
        ld      e,a
        jr      nc,33$
        inc     d
33$:    dec     b
        jr      nz,30$
31$:    ld      a,(_ent_sc+8)
        dec     a
        ld      (_ent_sc+8),a
        jp      nz,10$
9$:     ld      a,l                         ; hide what the last build wrote beyond this one
        ld      (_ent_sc+5),a
        ld      e,a
        ld      d,#0xC0
        ld      a,(_ents_prev)
        sub     a,e
        jr      z,41$
        jr      c,41$
        srl     a
        srl     a
        ld      b,a
        xor     a,a
42$:    ld      (de),a
        inc     e
        inc     e
        inc     e
        inc     e
        dec     b
        jr      nz,42$
41$:    ld      a,(_ent_sc+5)
        ld      (_ents_prev),a
        ret

; ents_crowd: after ents_build: when more than 10 objects were written, count them per band of 8 lines (by OAM y >> 3) and return in ent_max3 the most objects in three adjacent bands
; (an upper bound for the objects on one scanline); 0 when there are 10 or fewer.
        .globl  _ents_crowd
_ents_crowd::
        ld      a,(_ent_sc+5)
        cp      a,#44                       ; 11 objects = 44 bytes
        jr      nc,1$
        xor     a,a
        ld      (_ent_max3),a
        ret
1$:     srl     a
        srl     a
        ld      b,a                         ; b = objects
        xor     a,a
        ld      hl,#0xFFA0                  ; the bands live in high RAM 0xFFA0..0xFFB5 (inc (hl) with h fixed: no 16-bit pointer arithmetic per object)
        ld      c,#22
2$:     ld      (hl+),a
        dec     c
        jr      nz,2$
        ld      de,#0xC000
        ld      h,#0xFF
3$:     ld      a,(de)                      ; OAM y
        inc     e
        inc     e
        inc     e
        inc     e
        srl     a
        srl     a
        srl     a
        add     a,#0xA0
        ld      l,a
        inc     (hl)
        dec     b
        jr      nz,3$
        ld      hl,#0xFFA0                  ; the most objects in three adjacent bands
        ld      a,(hl+)
        ld      e,a
        ld      a,(hl+)
        ld      d,a
        ld      c,#0
4$:     ld      a,(hl+)
        ld      b,a
        add     a,d
        add     a,e
        cp      a,c
        jr      c,5$
        ld      c,a
5$:     ld      e,d
        ld      d,b
        ld      a,l
        cp      a,#0xB6
        jr      nz,4$
        ld      a,c
        ld      (_ent_max3),a
        ret
