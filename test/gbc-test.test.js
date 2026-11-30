// `vly test --target gbc`: the symbol map, the input timing rules, and (when Python and PyBoy are installed) a real run on a tiny hand-assembled ROM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseSymbols, parseWant, buttonsFor, gbcUnavailable } from '../src/tools/gbctest.js';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli', 'vly.js');
const BTN = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, A: 16, B: 32, START: 64, SELECT: 128 };

test('parseSymbols reads an SDCC map, a .sym file and JSON', () => {
  const map = ['Area                 Addr        Size        Decimal Bytes (Attributes)', '      0000C0A0  _score   game', '      0000C0A2  _lives   game', '      00000180  _main    game', '      0000C0A3  __xinit_x  game'].join('\n');
  const s = parseSymbols(map);
  assert.equal(s.score, 0xc0a0); assert.equal(s.lives, 0xc0a2); assert.equal(s.main, 0x180); assert.equal(s._xinit_x, 0xc0a3);
  assert.deepEqual(parseSymbols('00:c010 hp\n00:c012 gold\n; comment\n'), { hp: 0xc010, gold: 0xc012 });
  assert.deepEqual(parseSymbols('{"a": "0xC000", "_b": 49154}'), { a: 0xc000, b: 49154 });
});

test('parseWant: numbers compare equal, strings may carry a comparison', () => {
  assert.deepEqual(parseWant(5), { op: '==', value: 5 });
  assert.deepEqual(parseWant('<=154'), { op: '<=', value: 154 });
  assert.deepEqual(parseWant(' >= 0x10'), { op: '>=', value: 16 });
  assert.throws(() => parseWant('soon'), /bad expected value/);
});

test('buttonsFor: a press is held for `hold` frames but never runs into the next press of the same button', () => {
  const on = (m, bit) => m.map((v, i) => (v & bit ? i : -1)).filter((i) => i >= 0);
  const taps = buttonsFor('RIGHT@10, RIGHT@22', 40, 4);
  assert.deepEqual(on(taps, BTN.RIGHT), [10, 11, 12, 13, 22, 23, 24, 25]);
  assert.deepEqual(on(buttonsFor('RIGHT@10, RIGHT@22', 40, 1), BTN.RIGHT), [10, 22], 'hold 1 is the script as written');
  assert.deepEqual(on(buttonsFor('A@0-40/3', 30, 4), BTN.A), [0, 1, 3, 4, 6, 7, 9, 10, 12, 13, 15, 16, 18, 19, 21, 22, 24, 25, 27, 28, 29], 'mashing stays a train of taps: pressed 2 frames, released 1 (the press is cut so the button is up the frame before its next press)');
  assert.deepEqual(on(buttonsFor('A@10, A@12', 30, 4), BTN.A), [10, 12, 13, 14, 15], 'two presses 2 frames apart keep one released frame');
  assert.deepEqual(on(buttonsFor('LEFT@5-20', 40, 4), BTN.LEFT), Array.from({ length: 16 }, (_, i) => 5 + i), 'a long hold is left alone');
  assert.deepEqual(on(buttonsFor('A+B@3', 20, 3), BTN.B), [3, 4, 5], 'every button of a chord is stretched');
  assert.equal(buttonsFor('A@38', 40, 4).length, 40, 'the list is exactly `frames` long');
});

test('--target gbc refuses another target, and a project without a gbc section is reported', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-gbct-'));
  try {
    fs.writeFileSync(path.join(dir, 'vly.json'), JSON.stringify({ name: 'x', tests: [{ name: 't', frames: 1, expect: { words: { a: 1 } } }] }));
    const bad = spawnSync('node', [CLI, 'test', dir, '--target', 'nes'], { encoding: 'utf8' });
    assert.notEqual(bad.status, 0); assert.match(bad.stdout + bad.stderr, /--target can only be gbc/);
    const none = spawnSync('node', [CLI, 'test', dir, '--target', 'gbc'], { encoding: 'utf8' });
    assert.notEqual(none.status, 0); assert.match(none.stdout + none.stderr, /no "gbc" section/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('without Python or PyBoy the error says how to install it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-gbct-'));
  try {
    fs.writeFileSync(path.join(dir, 'game.map'), '      0000C000  _pad  t\n');
    fs.writeFileSync(path.join(dir, 'game.gbc'), Buffer.alloc(32768));
    fs.writeFileSync(path.join(dir, 'vly.json'), JSON.stringify({ name: 'x', gbc: { rom: 'game.gbc', map: 'game.map' }, tests: [{ name: 't', frames: 1, expect: { bytes: { pad: 0 } } }] }));
    const r = spawnSync('node', [CLI, 'test', dir, '--target', 'gbc', '--python', path.join(dir, 'no-such-python')], { encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /pip install pyboy/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- a real run: a 32 KB ROM assembled here by hand (SM83 machine code). Each frame (at VBlank) it
//   copies the pad into 0xC000 (Game Boy bit order: right 1, left 2, up 4, down 8, A 0x10, B 0x20, select 0x40, start 0x80),
//   counts frames in 0xC002, counts frames with A held in 0xC004, and copies 0xC010 to 0xC011.
function buildRom() {
  const code = []; const labels = {}; const fix = [];
  const b = (...xs) => code.push(...xs);
  const label = (n) => { labels[n] = code.length; };
  const jr = (op, n) => { b(op, 0); fix.push([code.length - 1, n]); };
  label('loop'); b(0xf0, 0x44, 0xfe, 0x90); jr(0x20, 'loop');                 // wait for LY == 144
  b(0xcd, 0x03, 0x02);                                                       // call the frame-begin function at 0x0203 (the harness presses the buttons here)
  b(0x3e, 0x20, 0xe0, 0x00, 0xf0, 0x00, 0xf0, 0x00, 0x2f, 0xe6, 0x0f, 0x47);     // directions -> b
  b(0x3e, 0x10, 0xe0, 0x00, 0xf0, 0x00, 0xf0, 0x00, 0x2f, 0xe6, 0x0f, 0xcb, 0x37, 0xb0);   // buttons, swap, or b
  b(0x47, 0xfa, 0x0a, 0xc0, 0xb7, 0x78, 0x28, 0x03, 0xfa, 0x0b, 0xc0);                  // test override: if (0xC00A) != 0: a = (0xC00B)  (the runtime's vgb_pad_mode / vgb_pad_val)
  b(0xea, 0x00, 0xc0);                                                       // ld (0xC000),a
  b(0x3e, 0x30, 0xe0, 0x00);                                                 // deselect
  b(0x21, 0x06, 0xc0, 0x34, 0x20, 0x02, 0x23, 0x34);                         // inc (0xC006) 16-bit: frames started (the runtime vgb_started)
  b(0x21, 0x02, 0xc0, 0x34);                                                 // inc (0xC002)
  b(0xfa, 0x00, 0xc0, 0xcb, 0x67); jr(0x28, 'skip');                          // bit 4 (A) clear: skip
  b(0x21, 0x04, 0xc0, 0x34);                                                 // inc (0xC004)
  label('skip'); b(0xfa, 0x10, 0xc0, 0xea, 0x11, 0xc0);                       // copy C010 -> C011
  b(0x21, 0x08, 0xc0, 0x34, 0x20, 0x02, 0x23, 0x34, 0xcd, 0x00, 0x02);       // inc (0xC008) 16-bit: frames done (vgb_frames), then call the frame-end function at 0x0200
  label('wait'); b(0xf0, 0x44, 0xfe, 0x90); jr(0x28, 'wait'); jr(0x18, 'loop');   // wait while LY == 144, then loop
  for (const [at, n] of fix) code[at] = (labels[n] - (at + 1)) & 0xff;
  const rom = Buffer.alloc(32768);
  rom.set([0x00, 0xc3, 0x50, 0x01], 0x100);                                  // nop; jp 0x150
  rom.set([0xf3, 0x31, 0xff, 0xdf], 0x150);                                  // di; ld sp,0xDFFF
  rom.set(code, 0x154);
  rom[0x200] = 0xc9; rom[0x203] = 0xc9;                                      // vgb_frame_end and vgb_frame_begin: ret
  rom.write('VLYTEST', 0x134, 'ascii'); rom[0x143] = 0x80;
  let x = 0; for (let i = 0x134; i <= 0x14c; i++) x = (x - rom[i] - 1) & 0xff; rom[0x14d] = x;
  return rom;
}
const MAP = ['      0000C000  _pad      t', '      0000C002  _frames   t', '      0000C004  _a_frames t', '      0000C010  _in_val  t', '      0000C011  _out_val t', '      0000C012  _next    t', '      0000C006  _vgb_started t', '      0000C008  _vgb_frames t', '      00000200  _vgb_frame_end t', '      00000203  _vgb_frame_begin t', '      0000C00A  _vgb_pad_mode t', '      0000C00B  _vgb_pad_val t'].join('\n');

const why = gbcUnavailable({});
test('vly test --target gbc on a tiny ROM: input timing, set, ready, comparisons, failures and skips', { skip: why ? 'Python with PyBoy is not installed' : false }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-gbct-'));
  try {
    fs.writeFileSync(path.join(dir, 'game.gbc'), buildRom());
    fs.writeFileSync(path.join(dir, 'game.map'), MAP);
    const spec = {
      name: 'tiny', gbc: { rom: 'game.gbc', map: 'game.map', hold: 4, widths: { frames: 1 } },
      tests: [
        { name: 'one-frame tap becomes a 4-frame press (the default hold)', frames: 40, input: 'A@10', expect: { bytes: { a_frames: 4 } } },
        { name: 'hold 1 is the script as written', frames: 40, input: 'A@10', gbc: { hold: 1 }, expect: { bytes: { a_frames: 1 } } },
        { name: 'a held button stays held, direction bits map to the pad', frames: 30, input: 'RIGHT+A@5-29', expect: { bytes: { pad: 0x11, a_frames: 25 } } },
        { name: 'set pokes a variable before the first frame, and ready waits', set: { in_val: 7 }, gbc: { ready: { out_val: 7 } }, frames: 3, expect: { bytes: { out_val: 7 } } },
        { name: 'comparisons: >= on a byte, <= on a one-byte word (name:1)', frames: 30, input: 'A@5-29', expect: { bytes: { a_frames: '>=20' }, words: { 'a_frames:1': '<=30' } } },
        { name: 'clock: frames are counted by the runtime counters, and hold defaults to 1', clock: true, frames: 40, input: 'A@10-15', gbc: {}, expect: { bytes: { a_frames: 6, frames: '>=40' } } },
        { name: 'a test with only a picture hash is skipped, not passed', frames: 3, expect: { frameHash: 'abc' } },
        { name: 'a test turned off for the Game Boy', frames: 3, gbc: false, expect: { bytes: { pad: 1 } } },
        { name: 'wrong expectation fails with the value read', frames: 20, input: 'B@3-19', expect: { bytes: { pad: 0x10 } } },
        { name: 'ready that never happens fails', set: { in_val: 1 }, gbc: { ready: { out_val: 9, timeout: 20 } }, frames: 3, expect: { bytes: { pad: 0 } } },
      ],
    };
    fs.writeFileSync(path.join(dir, 'vly.json'), JSON.stringify(spec));
    const r = spawnSync('node', [CLI, 'test', dir, '--target', 'gbc', '--json'], { encoding: 'utf8' });
    const res = JSON.parse(r.stdout);
    const by = Object.fromEntries(res.files[0].results.map((t) => [t.name.slice(0, 20), t]));
    const pick = (prefix) => res.files[0].results.find((t) => t.name.startsWith(prefix));
    assert.equal(pick('one-frame tap').ok, true, JSON.stringify(pick('one-frame tap')));
    assert.equal(pick('hold 1').ok, true, JSON.stringify(pick('hold 1')));
    assert.equal(pick('a held button').ok, true, JSON.stringify(pick('a held button')));
    assert.equal(pick('set pokes').ok, true, JSON.stringify(pick('set pokes')));
    assert.equal(pick('comparisons').ok, true, JSON.stringify(pick('comparisons')));
    assert.equal(pick('clock:').ok, true, JSON.stringify(pick('clock:')));
    assert.equal(pick('a test with only').skipped, true);
    assert.equal(pick('a test turned off').skipped, true);
    const wrong = pick('wrong expectation');
    assert.equal(wrong.ok, false); assert.match(wrong.failures[0], /byte at pad\+0: expected 16, got 32/);
    const never = pick('ready that never');
    assert.equal(never.ok, false); assert.match(never.failures[0], /never reached its ready condition/);
    assert.equal(res.pass, 6); assert.equal(res.fail, 2); assert.equal(res.skipped, 2);
    assert.equal(r.status, 2);
    void by;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
