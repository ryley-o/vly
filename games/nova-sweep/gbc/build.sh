#!/bin/bash
# usage: build.sh [out dir]   Hand port of NOVA SWEEP: art -> Game Boy tiles, the shared runtime (runtime/gbc), nova.c + nova_a.s, then the ROM <out dir>/nova-sweep.gbc and the linker map nova-sweep.map
#   (default out dir: gbc/build). Needs SDCC 4.2 and Python 3. Check it with:  vly port status --hand   (from the project folder)
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"; VLY="${VLY:-$(cd "$HERE/../../.." && pwd)}"
OUT="${1:-$HERE/build}"; GEN="$OUT/gen"; mkdir -p "$GEN"
T="$VLY/tools/gbc"
# the 8x8 sprite tiles (shot, ebolt) get a copy with a blank partner: the runtime draws every object as 8x16 (SPR_shot, SPR_ebolt in art.h)
python3 "$T/art2gb.py" "$HERE/../assets/art.tiles" --vly "$VLY" --out "$GEN" --sprite-singles shot,ebolt > /dev/null
python3 "$T/mkrom.py" layout "$GEN" > /dev/null
echo '#include <stdint.h>' > "$GEN/romdata_inc.h"; cat "$GEN/romdata.h" >> "$GEN/romdata_inc.h"
(cd "$OUT" && cp "$HERE/src/nova_a.s" . && sdasgb -plosgff nova_a.rel nova_a.s)                  # the assembly loops
# the window covers the whole screen on the title (18 rows); GAME_PROF=1 compiles the marks mk0..mk8 (-DPROF): vly port perf --hand --profile reads them
VGB_CFLAGS="-DVGB_WIN_ROWS=18" GAME_CFLAGS="-DVGB_WIN_ROWS=18 ${GAME_PROF:+-DPROF}" VGB_INC="$GEN" VGB_TITLE=NOVASWEEP \
    EXTRA_OBJS="$OUT/nova_a.rel" bash "$VLY/runtime/gbc/build.sh" "$OUT" nova-sweep "$HERE/src/nova.c" > /dev/null
cp "$OUT/nova-sweep.gb" "$OUT/code.gb"
VGB_TITLE=NOVASWEEP python3 "$T/mkrom.py" stitch "$OUT/code.gb" "$GEN" "$OUT/nova-sweep.gbc"
