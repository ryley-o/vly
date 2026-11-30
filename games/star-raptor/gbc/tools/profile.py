#!/usr/bin/env python3
# usage: profile.py <rom.gbc> <input file> <frames> [out.txt]   Where the time goes: the CPU's program counter sampled at the end of every video frame during a recorded run (a statistical profile by function from the linker map).
import sys, os, re, collections, json, subprocess, bisect
HERE = os.path.dirname(os.path.abspath(__file__)); VLY = os.path.join(HERE, '..', '..', '..', '..')
sys.path.insert(0, os.path.join(VLY, 'tools', 'gbc'))
from vlygb import Emu
rom, inp, frames = sys.argv[1], sys.argv[2], int(sys.argv[3])
S = {}; allsyms = []
for l in open(rom.replace('.gbc', '.map')):
    m = re.match(r'\s+([0-9A-F]{8})\s+_?(\w+)\s', l)
    if m:
        a = int(m.group(1), 16)
        if a < 0x8000: allsyms.append((a, m.group(2)))
        S[m.group(2).lstrip('_')] = int(m.group(1), 16)
allsyms.sort()
addrs = [a for a, _ in allsyms]
masks = json.loads(subprocess.run(['node', '-e', "import('%s/src/tools/input.js').then(m=>{const f=m.parseInputSpec(require('fs').readFileSync('%s','utf8'));console.log(JSON.stringify(Array.from({length:%d},(_,i)=>f(i))))})" % (VLY, inp, frames + 5)], capture_output=True, text=True).stdout)
e = Emu(rom, boot=260)
START = [(S['tick'], 0, 2), (S['fading'], 2, 2), (S['fade_lvl'], 4, 2), (S['fade_tgt'], 0, 2), (S['fade_t'], 0, 2)]
cnt = collections.Counter()
def per_tick():
    pc = e.p.register_file.PC
    if pc < 0x8000:
        i = bisect.bisect_right(addrs, pc) - 1
        cnt[allsyms[i][1] if i >= 0 else '?'] += 1
    else: cnt['(RAM/HRAM: oam dma stub)' if pc >= 0xFF80 else '(other)'] += 1
e.play_clock(S, masks, frames, None, per_tick, START)
tot = sum(cnt.values())
out = [f'program counter sampled at the end of {tot} video frames ({frames} game frames of the recorded bot run); share by function (the function the address falls in):']
for n, c in cnt.most_common(30): out.append(f'  {100*c/tot:5.1f}%  {n}')
print('\n'.join(out))
if len(sys.argv) > 4: open(sys.argv[4], 'w').write('\n'.join(out) + '\n')
e.close()
