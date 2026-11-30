#!/usr/bin/env python3
# usage: shot.py <rom> <out.png> <game frames> [BUTTONS@frame,...]   Boot the ROM, press buttons at GAME frames (the game's own counter vgb_frames, as `vly test --target gbc` with "clock"), save a 3x screenshot.
import sys, os, re
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..', 'tools', 'gbc'))
from vlygb import Emu
rom, out, frames = sys.argv[1], sys.argv[2], int(sys.argv[3])
ev = {}
if len(sys.argv) > 4 and sys.argv[4]:
    for e in sys.argv[4].split(','):
        b, f = e.split('@'); lo, _, hi = f.partition('-'); lo = int(lo); hi = int(hi) if hi else lo
        mask = {'UP': 1, 'DOWN': 2, 'LEFT': 4, 'RIGHT': 8, 'A': 16, 'B': 32, 'START': 64, 'SELECT': 128}
        m = sum(mask[x] for x in b.split('+'))
        for k in range(lo, hi + 1): ev[k] = ev.get(k, 0) | m
S = {}
for l in open(rom.replace('.gbc', '.map')):
    m = re.match(r'\s+([0-9A-F]{8})\s+_(\w+)\s', l)
    if m: S[m.group(2)] = int(m.group(1), 16)
e = Emu(rom, boot=260)
e.write(S['vgb_frames'], 0, 2); e.write(S['tick'], 0, 2)
for _ in range(frames * 8):
    k = e.read(S['vgb_frames'], 2)
    if k >= frames: break
    e.set_buttons(ev.get(k, 0)); e.tick(1)
e.set_buttons(0)
e.screenshot(out)
print('state', e.read(S['state'], 2), 'score', e.read(S['score'], 2), 'lives', e.read(S['lives'], 2), 'stage', e.read(S['stage'], 2), 'frames', e.read(S['vgb_frames'], 2), 'maxlines', e.read(S['vgb_maxlines'], 2))
e.close()
