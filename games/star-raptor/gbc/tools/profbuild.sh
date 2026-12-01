#!/bin/bash
# usage: tools/profbuild.sh [frames=15870]   Build with the in-ROM section timers (GAME_PROF) into /tmp/star-gbc/profbuild and print the per-section cycles (the timers cost a little, so the optimisation table is measured without them).
mkdir -p /tmp/star-gbc
HERE="$(cd "$(dirname "$0")/.." && pwd)"; cd "$HERE"
OUT=/tmp/star-gbc/profbuild
GAME_PROF=1 bash build.sh "$OUT" > /tmp/star-gbc/profbuild.log 2>&1 || { tail /tmp/star-gbc/profbuild.log; exit 1; }
python3 tools/measure.py "$OUT/star-raptor.gbc" ../tests/full.input "${1:-15870}" /tmp/star-gbc/prof.txt 2>&1 | grep -v Warn | grep -E "in-ROM" | tr ';' '\n'
