#!/usr/bin/env python3
# usage: compare_pixels.py <dir with vly_*.png and gb_*.png from compare_shots.py>   Pixel comparison of the VLY-1 and Game Boy pictures: both are mapped back to 4 bits a channel (VLY-1 colours are c * 17, the ROM's are
#   round(c * 31 / 15) in 5 bits, shown by PyBoy as (c5 << 3) | (c5 >> 2)), then every pixel is compared. Prints the number of differing pixels (of 69,120 visible pixels at scale 3: 207,360 / 9 each) per picture.
import sys, glob, os
from PIL import Image
d = sys.argv[1]
def q_vly(v): return v // 17
def q_gb(v): return round((v >> 3) * 15 / 31)
tot = 0
for f in sorted(glob.glob(os.path.join(d, 'vly_*.png'))):
    n = os.path.basename(f)[4:]
    a = Image.open(f).convert('RGB'); b = Image.open(os.path.join(d, 'gb_' + n)).convert('RGB')
    pa, pb = a.load(), b.load(); bad = 0
    for y in range(0, a.height, 3):
        for x in range(0, a.width, 3):
            if tuple(q_vly(c) for c in pa[x, y]) != tuple(q_gb(c) for c in pb[x, y]): bad += 1
    tot += bad
    print(f'{n:22s} {bad:6d} of {(a.width // 3) * (a.height // 3)} pixels differ')
print('total', tot)
