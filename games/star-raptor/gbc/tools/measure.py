#!/usr/bin/env python3
# usage: measure.py <rom.gbc> <input file> <frames> [out.txt]
#   Plays the VLY-1 game's own recorded bot input on the ROM (game frames counted by the runtime, as `vly test --target gbc` does) and measures what a real-time game cares about:
#   per game frame the lines of work (the ROM's own vgb_lines: lines of 154 a frame from the start of VBlank; more than 154 = a late frame, a dropped 60 Hz frame), per video frame
#   the objects on the screen and on each scanline (read from OAM), flicker, objects dropped, frame work by state.
import sys, os, re, collections
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..', 'tools', 'gbc'))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..', 'src', 'tools'))
from vlygb import Emu
import subprocess, json
rom, inp, frames = sys.argv[1], sys.argv[2], int(sys.argv[3])
S = {}
for l in open(rom.replace('.gbc', '.map')):
    m = re.match(r'\s+([0-9A-F]{8})\s+_(\w+)\s', l)
    if m: S[m.group(2)] = int(m.group(1), 16)
VLY = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..')
masks = json.loads(subprocess.run(['node', '-e', "import('%s/src/tools/input.js').then(m=>{const f=m.parseInputSpec(require('fs').readFileSync('%s','utf8'));console.log(JSON.stringify(Array.from({length:%d},(_,i)=>f(i))))})" % (VLY, inp, frames + 5)], capture_output=True, text=True).stdout)
e = Emu(rom, boot=260)
rd = lambda n, w=1: e.read(S[n], w)
START = [(S['tick'], 0, 2), (S['fading'], 2, 2), (S['fade_lvl'], 4, 2), (S['fade_tgt'], 0, 2), (S['fade_t'], 0, 2)]
lines = []; by_state = collections.defaultdict(list); by_stage = collections.defaultdict(list); lcdoff_frames = [0]
last_off = [rd('vgb_lcdoff')]
def per_frame(k):
    l = rd('vgb_lines', 2); st = rd('state', 2)
    off = rd('vgb_lcdoff')
    if off != last_off[0]: last_off[0] = off; lcdoff_frames[0] += 1; return          # a frame that used screen_off (a screen change): its time is not play time
    lines.append(l); by_state[st].append(l)
    if st in (2, 4, 6): by_stage[rd('stage', 2)].append(l)
objs_max = [0]; line_hist = collections.Counter(); over10_ticks = [0]; ticks_n = [0]; obj_hist = collections.Counter(); worst = [(0, None)]
def per_tick():
    ticks_n[0] += 1
    oam = e.p.memory[0xFE00:0xFEA0]
    cnt = [0] * 144; n = 0
    for i in range(40):
        y = oam[4 * i]
        if 0 < y < 160:
            n += 1
            for ln in range(max(0, y - 16), min(144, y)): cnt[ln] += 1
    m = max(cnt); line_hist[m] += 1; obj_hist[n] += 1
    if m > 10: over10_ticks[0] += 1
    if m > worst[0][0]: worst[0] = (m, rd('state', 2), rd('stage', 2), rd('clock_', 2))
    objs_max[0] = max(objs_max[0], n)
t = e.play_clock(S, masks, frames, per_frame, per_tick, START)
q = lambda a, f: sorted(a)[min(len(a) - 1, int(len(a) * f))]
out = []
w = out.append
w(f'{frames} game frames played from the title with the recorded bot input, in {t} video frames ({frames / t * 60:.1f} game frames per second where the console runs 59.7); {lcdoff_frames[0]} screen-change frames (screen switched off) left out below')
w(f'frame work in lines of 154 (456 clock cycles a line): mean {sum(lines)/len(lines):.1f} ({sum(lines)/len(lines)/1.54:.0f}% of a frame), p50 {q(lines,.5)}, p95 {q(lines,.95)}, p99 {q(lines,.99)}, max {max(lines)} ({max(lines)/1.54:.0f}%)')
over = sum(1 for x in lines if x > 154)
w(f'late frames (work over 154 lines): {over} of {len(lines)} ({100*over/len(lines):.1f}%); over 2 frames (308 lines): {sum(1 for x in lines if x > 308)}')
names = {0: 'title', 1: 'card', 2: 'play', 3: 'pause', 4: 'dead', 5: 'game over', 6: 'stage clear', 7: 'win'}
for st, a in sorted(by_state.items()): w(f'  state {names.get(st, st):12s} frames {len(a):6d} mean {sum(a)/len(a):6.1f} p95 {q(a,.95):4d} max {max(a):4d} late {sum(1 for x in a if x > 154)} ({100*sum(1 for x in a if x > 154)/len(a):.1f}%)')
for sg, a in sorted(by_stage.items()): w(f'  stage {sg + 1} gameplay frames {len(a):6d} mean {sum(a)/len(a):6.1f} p95 {q(a,.95):4d} max {max(a):4d} late {sum(1 for x in a if x > 154)} ({100*sum(1 for x in a if x > 154)/len(a):.1f}%)')
w(f'objects on screen at once: most {objs_max[0]} of 40; video frames with each count: ' + ', '.join(f'{k}:{v}' for k, v in sorted(obj_hist.items())))
w(f'objects on one scanline (limit 10), over {ticks_n[0]} video frames: most {max(line_hist)}; frames with more than 10: {over10_ticks[0]} ({100*over10_ticks[0]/ticks_n[0]:.1f}%); worst (objects, state, stage, clock) {worst[0]}')
w('scanline histogram (max objects on any line in a frame: frames): ' + ', '.join(f'{k}:{v}' for k, v in sorted(line_hist.items())))
w(f"runtime counters: flicker frames {rd('vgb_flicker_frames', 2)}, most objects used {rd('vgb_peak_objs')}, objects dropped (last flush) {rd('vgb_obj_dropped')}, worst sprite_flush {rd('vgb_flush_max') * 256} cycles (wraps at 65,536), cell queue high-water {rd('vgb_cq_max')} of 256")
# WRAM: the linker map's data area and the stack
mp = open(rom.replace('.gbc', '.map')).read()
m = re.search(r'^_DATA\s+([0-9A-F]{8})\s+([0-9A-F]{8})', mp, re.M)
start = int(m.group(1), 16); end = start + int(m.group(2), 16)
a = 0xDFFF; zeros = 0; low = 0xE000
while a > end and zeros < 64:
    if e.p.memory[a] != 0: low = a; zeros = 0
    else: zeros += 1
    a -= 1
w(f'WRAM: shadow OAM 160 B + variables {end - start} B (0x{start:04X}-0x{end:04X}); stack reached down to 0x{low:04X} ({0xE000 - low} B); total {160 + end - start + 0xE000 - low} B of 8,192')
print('\n'.join(out))
if len(sys.argv) > 4: open(sys.argv[4], 'w').write('\n'.join(out) + '\n')
e.close()
