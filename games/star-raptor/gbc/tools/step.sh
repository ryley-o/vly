#!/bin/bash
# usage: tools/step.sh <label> [game frames=15870] [--no-build]   Build the ROM, play the recorded bot run, append one row to opt_log.tsv (the table of every optimisation step).
HERE="$(cd "$(dirname "$0")/.." && pwd)"; cd "$HERE"
mkdir -p /tmp/star-gbc
LABEL="$1"; N="${2:-15870}"
[ "$3" = "--no-build" ] || bash build.sh > /tmp/star-gbc/build.log 2>&1 || { tail -20 /tmp/star-gbc/build.log; exit 1; }
python3 tools/measure.py build/star-raptor.gbc ../tests/full.input "$N" /tmp/star-gbc/m.txt 2>&1 | grep -v Warn > /dev/null
python3 - "$LABEL" "$N" <<'PY'
import re, sys
label, n = sys.argv[1], sys.argv[2]
t = open('/tmp/star-gbc/m.txt').read()
fps = re.search(r'\(([\d.]+) game frames per second', t).group(1)
mean, p50, p95, p99, mx = re.search(r'mean ([\d.]+) .*?p50 (\d+), p95 (\d+), p99 (\d+), max (\d+)', t).groups()
late = re.search(r'late frames \(work over 154 lines\): (\d+) of (\d+)', t); lp = 100 * int(late.group(1)) / int(late.group(2))
line = re.search(r'most (\d+); frames with more than 10: (\d+)', t); fl = re.search(r'flicker frames (\d+)', t).group(1)
wram = re.search(r'total (\d+) B of', t).group(1)
m = open('build/star-raptor.map').read(); code = re.search(r'^_CODE\s+[0-9A-F]+\s+[0-9A-F]+ =\s+(\d+)', m, re.M).group(1)
row = '\t'.join([label, n, fps, mean, p50, p95, p99, mx, '%.0f%%' % lp, line.group(1), line.group(2), fl, wram, code])
import os
log = 'opt_log.tsv'
if not os.path.exists(log): open(log, 'w').write('step\tframes\tfps\tmean_lines\tp50\tp95\tp99\tmax\tlate\tmax_obj_line\tframes_over10\tflicker\twram\tcode\n')
open(log, 'a').write(row + '\n'); print(row)
PY
