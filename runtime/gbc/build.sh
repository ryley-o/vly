#!/bin/bash
# usage: build.sh <out dir> <name> <game.c> [more game .c files]          (extra include dirs: VGB_INC="dir1 dir2")
#   Builds the VLY-1 Game Boy Color runtime (this folder) and links it with the game's C files into <out dir>/<name>.gb (the code image, 32 KB of banks 0-1
#   plus whatever the game's own packaging adds) and <out dir>/<name>.map (the linker map `vly test --target gbc` reads variable addresses from).
#   Needs SDCC 4.2 (apt-get install sdcc), sdar, makebin. No GBDK.
#   Environment: EXTRA_OBJS (more .rel files to link, e.g. game assembly), SDCC_OPT (default "--opt-code-speed --max-allocs-per-node 50000"), VGB_CFLAGS (extra, library only), GAME_CFLAGS (extra, game files only, e.g. -Dstatic= to keep static names in the map),
#                FIRST_OBJS (.rel files linked right after vgb_core, i.e. into bank 0: code that must stay visible while another bank is switched in), LINK_FLAGS (extra linker options, e.g. -Wl-b_BANK2=0x24000 puts area BANK2 in ROM bank 2), MAKEBIN_FLAGS (default "-yC -yt 0x1B -ya 1 -yo 2": colour only, MBC5 + RAM + battery, 2 ROM banks), VGB_TITLE (header title, default GAME).
#   Library objects are rebuilt only when their source or vgb.h is newer; the library is an archive, so parts a game never calls (the font, the music
#   engine) are not linked in.
set -e
OUT="$1"; NAME="$2"; shift 2
[ -n "$OUT" ] && [ -n "$NAME" ] && [ $# -ge 1 ] || { sed -n 2,10p "$0"; exit 2; }
HERE="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT/lib"
OPT="${SDCC_OPT:---opt-code-speed --max-allocs-per-node 50000}"
INC="-I$HERE"; for d in $VGB_INC; do INC="$INC -I$d"; done
LIBOBJS="vgb_gfx vgb_gfx_a vgb_spr vgb_spr_a vgb_ents vgb_ents_a vgb_snd vgb_snd_a vgb_font vgb_rand vgb_rand_a"
need() { [ ! -f "$1" ] || [ "$2" -nt "$1" ] || [ "$HERE/vgb.h" -nt "$1" ]; }
if need "$OUT/lib/crt0.rel" "$HERE/crt0.s"; then (cd "$OUT/lib" && cp "$HERE/crt0.s" . && sdasgb -plosgff crt0.rel crt0.s); fi
if need "$OUT/lib/vgb_spr_a.rel" "$HERE/vgb_spr_a.s"; then (cd "$OUT/lib" && cp "$HERE/vgb_spr_a.s" . && sdasgb -plosgff vgb_spr_a.rel vgb_spr_a.s); fi
if need "$OUT/lib/vgb_gfx_a.rel" "$HERE/vgb_gfx_a.s"; then (cd "$OUT/lib" && cp "$HERE/vgb_gfx_a.s" . && sdasgb -plosgff vgb_gfx_a.rel vgb_gfx_a.s); fi
if need "$OUT/lib/vgb_snd_a.rel" "$HERE/vgb_snd_a.s"; then (cd "$OUT/lib" && cp "$HERE/vgb_snd_a.s" . && sdasgb -plosgff vgb_snd_a.rel vgb_snd_a.s); fi
if need "$OUT/lib/vgb_rand_a.rel" "$HERE/vgb_rand_a.s"; then (cd "$OUT/lib" && cp "$HERE/vgb_rand_a.s" . && sdasgb -plosgff vgb_rand_a.rel vgb_rand_a.s); fi
if need "$OUT/lib/vgb_ents_a.rel" "$HERE/vgb_ents.s"; then (cd "$OUT/lib" && cp "$HERE/vgb_ents.s" vgb_ents_a.s && sdasgb -plosgff vgb_ents_a.rel vgb_ents_a.s); fi
for f in vgb_core $(echo $LIBOBJS | sed 's/vgb_spr_a//; s/vgb_ents_a//; s/vgb_gfx_a//; s/vgb_snd_a//; s/vgb_rand_a//'); do
  if need "$OUT/lib/$f.rel" "$HERE/$f.c"; then sdcc -msm83 $OPT $VGB_CFLAGS $INC -c "$HERE/$f.c" -o "$OUT/lib/$f.rel" 2>&1 | grep -v "^$" || true; fi
done
rm -f "$OUT/lib/libvgb.lib"; (cd "$OUT/lib" && sdar -rc libvgb.lib $(for f in $LIBOBJS; do echo $f.rel; done))
OBJS=""
for g in "$@"; do
  b="$(basename "$g" .c)"
  FL=""; [ -f "$g.flags" ] && FL="$(cat "$g.flags")"        # a file `x.c.flags` next to x.c adds compiler options for that file (e.g. --codeseg BANK2: code in another ROM bank)
  sdcc -msm83 $OPT $GAME_CFLAGS $FL $INC -c "$g" -o "$OUT/$b.rel"
  OBJS="$OBJS $OUT/$b.rel"
done
# link order: crt0 (vectors), vgb_core (rom_copy must be in bank 0), the game, then the library archive
sdcc -msm83 --no-std-crt0 --code-loc 0x0180 --data-loc 0xC0A0 -Wl-m -Wl-y $LINK_FLAGS -o "$OUT/$NAME.ihx" "$OUT/lib/crt0.rel" "$OUT/lib/vgb_core.rel" $FIRST_OBJS $OBJS $EXTRA_OBJS "$OUT/lib/libvgb.lib"
makebin -Z ${MAKEBIN_FLAGS:--yC -yt 0x1B -ya 1 -yo 2} -yn "${VGB_TITLE:-GAME}" "$OUT/$NAME.ihx" "$OUT/$NAME.gb"
grep -E "^_CODE|^_DATA|^_INITIALIZED|^_HOME" "$OUT/$NAME.map" | head -4
