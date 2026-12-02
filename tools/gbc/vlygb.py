#!/usr/bin/env python3
"""vlygb.py: drive a Game Boy Color ROM in the PyBoy emulator for `vly test --target gbc`.

Two ways to use it:

  * `vly test --target gbc` builds a job (JSON) and runs `python3 vlygb.py job.json`; the result is written to the file named by
    the job's "out". You do not normally call this by hand.
  * as a library (`from vlygb import Emu`) for test scripts: boot a ROM, press buttons, read and write work RAM, take a
    screenshot, look at the object list (OAM).

Needs Python 3.9+ and PyBoy (pip install pyboy; tested with 2.9.0). Nothing else (Pillow and numpy come with PyBoy).

Job format (what `vly test` sends; all addresses are plain numbers, the names were resolved by node from the linker map):

  { "rom": "path.gbc", "boot": 260, "out": "result.json",
    "tests": [ { "name": "...",
                 "pokes":  [ { "addr": 49152, "width": 1, "value": 5 } ],            # written after boot, before anything else
                 "ready":  { "timeout": 600, "conds": [ { "addr": .., "width": 1, "op": "==", "value": 5 } ] },   # then wait for these
                 "buttons": [ 0, 0, 8, 8, ... ],        # VLY-1 button masks, one per game frame, counted from the moment "ready" held
                 "clock": {"frames": .., "started": .., "begin": .., "hook": .., "pad_mode": .., "pad_val": ..},  # optional: count "frames" by the runtime's game frame counters (addresses of vgb_frames, vgb_started, vgb_frame_begin, vgb_frame_end, vgb_pad_mode, vgb_pad_val)
                 "frames": 182,                        # total game frames to run after "ready" (len(buttons) can be shorter: no buttons after that)
                 "reads":  [ { "key": "state", "addr": .., "width": 1 } ],           # read at the end
                 "shot":   "path.png" } ] }                                          # optional: screenshot of the final frame

Button masks use the VLY-1 bit order (UP 1, DOWN 2, LEFT 4, RIGHT 8, A 16, B 32, START 64, SELECT 128) and are applied at the start of each
frame, so a mask in position f is held while PyBoy runs frame f; the Game Boy reads the pad once per frame (VBlank).
"""
import io, json, os, shutil, sys, tempfile, time

sys.dont_write_bytecode = True

BTN_NAMES = [(1, 'up'), (2, 'down'), (4, 'left'), (8, 'right'), (16, 'a'), (32, 'b'), (64, 'start'), (128, 'select')]


def _pyboy():
    try:
        import warnings
        with warnings.catch_warnings():
            warnings.simplefilter('ignore')
            from pyboy import PyBoy
        return PyBoy
    except ImportError as e:  # pragma: no cover
        sys.stderr.write('PYBOY-MISSING: %s\n' % e)
        raise


class Emu:
    """One ROM in PyBoy. The ROM is copied to a private temp folder first so PyBoy never reads or writes a `.ram` save file next to your ROM."""

    def __init__(self, rom, boot=260, sound=False, cgb=True):
        PyBoy = _pyboy()
        self._dir = tempfile.mkdtemp(prefix='vlygb-')
        self.rom_path = os.path.join(self._dir, os.path.basename(rom))
        shutil.copyfile(rom, self.rom_path)
        import warnings
        with warnings.catch_warnings():
            warnings.simplefilter('ignore')
            self.p = PyBoy(self.rom_path, window='null', cgb=cgb, sound_emulated=sound)
        self.mem = self.p.memory
        self.held = 0
        self.frames = 0
        self._boot = io.BytesIO()
        self.tick(boot)
        self.p.save_state(self._boot)           # every test starts from this state (a fresh boot each time, but 0.2 s cheaper)

    # --- time and input
    def tick(self, n=1, render=False):
        for _ in range(n):
            self.p.tick(1, render)
        self.frames += n

    def set_buttons(self, mask):
        """Hold exactly the buttons in `mask` (VLY-1 bit order); releases the others."""
        for bit, name in BTN_NAMES:
            if (mask & bit) and not (self.held & bit):
                self.p.button_press(name)
            elif not (mask & bit) and (self.held & bit):
                self.p.button_release(name)
        self.held = mask

    def reset_to_boot(self):
        self.set_buttons(0)
        self._boot.seek(0)
        self.p.load_state(self._boot)
        self.held = 0

    # --- memory (work RAM 0xC000-0xDFFF, HRAM, I/O; little endian)
    def read(self, addr, width=1):
        return sum(self.mem[addr + i] << (8 * i) for i in range(width))

    def write(self, addr, value, width=1):
        for i in range(width):
            self.mem[addr + i] = (int(value) >> (8 * i)) & 255

    # --- picture and objects
    def screenshot(self, path, scale=3):
        self.p.tick(1, True)
        self.frames += 1
        img = self.p.screen.image
        if scale != 1:
            img = img.resize((img.width * scale, img.height * scale), 0)
        img.save(path)

    def rgb(self):
        """The 160x144 screen as a PIL RGB image (renders one frame)."""
        self.p.tick(1, True)
        self.frames += 1
        return self.p.screen.image.convert('RGB')

    def oam(self):
        """Visible objects as dicts (y and x are screen coordinates, can be negative); height is 8 or 16 from LCDC bit 2."""
        h = 16 if self.mem[0xFF40] & 4 else 8
        out = []
        for i in range(40):
            y, x, t, a = (self.mem[0xFE00 + 4 * i + k] for k in range(4))
            if 0 < y < 160 and 0 < x < 168:
                out.append({'i': i, 'y': y - 16, 'x': x - 8, 'tile': t, 'attr': a, 'h': h})
        return out

    def line_counts(self):
        """Objects on each of the 144 scanlines (the hardware draws at most 10 of them per line)."""
        cnt = [0] * 144
        for o in self.oam():
            for ln in range(max(0, o['y']), min(144, o['y'] + o['h'])):
                cnt[ln] += 1
        return cnt

    def play_clock(self, syms, buttons, n, per_frame=None, per_tick=None, pokes=(), on_begin=None):
        """Play `n` GAME frames of a ROM built on the VLY-1 runtime, pressing buttons[k] (VLY-1 bits) for game frame k exactly (the way `vly test --target gbc` does with "clock": true).
        syms: the symbol map ({name: address}). per_frame(k) is called between game frames k and k+1 (after frame k), per_tick() after every video frame. Returns the video frames used."""
        fa, sa = syms['vgb_frames'], syms['vgb_started']
        in_flight = (self.read(sa, 2) - self.read(fa, 2)) & 0xFFFF
        self.write(sa, 0, 2); self.write(fa, 0xFFFF if in_flight else 0, 2)
        for addr, val, w in pokes: self.write(addr, val, w)
        self.write(syms['vgb_pad_mode'], 1)
        done = [0]
        def begin(_):
            k = self.read(sa, 2)
            self.write(syms['vgb_pad_val'], buttons[k] if k < len(buttons) else 0)
            if on_begin: on_begin(k)
        def end(_):
            k = (self.read(fa, 2) - 1) & 0xFFFF
            if k == done[0]:
                done[0] += 1
                if per_frame: per_frame(k)
        self.p.hook_register(0, syms['vgb_frame_begin'], begin, None)
        self.p.hook_register(0, syms['vgb_frame_end'], end, None)
        ticks = 0
        try:
            while done[0] < n and ticks < n * 8 + 600:
                self.p.tick(1, False); self.frames += 1; ticks += 1
                if per_tick: per_tick()
        finally:
            self.p.hook_deregister(0, syms['vgb_frame_begin']); self.p.hook_deregister(0, syms['vgb_frame_end']); self.write(syms['vgb_pad_mode'], 0)
        return ticks

    def close(self):
        try:
            self.p.stop(save=False)
        finally:
            shutil.rmtree(self._dir, ignore_errors=True)


_OPS = {
    '==': lambda a, b: a == b, '!=': lambda a, b: a != b, '<=': lambda a, b: a <= b,
    '>=': lambda a, b: a >= b, '<': lambda a, b: a < b, '>': lambda a, b: a > b,
}


def _cond_ok(emu, c):
    return _OPS[c.get('op', '==')](emu.read(c['addr'], c.get('width', 1)), c['value'])


def run_test(emu, t):
    res = {'name': t.get('name'), 'reads': {}}
    emu.reset_to_boot()
    for pk in t.get('pokes', []):
        emu.write(pk['addr'], pk['value'], pk.get('width', 1))
    ready = t.get('ready')
    if ready and ready.get('conds'):
        waited = 0
        limit = ready.get('timeout', 600)
        while not all(_cond_ok(emu, c) for c in ready['conds']):
            if waited >= limit:
                res['readyTimeout'] = True
                break
            emu.tick(1)
            waited += 1
        res['readyAfter'] = waited
    buttons = t.get('buttons', [])
    n = max(int(t.get('frames', len(buttons))), 0)
    clock = t.get('clock')
    captured = None
    if clock:
        # Frames are counted by the game's own counters, not by video frames (the runtime keeps two: vgb_started, incremented right after the pad is read, and vgb_frames,
        # incremented when a game frame has finished; `vgb_frame_end` is a function called right after). A late frame (the game took two video frames) then cannot shift a
        # recorded input against the game, and the variables are read exactly between two game frames (in a hook on vgb_frame_end), not wherever the video frame happened to end.
        # The counters are set to zero first: the next frame to start is frame 0 and frames() reads 0 in it, as in a VLY-1 run.
        fa, sa, hb, hk, pm, pv = clock['frames'], clock['started'], clock['begin'], clock['hook'], clock['pad_mode'], clock['pad_val']
        in_flight = (emu.read(sa, 2) - emu.read(fa, 2)) & 0xFFFF           # a frame that started before the snapshot and finishes after it (0 or 1)
        emu.write(sa, 0, 2); emu.write(fa, 0xFFFF if in_flight else 0, 2)
        captured = {}
        emu.write(pm, 1)                                                   # the ROM takes its buttons from vgb_pad_val instead of the joypad (PyBoy applies button events only at the start of a video frame)
        def at_frame_begin(_):                                             # the pad is read right after this: the buttons of exactly this frame
            k = emu.read(sa, 2)
            emu.write(pv, buttons[k] if k < len(buttons) else 0)
        def at_frame_end(_):
            if captured or emu.read(fa, 2) < n: return
            for r in t.get('reads', []): captured[r['key']] = emu.read(r['addr'], r.get('width', 1))
        emu.p.hook_register(0, hb, at_frame_begin, None)
        emu.p.hook_register(0, hk, at_frame_end, None)
        ticks = 0; limit = n * 8 + 600
        try:
            while not captured and ticks < limit:
                emu.tick(1); ticks += 1
        finally:
            emu.p.hook_deregister(0, hb); emu.p.hook_deregister(0, hk); emu.write(pm, 0)
        res['ticks'] = ticks
        if not captured and t.get('reads'): res['clockStuck'] = True
    else:
      for f in range(n):
        emu.set_buttons(buttons[f] if f < len(buttons) else 0)
        emu.tick(1)
    emu.set_buttons(0)
    for r in t.get('reads', []):
        res['reads'][r['key']] = captured[r['key']] if captured else emu.read(r['addr'], r.get('width', 1))
    if t.get('shot'):
        emu.screenshot(t['shot'])
    return res


def run_job(job):
    t0 = time.time()
    clean = job.get('clean')
    emu = Emu(job['rom'], boot=0 if clean else job.get('boot', 260))
    try:
        if clean:                                            # hold the game's frame() from the very start of main(), wait until it is held, and make THAT the state every test starts from
            emu.p.hook_register(0, clean['main'], lambda ctx: emu.write(clean['hold'], 1, 1), None)
            for _ in range(600):
                emu.tick(1)
                if emu.read(clean['held'], 2) >= 3:
                    break
            emu.p.hook_deregister(0, clean['main'])
            emu._boot = io.BytesIO(); emu.p.save_state(emu._boot)
        results = [run_test(emu, dict(t, pokes=list(t.get('pokes', [])) + ([{'addr': clean['hold'], 'value': 0, 'width': 1}] if clean else []))) for t in job['tests']]
    finally:
        emu.close()
    return {'tests': results, 'seconds': round(time.time() - t0, 2)}


def main(argv):
    if len(argv) != 2 or argv[1] in ('-h', '--help'):
        sys.stderr.write(__doc__)
        return 2
    if argv[1] == '--check':
        _pyboy()
        print('ok')
        return 0
    job = json.load(open(argv[1]))
    out = run_job(job)
    json.dump(out, open(job['out'], 'w') if job.get('out') else sys.stdout)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
