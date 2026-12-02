#!/usr/bin/env python3
"""vlyport.py: the emulator half of `vly port` (trace, diff, perf, status). Called by src/tools/port.js with a JSON job; prints one JSON result.

A job runs a ROM built on the VLY-1 Game Boy runtime in PyBoy in *clock mode* (input and frames counted in game frames, exactly as `vly test --target gbc`)
and, unlike `vly test`, from a CLEAN START: the runtime's `vgb_hold` hook keeps the game's frame() from running right after init(), the harness lets it go,
and `frames()` / the game state / the random generator start where VLY-1's do. That is what makes a frame-by-frame comparison with the VLY-1 run possible
(`vly test` starts about 80 game frames after power-on and so cannot compare free-running counters).

job = { kind: 'run', rom, map, buttons: [VLY-1 button bits per game frame], frames, python?, pokes: [{name|addr, width, value}],
        reads: [{name, addr, width}]        values to record after every game frame
        lines: true                         record vgb_lines (lines of work: 154 = one video frame) after every game frame
        fprof: {names: [...]}               read vm_fprof[] at the end (profile builds)
        shots: [{frame, png}]               save the screen after these game frames (PNG, 160x144)
        compare: [{frame, vly, diff, side}] compare the screen after `frame` with the VLY-1 picture `vly` (PNG): count differing pixels, write a diff image and a side-by-side }
"""
import json, os, re, sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vlygb import Emu  # noqa: E402


def parse_map(path):
    syms = {}
    for line in open(path):
        m = re.match(r'\s+([0-9A-Fa-f]{8})\s+_?(\w+)', line)
        if m:
            syms.setdefault(m.group(2), int(m.group(1), 16))
    if not syms:  # a plain "name address" or JSON map
        try:
            syms = {k: int(v) for k, v in json.load(open(path)).items()}
        except Exception:
            pass
    return syms


def q_vly(v):  # VLY-1 RGB444 -> 0..15 per channel (the PNG holds v * 17)
    return v // 17


def q_gb(v):  # Game Boy RGB555 -> the nearest 4-bit value
    return round((v >> 3) * 15 / 31)


def compare_images(a_path, b_img):
    from PIL import Image
    a = Image.open(a_path).convert('RGB')
    b = b_img.convert('RGB')
    if a.size != b.size:
        a = a.resize(b.size, Image.NEAREST)
    pa, pb = a.load(), b.load()
    w, h = a.size
    diff = Image.new('RGB', (w, h), (0, 0, 0))
    pd = diff.load()
    n = 0
    boxes = [w, h, -1, -1]
    for y in range(h):
        for x in range(w):
            ra, rb = pa[x, y], pb[x, y]
            if any(q_vly(ra[i]) != q_gb(rb[i]) for i in range(3)):
                n += 1
                pd[x, y] = (255, 0, 0)
                boxes[0] = min(boxes[0], x); boxes[1] = min(boxes[1], y); boxes[2] = max(boxes[2], x); boxes[3] = max(boxes[3], y)
            else:
                g = sum(rb) // 3 // 3
                pd[x, y] = (g, g, g)
    return a, b, diff, n, (boxes if n else None)


def side_by_side(a, b, diff, path, scale=2):
    from PIL import Image
    w, h = a.size
    out = Image.new('RGB', (w * 3 + 8, h), (40, 40, 40))
    out.paste(a, (0, 0)); out.paste(b, (w + 4, 0)); out.paste(diff, (2 * w + 8, 0))
    if scale > 1:
        out = out.resize((out.width * scale, out.height * scale), Image.NEAREST)
    out.save(path)


def suspects(emu, syms):
    """Why a picture of a ROM may differ from VLY-1's although the game is right: what the runtime believes is on the screen against what is in video memory."""
    out = []
    if 'sh_lo' not in syms:
        return out
    base = syms['sh_lo']
    bad = [(i % 32, i // 32) for i in range(1024) if emu.mem[base + i] != emu.mem[0x9800 + i]]
    if bad:
        cols = [c for c, r in bad]; rows = [r for c, r in bad]
        logo = all(4 <= c <= 16 and 7 <= r <= 11 for c, r in bad)
        out.append('%d background cells hold a tile in video memory that the runtime never wrote (columns %d-%d, rows %d-%d)%s: %s' % (
            len(bad), min(cols), max(cols), min(rows), max(rows), ' - that is where the Game Boy boot logo sits' if logo else '',
            'game_init must start with screen_off(); clear_maps() (the boot ROM leaves its logo in VRAM), or a write was dropped because the screen was on (docs porting-gbc, game_init checklist)'))
    used = set(emu.mem[base + i] for i in range(1024)) - {0}
    for o in emu.oam():
        if o['tile'] < 256:
            used.add(o['tile'])
            if o['h'] == 16: used.add(o['tile'] | 1)
    empty = sorted(t for t in used if t < 256 and all(emu.mem[0x8000 + t * 16 + k] == 0 for k in range(16)))
    if empty:
        out.append('%d tile(s) used on the screen are empty in video memory (%s): load_tiles() ran with the screen on and the write was dropped; call screen_off() first (docs porting-gbc, game_init checklist)' % (len(empty), ', '.join(str(t) for t in empty[:8])))
    return out


def run(job):
    syms = parse_map(job['map'])
    for k in ('vgb_frames', 'vgb_started', 'vgb_frame_begin', 'vgb_frame_end', 'vgb_pad_mode', 'vgb_pad_val'):
        if k not in syms:
            raise SystemExit('this ROM was not built on the VLY-1 Game Boy runtime (%s is not in its map)' % k)
    has_hold = 'vgb_hold' in syms and 'vgb_held' in syms
    emu = Emu(job['rom'], boot=0)
    try:
        if has_hold:
            if 'main' in syms:                                   # set the hold at the very start of main(), before the game can run a frame (a small game's init takes less than one video frame)
                emu.p.hook_register(0, syms['main'], lambda ctx: emu.write(syms['vgb_hold'], 1, 1), None)
            else:
                emu.write(syms['vgb_hold'], 1, 1)
            for _ in range(600):
                emu.tick(1)
                if emu.read(syms['vgb_held'], 2) >= 3:
                    break
        else:
            emu.tick(260)                                         # an older runtime: no clean start (counters will differ)
        def addr_of(r):
            if 'addr' in r and r['addr'] is not None:
                return r['addr']
            n = r['name']
            if n not in syms:
                raise SystemExit('"%s" is not in the ROM\'s symbol map' % n)
            return syms[n]
        reads = [(r['name'], addr_of(r), r.get('width', 2)) for r in job.get('reads', [])]
        values = {n: [] for n, _, _ in reads}
        lines = []
        shots = {s['frame']: s for s in job.get('shots', [])}
        compares = {c['frame']: c for c in job.get('compare', [])}
        shot_frames = set(shots) | set(compares)
        compared = {}
        pokes = [(addr_of(p), int(p['value']), p.get('width', 2)) for p in job.get('pokes', [])]
        if has_hold:
            pokes.append((syms['vgb_hold'], 0, 1))
        n = int(job['frames'])
        buttons = job.get('buttons', [])

        def per_frame(k):
            for name, a, w in reads:
                values[name].append(emu.read(a, w))
            if job.get('lines'):
                lines.append(emu.read(syms['vgb_lines'], 2))
            if k == n - 1 and shot_frames and has_hold:
                emu.write(syms['vgb_hold'], 1, 1)                # stop the game here: the screen after this frame is rendered below

        video = emu.play_clock(syms, buttons, n, per_frame=per_frame, pokes=pokes)
        if shot_frames:
            bad = [f for f in shot_frames if f != n - 1]
            if bad:
                raise SystemExit('pictures are taken after the LAST frame of a run (frame %d); run once per picture' % (n - 1))
            emu.tick(24)                                         # the game is held: let the queue of map cells (40 a VBlank) drain, so a screen built in the last frames is complete
            emu.tick(3, True)                                    # render what the game left on the screen
            img = emu.p.screen.image.copy()
            for k, sh in shots.items():
                img.save(sh['png'])
            for k, c in compares.items():
                a_img, b_img, d_img, cnt, box = compare_images(c['vly'], img)
                if c.get('diff'):
                    d_img.save(c['diff'])
                if c.get('side'):
                    side_by_side(a_img, b_img, d_img, c['side'])
                compared[k] = {'differ': cnt, 'box': box, 'pixels': a_img.size[0] * a_img.size[1]}
                if cnt:
                    compared[k]['suspects'] = suspects(emu, syms)
        out = {'ok': True, 'frames': n, 'video_frames': video, 'hold': has_hold, 'values': values, 'compare': compared}
        if job.get('lines'):
            out['lines'] = lines
        fp = job.get('fprof')
        if fp and 'vm_fprof' in syms:
            out['fprof'] = [emu.read(syms['vm_fprof'] + 2 * i, 2) for i in range(len(fp['names']))]
        for key in ('vm_oam_drop', 'vm_cache_bad', 'vm_faults'):
            if key in syms:
                out.setdefault('counters', {})[key] = emu.read(syms[key], 2)
        return out
    finally:
        emu.close()


def main(argv):
    if len(argv) >= 2 and argv[1] == '--check':
        _ = __import__('vlygb')._pyboy()
        print('ok')
        return 0
    job = json.load(open(argv[1]))
    res = run(job)
    sys.stdout.write(json.dumps(res))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
