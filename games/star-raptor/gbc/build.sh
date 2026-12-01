#!/bin/bash
# usage: build.sh [out dir]    Builds the Game Boy Color port of STAR RAPTOR: art and tables converted from ../src and ../assets, the shared runtime (vly/runtime/gbc), star.c,
#   then the ROM: <out dir>/star-raptor.gbc and the linker map <out dir>/star-raptor.map (the tests read variable addresses from it). Needs SDCC 4.2, Python 3, Node.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"; VLY="$(cd "$HERE/../../.." && pwd)"
OUT="${1:-$HERE/build}"; GEN="$OUT/gen"; mkdir -p "$GEN"
T="$VLY/tools/gbc"
python3 "$T/art2gb.py" "$VLY/games/star-raptor/assets/art.tiles" --vly "$VLY" --out "$GEN" --sprite-singles pshot,ebullet,item_p,item_b,item_s,streak,flame0,flame1
python3 "$T/vlydata2c.py" "$GEN/stardata.h" "$VLY/games/star-raptor/src/main.vly" --vly "$VLY"
node -e "const q=Array.from({length:65},(_,i)=>Math.round(256*Math.sin((i*Math.PI)/128)));console.log('#define SINQ '+q.join(','))" >> "$GEN/stardata.h"      # VLY-1's sin() table (std library)
python3 "$T/mkrom.py" layout "$GEN"
echo '#include <stdint.h>' > "$GEN/romdata_inc.h"; cat "$GEN/romdata.h" >> "$GEN/romdata_inc.h"
(cd "$OUT" && cp "$HERE/src/star_a.s" . && sdasgb -plosgff star_a.rel star_a.s)
(cd "$OUT" && cp "$HERE/src/star_a.s" . && sdasgb -plosgff star_a.rel star_a.s)      # the assembly hot loops
VGB_CFLAGS="-DVGB_WIN_ROWS=18" GAME_CFLAGS="-DVGB_WIN_ROWS=18 -Dstatic= ${GAME_PROF:+-DPROF}" VGB_INC="$GEN" VGB_TITLE=STARRAPTOR \
    EXTRA_OBJS="$OUT/star_a.rel" bash "$VLY/runtime/gbc/build.sh" "$OUT" star-raptor "$HERE/src/star.c"
cp "$OUT/star-raptor.gb" "$OUT/code.gb"
VGB_TITLE=STARRAPTOR python3 "$T/mkrom.py" stitch "$OUT/code.gb" "$GEN" "$OUT/star-raptor.gbc"
