#!/usr/bin/env python3
# usage: compare_shots.py <rom.gbc> <out dir>   The same game frames of the recorded bot run on the VLY-1 cartridge (vly run --screenshot) and on the ROM (PyBoy, game frames counted by the runtime), side by side (VLY-1 left).
import sys, os, re, json, subprocess
HERE = os.path.dirname(os.path.abspath(__file__)); VLY = os.path.join(HERE, '..', '..', '..', '..'); GAME = os.path.join(HERE, '..', '..')
sys.path.insert(0, os.path.join(VLY, 'tools', 'gbc'))
from vlygb import Emu
from PIL import Image, ImageDraw
rom, out = sys.argv[1], sys.argv[2]; os.makedirs(out, exist_ok=True)
S = {}
for l in open(rom.replace('.gbc', '.map')):
    m = re.match(r'\s+([0-9A-F]{8})\s+_(\w+)\s', l)
    if m: S[m.group(2)] = int(m.group(1), 16)
inp = os.path.join(GAME, 'tests', 'full.input')
cart = os.path.join(out, 'star-raptor.vlc')
subprocess.run(['node', os.path.join(VLY, 'cli', 'vly.js'), 'build', os.path.join(GAME, 'src', 'main.vly'), '-o', cart], check=True, capture_output=True)
points = [('title', 30), ('card', 100), ('stage1_start', 200), ('stage1_rocks', 600), ('stage1_mid', 2000), ('stage1_boss', 4150), ('stage2_mid', 7000), ('stage2_boss', 9500), ('stage3_mid', 12000), ('stage3_boss', 14900), ('win', 15860)]
masks = json.loads(subprocess.run(['node', '-e', "import('%s/src/tools/input.js').then(m=>{const f=m.parseInputSpec(require('fs').readFileSync('%s','utf8'));console.log(JSON.stringify(Array.from({length:16000},(_,i)=>f(i))))})" % (VLY, inp)], capture_output=True, text=True).stdout)
START = lambda: [(S['tick'], 0, 2), (S['fading'], 2, 2), (S['fade_lvl'], 4, 2), (S['fade_tgt'], 0, 2), (S['fade_t'], 0, 2)]
for name, n in points:
    v = os.path.join(out, f'vly_{name}.png'); g = os.path.join(out, f'gb_{name}.png')
    subprocess.run(['node', os.path.join(VLY, 'cli', 'vly.js'), 'run', cart, '--frames', str(n), '--input-file', inp, '--screenshot', v, '--scale', '3'], check=True, capture_output=True)
    e = Emu(rom, boot=260); v0 = [None]
    def at(k):
        if k == n - 1: v0[0] = e.read(S['vbl_count'])                     # game frame n has just finished
    e.play_clock(S, masks, n, at, None, START())
    for _ in range(6):                                                    # the picture of game frame n is on the screen once the next VBlank has sent the shadow OAM, map writes and palettes out
        if e.read(S['vbl_count']) != v0[0]: break
        e.tick(1)
    e.screenshot(g); e.close()
    A, B = Image.open(v).convert('RGB'), Image.open(g).convert('RGB')
    W = Image.new('RGB', (A.width + B.width + 30, A.height + 36), (40, 40, 40)); W.paste(A, (10, 26)); W.paste(B, (A.width + 20, 26))
    d = ImageDraw.Draw(W); d.text((12, 8), f'VLY-1  game frame {n} ({name})', fill=(255, 255, 255)); d.text((A.width + 22, 8), 'Game Boy Color (PyBoy)', fill=(255, 255, 255)); W.save(os.path.join(out, f'side_{name}.png'))
    print('wrote', name)
