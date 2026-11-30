; crt0.s (VLY-1 Game Boy Color runtime): start-up for SDCC (sm83). Vectors, VBlank counter, WRAM clear, initialised data copy, OAM DMA stub, queued map writes, palette flush.
; Game independent. Link it FIRST (it holds the vectors and the header area), then vgb_core.c (rom_copy must sit in bank 0).
        .globl  _main
        .globl  _vbl_count
        .area   _HEADER (ABS)
        .org    0x00
        reti
        .org    0x08
        reti
        .org    0x10
        reti
        .org    0x18
        reti
        .org    0x20
        reti
        .org    0x28
        reti
        .org    0x30
        reti
        .org    0x38
        reti
        .org    0x40                    ; VBlank
        jp      vbl_isr
        .org    0x48                    ; STAT
        reti
        .org    0x50                    ; timer
        reti
        .org    0x58                    ; serial
        reti
        .org    0x60                    ; joypad
        reti
        .org    0x100
        nop
        jp      init
        .org    0x150
init:
        di
        ld      sp,#0xdfff
        ; clear all of WRAM bank 0 (0xC000..0xCFFF) and bank 1 (0xD000..0xDFFF) except the stack top
        ld      hl,#0xc000
        ld      bc,#0x1f00
1$:     xor     a,a
        ld      (hl+),a
        dec     bc
        ld      a,b
        or      a,c
        jr      nz,1$
        ; copy the OAM DMA stub to HRAM (0xFF80)
        ld      hl,#dma_src
        ld      de,#0xff80
        ld      b,#(dma_end-dma_src)
2$:     ld      a,(hl+)
        ld      (de),a
        inc     de
        dec     b
        jr      nz,2$
        ld      a,#1                    ; MBC5: make sure bank 1 is mapped at 0x4000 (code spills past 16 KB)
        ld      (0x2000),a
        call    gsinit
        call    _main
3$:     halt
        jr      3$

        .area   _HOME
        .area   _CODE
        .area   _INITIALIZER
        .area   _GSINIT
        .area   _GSFINAL
        .area   _DATA
        .area   _INITIALIZED
        .area   _BSEG
        .area   _BSS
        .area   _HEAP

        .area   _CODE
vbl_isr:
        push    af
        push    hl
        ld      hl,#_vbl_count
        inc     (hl)
        pop     hl
        pop     af
        reti

        .globl  _vgb_frame_end
        .globl  _vgb_frame_begin
_vgb_frame_begin::                      ; called at the start of every game frame, just before the pad is read: empty; `vly test --target gbc` hooks this address to press the recorded buttons for exactly that frame
        ret
_vgb_frame_end::                        ; called once after every game frame (and the frame counter): empty; `vly test --target gbc` hooks this address to read memory between two frames
        ret

; OAM DMA from 0xC000: copied to HRAM; call 0xFF80 (during VBlank). Needs ~160 cycles with the CPU idle in HRAM.
dma_src:
        ld      a,#0xc0
        ldh     (0x46),a
        ld      a,#40
4$:     dec     a
        jr      nz,4$
        ret
dma_end:

; void cells_flush(u8 maxn)  (A = maxn): write queued map cells (tile to VRAM bank 0, attribute to bank 1) while LY is in VBlank (144..152).
; Queue entry = 4 bytes: address (lo, hi), tile, attribute. cq_head / cq_tail are 8-bit ring indices of the 256-entry queue _cq.
        .globl  _cells_flush
        .globl  _cq
        .globl  _cq_head
        .globl  _cq_tail
_cells_flush::
        ld      b,a
1$:     ld      a,b
        or      a,a
        ret     z
        ld      a,(_cq_head)
        ld      c,a
        ld      a,(_cq_tail)
        cp      a,c
        ret     z
        ldh     a,(0x44)
        cp      a,#144
        ret     c
        cp      a,#153
        ret     nc
        ld      l,c
        ld      h,#0
        add     hl,hl
        add     hl,hl
        ld      de,#_cq
        add     hl,de
        ld      a,(hl+)
        ld      e,a
        ld      a,(hl+)
        ld      d,a
        ld      a,(hl+)
        ld      c,a
        ld      h,(hl)
        xor     a,a
        ldh     (0x4F),a
        ld      a,c
        ld      (de),a
        ld      a,#1
        ldh     (0x4F),a
        ld      a,h
        ld      (de),a
        xor     a,a
        ldh     (0x4F),a
        ld      hl,#_cq_head
        inc     (hl)
        dec     b
        jr      1$


; void cell_commit(void): the hot path of set_cell / set_wcell. Arguments in globals: sc_col, sc_row, sc_lo (tile low byte), sc_attr (Game Boy
; attribute byte: palette | tile bit 8 << 3 | flipx << 5 | flipy << 6 | priority << 7), sc_win (0 background, 1 window).
; Compares with the shadow map (sh_lo, sh_at: the 32x32 background cells at index row*32+col, then the window cells at 1024 + row*32+col);
; only a changed cell is queued (LCD on) or written at once (LCD off).
        .globl  _cell_commit
        .globl  _sc_col
        .globl  _sc_row
        .globl  _sc_lo
        .globl  _sc_attr
        .globl  _sc_win
        .globl  _sh_lo
        .globl  _sh_at
_cell_commit::
        ld      a,(_sc_row)                 ; hl = row*32 + col
        ld      l,a
        ld      h,#0
        add     hl,hl
        add     hl,hl
        add     hl,hl
        add     hl,hl
        add     hl,hl
        ld      a,(_sc_col)
        ld      c,a
        ld      b,#0
        add     hl,bc
        push    hl                          ; [i]
        ld      a,(_sc_win)
        or      a,a
        jr      z,1$
        ld      de,#0x9C00                  ; window: VRAM address 0x9C00 + i, shadow index 1024 + i
        add     hl,de
        pop     de
        push    hl                          ; [addr]
        ld      hl,#1024
        add     hl,de
        jr      2$
1$:     ld      de,#0x9800                  ; background: VRAM address 0x9800 + i, shadow index i
        add     hl,de
        pop     de
        push    hl                          ; [addr]
        ld      h,d
        ld      l,e
2$:     push    hl                          ; [addr, idx]
        ld      de,#_sh_lo
        add     hl,de
        ld      a,(hl)
        ld      b,a
        ld      a,(_sc_lo)
        cp      a,b
        jr      nz,9$
        pop     hl
        push    hl
        ld      de,#_sh_at
        add     hl,de
        ld      a,(hl)
        ld      b,a
        ld      a,(_sc_attr)
        cp      a,b
        jr      nz,9$
        pop     hl                          ; unchanged: nothing to do
        pop     de
        ret
9$:     pop     hl                          ; changed: update the shadow
        push    hl
        ld      de,#_sh_lo
        add     hl,de
        ld      a,(_sc_lo)
        ld      (hl),a
        pop     hl
        ld      de,#_sh_at
        add     hl,de
        ld      a,(_sc_attr)
        ld      (hl),a
        pop     de                          ; de = VRAM address
        ldh     a,(0x40)
        bit     7,a
        jr      z,10$                       ; LCD off: write now
        ld      a,(_cq_tail)                ; LCD on: append (addr, tile, attr) to the queue
        ld      l,a
        ld      h,#0
        add     hl,hl
        add     hl,hl
        ld      bc,#_cq
        add     hl,bc
        ld      a,e
        ld      (hl+),a
        ld      a,d
        ld      (hl+),a
        ld      a,(_sc_lo)
        ld      (hl+),a
        ld      a,(_sc_attr)
        ld      (hl),a
        ld      hl,#_cq_tail
        inc     (hl)
        ret
10$:    xor     a,a
        ldh     (0x4F),a
        ld      a,(_sc_lo)
        ld      (de),a
        ld      a,#1
        ldh     (0x4F),a
        ld      a,(_sc_attr)
        ld      (de),a
        xor     a,a
        ldh     (0x4F),a
        ret

; u8 pal_flush(void): copy ONE dirty palette half (bit 0 of pal_dirty = the 32 background colours _pal_bg, bit 1 = the 32 sprite colours _pal_obj;
; 64 bytes, about 1,100 clock cycles) into colour RAM. Call in VBlank only. Returns 1 if it wrote something.
        .globl  _pal_flush
        .globl  _pal_dirty
        .globl  _pal_bg
        .globl  _pal_obj
_pal_flush::
        ld      a,(_pal_dirty)
        bit     0,a
        jr      z,2$
        and     a,#0xFE
        ld      (_pal_dirty),a
        ld      a,#0x80
        ldh     (0x68),a
        ld      hl,#_pal_bg
        ld      c,#0x69
        jr      4$
2$:     bit     1,a
        jr      z,3$
        and     a,#0xFD
        ld      (_pal_dirty),a
        ld      a,#0x80
        ldh     (0x6A),a
        ld      hl,#_pal_obj
        ld      c,#0x6B
4$:     ld      b,#8
5$:     ld      a,(hl+)
        ldh     (c),a
        ld      a,(hl+)
        ldh     (c),a
        ld      a,(hl+)
        ldh     (c),a
        ld      a,(hl+)
        ldh     (c),a
        ld      a,(hl+)
        ldh     (c),a
        ld      a,(hl+)
        ldh     (c),a
        ld      a,(hl+)
        ldh     (c),a
        ld      a,(hl+)
        ldh     (c),a
        dec     b
        jr      nz,5$
        ld      a,#1
        ret
3$:     xor     a,a
        ret

        .area   _GSINIT
gsinit::
        ld      de,#s__INITIALIZED
        ld      hl,#s__INITIALIZER
        ld      bc,#l__INITIALIZER
5$:     ld      a,b
        or      a,c
        jr      z,6$
        ld      a,(hl+)
        ld      (de),a
        inc     de
        dec     bc
        jr      5$
6$:
        .area   _GSFINAL
        ret
