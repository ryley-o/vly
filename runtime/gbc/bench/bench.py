#!/usr/bin/env python3
# usage: bench.py <bench.gbc> <bench.map> [out.txt]   Cost of the runtime's calls: for each operation of bench.c, the lines (of 154 a frame, 456 clock cycles each) the frame took above an idle frame.
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'tools', 'gbc'))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'src'))
from vlygb import Emu
import re
rom, mp = sys.argv[1], sys.argv[2]
S = {}
for l in open(mp):
    m = re.match(r'\s+([0-9A-F]{8})\s+_(\w+)\s', l)
    if m: S[m.group(2)] = int(m.group(1), 16)
NAMES = {0: 'idle frame (nothing)', 1: 'loop of K=40 empty iterations', 2: 'sprite() x8, 16x16, nothing changed', 3: 'sprite() x8, 16x16, moved in x (fast path)',
         4: 'sprite() x8, 16x16, moved in y 0-3 px (band changes: general path)', 5: 'sprite() x8, 8x8, moved in x (fast path)', 6: 'sprite() x4, 32x32, moving in y (general path)',
         7: 'set_cellp() x40, every cell changes', 8: 'set_cellp() x40, no cell changes', 9: 'put_text 2 x 20 characters (half change)', 10: 'print_u (5-digit field)',
         11: 'tone() x8 (pitch moves, same note)', 12: 'rand16() x10', 13: 'fill_cells 20x1, x20 (cells change every other call)', 14: 'fade_set (rescale 64 colours)',
         15: 'btn() x20', 16: '8 sprites, one appears/disappears each frame (layout change)',
         17: '25 sprites 16x16 spread out, unchanged (50 objects: rotation every frame)', 18: '20 sprites 16x16 spread out, unchanged (40 objects, no rotation)', 19: '25 sprites, all fixed: crowded layout rebuilt each frame, no rotation', 20: 'emit_dispatch alone x20 (16x16)', 21: '20 sprites 16x16, layout rebuilt every frame (not crowded)', 22: 'empty function call x40', 23: 'bank_call() trampoline x40 (empty function)'}
emu = Emu(rom, boot=120)
out = []
base = None
for bid in range(0, 24):
    emu.reset_to_boot(); emu.tick(10)
    emu.write(S['bench_id'], bid)
    xs = []
    for _ in range(60):
        emu.tick(1); xs.append(emu.read(S['vgb_lines'], 2))
    xs = xs[20:]                       # settle (first-frame effects: new sprites, queue fill)
    avg = sum(xs) / len(xs); mx = max(xs)
    if bid == 0: base = avg
    out.append((bid, avg, mx))
lines = ['%-62s %7s %7s %12s' % ('operation (per frame)', 'lines', 'max', 'cycles over idle')]
for bid, avg, mx in out:
    lines.append('%-62s %7.1f %7d %12d' % (NAMES.get(bid, str(bid)), avg, mx, (avg - base) * 456 if bid else 0))
print('\n'.join(lines))
if len(sys.argv) > 3: open(sys.argv[3], 'w').write('\n'.join(lines) + '\n')
emu.close()
