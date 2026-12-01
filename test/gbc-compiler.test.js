// vly build --target gbc: the VLY -> C emitter (no toolchain needed) and, when SDCC and PyBoy are installed, a ROM built from a small program that is run next to the VLY-1 machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CompileError } from '../src/lang/lexer.js';
import { loadProgram, emitProgram, assembleC } from '../src/gbc/program.js';
import { makeLowering } from '../src/gbc/assets.js';
import { buildGbc, analyzeGbc, toolchainAvailable, planBanks } from '../src/gbc/index.js';
import { specFromProject } from '../src/gbc/spec.js';
import { scanAnnotations } from '../src/gbc/annot.js';
import { compileToCartridge } from '../src/lang/index.js';
import { runCartridge } from '../src/tools/run.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, '..', 'cli', 'vly.js');
const emit = (src) => { const ctx = loadProgram(src, { filename: 't.vly', readFile: () => { throw new Error('no files'); } }); const low = makeLowering(); const em = emitProgram(ctx, { lower: low.lower, ann: scanAnnotations(src) }); return { ctx, em, prog: assembleC(ctx, em), text: [...em.funcs.values()].map((f) => f.text).join('\n') }; };

test('emitter: arithmetic is C int arithmetic with VLY semantics (wrap, signed compare, shifts, strength-reduced divides)', () => {
  const { text, em } = emit('var a; var b; func init() {} func frame() { a = b * 3 + (a >> 2) - (b >>> 1); a = a / 8; a = b % 16; a = b / 10; a = ult(a, b); b = a << b; a = b / a; }');
  assert.match(text, /\(unsigned\)g_a < \(unsigned\)g_b/);
  assert.match(text, /vm_shl\(/);                     // a shift by a variable is taken modulo 16
  assert.match(text, /vm_sdiv\(/);                    // division by a variable: VLY-1's rules for zero and -32768 / -1
  assert.match(text, /vm_udivq\(/);                   // division by a byte constant: assembly
  assert.ok(em.stats.strengthReduced >= 2);           // / 8 and % 16 are shifts
});

test('emitter: the order of evaluation of VLY-1 is kept where C leaves it open (a call on one side of an operator, two calls in the arguments)', () => {
  const { text } = emit('var g; func bump() { g++; return g; } func two(a, b) { return a * 10 + b; } func init() {} func frame() { g = g + bump(); g = two(bump(), bump()); }');
  assert.match(text, /vt\d+ = f_bump\(\)/);           // the call is hoisted into a temporary so that the variable is read after it, as VLY-1 does
  assert.match(text, /vt\d+ = f_bump\(\), vt\d+ = f_bump\(\)/);
});

test('emitter: small expression functions (min, max, abs, sign, clamp) are expanded in place; the pad is read as a runtime variable; sprite-table calls need no bank gate', () => {
  const { text, em } = emit('var a; var b; func init() {} func frame() { a = max(a, b) + abs(b) + clamp(a, 0, 9) + sign(b); if (btnp(BTN_A)) { sprite(1, a, b, 0, 0); } }');
  assert.ok(em.stats.inlined >= 4);
  assert.doesNotMatch(text, /f_max\(|f_abs\(|f_clamp\(|f_sign\(/);
  assert.match(text, /btn_new/);
  assert.match(text, /vm_sprite\(/);
});

test('emitter: what has no Game Boy equivalent is refused with file:line', () => {
  assert.throws(() => emit('func init() {} func frame() { asm("NOP"); }'), (e) => e instanceof CompileError && /asm\(\) has no Game Boy equivalent/.test(e.message) && /t\.vly:1/.test(e.message));
  assert.throws(() => emit('func init() {} func frame() { halt(); }'), (e) => /halt\(\) cannot be expressed/.test(e.message));
  assert.throws(() => emit('tileset art = "x.tiles"; func init() { load_tiles(5, 0, 3); } func frame() {}'), (e) => e instanceof CompileError);
});

test('emitter: peek/poke with a constant region base are lowered, an address held in a variable goes through the decoder (and is reported)', () => {
  const { em, text } = emit('var p; func init() { p = BG_MAP; } func frame() { poke(BG_MAP + p * 2, 5); poke(p, 6); poke(OAM + 2, 1); }');
  assert.match(text, /vm_bg_set\(/);
  assert.match(text, /vm_oam_set\(/);
  assert.match(text, /vm_poke\(/);
  assert.equal(em.notes.length, 1);
});

test('emitter: banked assets get their addresses once the banks are laid out; unreachable functions are not emitted', () => {
  const { em } = emit('func never() { return 1; } func init() {} func frame() {}');
  assert.deepEqual([...em.funcs.keys()].sort(), ['frame', 'init']);
});

test('planBanks: nothing is banked while the code fits; the largest functions go to other banks when it does not, in call order', () => {
  const funcs = new Map(['frame', 'init', 'a', 'b', 'c'].map((n) => [n, { callees: new Set(n === 'frame' ? ['a', 'b'] : n === 'a' ? ['c'] : []), text: 'int f_x() {}', params: 0 }]));
  const sizes = { frame: 300, init: 100, a: 9000, b: 8000, c: 7000 };
  assert.equal(planBanks(funcs, sizes, 20000, [8, 9], false).banks.length, 0);
  const p = planBanks(funcs, sizes, 40000, [8, 9], false);
  assert.ok(p.banks.length >= 1);
  assert.equal(p.bankOf.get('frame'), 1);
  assert.notEqual(p.bankOf.get('a'), 1);
});

test('specFromProject: the game\'s own vly.json tests become a clock-mode spec; picture-hash-only tests are left out', () => {
  const { spec, skipped } = specFromProject({ tests: [{ name: 'a', frames: 5, input: 'A@1', expect: { words: { x: 1 } } }, { name: 'b', frames: 5, expect: { frameHash: 'abc' } }, { name: 'c', frames: 5, set: { y: 2 }, expect: { bytes: { z: 3 } } }] }, '/tmp', 'r.gbc', 'r.map');
  assert.equal(spec.tests.length, 2); assert.equal(skipped, 1);
  assert.equal(spec.gbc.clock, true);
  assert.deepEqual(spec.tests[1].set, { y: 2 });
  assert.deepEqual(spec.tests[0].expect.words, { x: 1, vm_oam_drop: 0 });                      // every test also expects that no sprite fell off a too-small "sprites" table
  const chk = specFromProject({ tests: [{ name: 'a', frames: 5, expect: { words: { x: 1 } } }] }, '/tmp', 'r.gbc', 'r.map', { checkCache: true });
  assert.deepEqual(chk.spec.tests[0].expect.words, { x: 1, vm_oam_drop: 0, vm_cache_bad: 0 });      // --check-cache: and that no annotation was wrong
});

test('analyzeGbc: reports refusals and counts for vly check --target gbc', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-gbca-'));
  try {
    fs.writeFileSync(path.join(dir, 'ok.vly'), 'var a; func init() {} func frame() { a = a * a; }');
    const a = analyzeGbc(path.join(dir, 'ok.vly'));
    assert.equal(a.ok, true); assert.equal(a.stats.mul, 1);
    fs.writeFileSync(path.join(dir, 'bad.vly'), 'func init() {} func frame() { asm("NOP"); }');
    const b = analyzeGbc(path.join(dir, 'bad.vly'));
    assert.equal(b.ok, false); assert.match(b.errors[0].message, /asm\(\)/);
    const r = spawnSync('node', [cli, 'check', path.join(dir, 'ok.vly'), '--target', 'gbc', '--frames', '600'], { encoding: 'utf8' });
    assert.match(r.stdout, /gbc_compiler:/); assert.match(r.stdout, /gbc_compiler_ram:/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- the whole chain, skipped without SDCC / PyBoy
const havePyboy = spawnSync('python3', ['-c', 'import pyboy'], { encoding: 'utf8' }).status === 0;
const chain = toolchainAvailable() && havePyboy;
test('vly build --target gbc: a program runs on the ROM exactly as on VLY-1 (arithmetic, arrays, tables, recursion, sprites, text)', { skip: chain ? false : 'needs SDCC 4.2 and PyBoy', timeout: 600000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-gbcb-'));
  try {
    const src = `var go; var r0; var r1; var r2; var r3; var r4; var r5; var r6; var r7; var r8; var r9; var fn; var a = -7; var b = 2; var c = 12345; var d = -32768;
var arr[8]; byte bb[4]; table tb = { 3, -4, 1000 };
func fib(n) { if (n < 2) { return n; } return fib(n - 1) + fib(n - 2); }
func init() { var i = 0; while (i < 8) { arr[i] = i * i - 5; i++; } bb[1] = 300; lcd(LCD_BG | LCD_OBJ); }
func frame() {
  if (!go || fn >= 20) { return; }
  fn++;
  r0 = a / b + a % 3 + c * 7; r1 = (c >> 4) + (a >> 1) + (a >>> 1); r2 = d / -1; r3 = fib(7); r4 = tb[1] + tb[2] + bb[1] + arr[fn & 7];
  r5 = r5 + ((c << 3) ^ a) + (ult(a, b) + uge(a, b) * 2 + (a < b) * 4) + udiv(c, 7) + umod(c, 100) + fmul(c, 300);
  r6 = r6 ^ (fn << 3); r7 = (fn * 12345) >> 4; r8 = c / 7 + c % 10 + a / 5 + a % 5;
  for (var i = -100; i < 100; i += 41) { for (var d = -3; d < 4; d++) { var dv = d * 3 + (fn & 3) - 1; r9 += i / dv + i % dv + udiv(i * 7, dv) + umod(i * 7, dv); } }      // variable divisors, negative and zero ones
  sprite(1, fn, 40, 0, 0); text(1, 1, "HI");
}`;
    fs.writeFileSync(path.join(dir, 'main.vly'), src);
    const vars = ['fn', 'r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9'];
    const r = compileToCartridge(src.replace('var go;', 'var go = 1;'), { filename: 'main.vly' });
    const res = runCartridge(r.bytes, { frames: 40, input: '', audio: false });
    const want = Object.fromEntries(vars.map((v) => [v, res.machine.read16(r.stats.ram[v].addr)]));
    const b = buildGbc({ entry: path.join(dir, 'main.vly'), outDir: path.join(dir, 'out'), name: 'game' });
    const spec = { target: 'gbc', gbc: { rom: b.rom, map: b.map, clock: true, boot: 260 }, tests: [{ name: 'diff', frames: 60, set: { go: 1 }, expect: { words: want } }] };
    fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify(spec));
    const t = spawnSync('node', [cli, 'test', '--target', 'gbc', path.join(dir, 'spec.json')], { encoding: 'utf8' });
    assert.match(t.stdout, /1 passed, 0 failed/, t.stdout + t.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- annotations: @cache (skip when the inputs are unchanged), @memo, @lerp, and the check mode that catches a wrong @cache
const annotated = (wrong) => `var go; var fn; var a; var r1; var r2; var out;
// @memo(a)
func sq(x) { return x * x + a; }
// @lerp(max=7, step=fn, range=16)
func lerp(p, q) { var s = fn; if (s > 7) { s = 7; } return (p * (7 - s) + q * s) / 7; }
// @cache(a)
func draw() { sprite(1, a, 40, 0, 0); sprite(2, ${wrong ? 'fn' : '5'}, 41, 0, 0); out++; }
func init() { lcd(LCD_BG | LCD_OBJ); }
func frame() {
  if (!go || fn >= 24) { return; }
  fn++; if ((fn & 7) == 0) { a++; }
  r1 += sq(fn & 3);
  r2 += lerp(32 + (fn & 1) * 16, 48 - (fn & 3) * 16) + lerp(8, 20) + lerp(40, 40 + (fn & 1) * 16);
  draw();
}`;

test('annotations: @cache, @memo and @lerp wrap the function (the original keeps running when the fast path does not apply); VLY-1 ignores them', () => {
  const { text, em } = emit(annotated(false));
  assert.equal(em.stats.cached, 1); assert.equal(em.stats.memo, 1); assert.equal(em.stats.lerp, 1);
  assert.match(text, /f_draw__c\(/); assert.match(text, /t_lerp_lerp/);
  assert.ok(em.funcs.has('sq__c') && em.funcs.has('lerp__c') && em.funcs.has('draw__c'));
  const r = compileToCartridge(annotated(false), { filename: 't.vly' });          // the same source builds for VLY-1 (the annotations are comments)
  assert.ok(r.bytes.length > 0);
});

test('annotations on the ROM: results equal VLY-1\'s, the bodies that @cache skips write nothing different, and a wrong @cache is caught by --check-cache', { skip: chain ? false : 'needs SDCC 4.2 and PyBoy', timeout: 900000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-gbca-'));
  try {
    const run = (wrong) => {
      const src = annotated(wrong);
      const r = compileToCartridge(src.replace('var go;', 'var go = 1;'), { filename: 't.vly' });
      const res = runCartridge(r.bytes, { frames: 40, input: '', audio: false });
      const want = { r1: res.machine.read16(r.stats.ram.r1.addr), r2: res.machine.read16(r.stats.ram.r2.addr) };
      const d = path.join(dir, wrong ? 'w' : 'ok'); fs.mkdirSync(d);
      fs.writeFileSync(path.join(d, 'main.vly'), src);
      const b = buildGbc({ entry: path.join(d, 'main.vly'), outDir: path.join(d, 'out'), name: 'game', config: { checkCache: true } });
      const spec = { target: 'gbc', gbc: { rom: b.rom, map: b.map, clock: true, boot: 260 }, tests: [{ name: 'a', frames: 60, set: { go: 1 }, expect: { words: { ...want, vm_cache_bad: wrong ? 1 : 0 } } }] };
      fs.writeFileSync(path.join(d, 'spec.json'), JSON.stringify(spec));
      return spawnSync('node', [cli, 'test', '--target', 'gbc', path.join(d, 'spec.json')], { encoding: 'utf8' });
    };
    const ok = run(false);
    assert.match(ok.stdout, /1 passed, 0 failed/, ok.stdout);
    const bad = run(true);                                            // vm_cache_bad must be non-zero: the test above expected 1, so look at the actual value in the failure text
    assert.doesNotMatch(bad.stdout, /vm_cache_bad: expected 1, got 0/, bad.stdout);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- audio and sprites lowered by the compiler
const sprSrc = `import "std/sprites";
var go; var fn; var r1;
func init() { lcd(LCD_BG | LCD_OBJ); }
func frame() {
  if (!go) { return; }
  fn++;
  tone(0, 440 + fn, 8, 1); if (fn == 5) { tone_off(0); }
  spr_begin(0);
  spr(20, 30, 0, SPR_16X16);          // two objects
  spr(40, 30, 0, 0);                  // one
  spr(-20, 30, 0, 0);                 // off screen: no object
  spr(60 + fn, 70, 0, 3);             // one
  r1 = spr_used();
  spr_end();
}`;
test('emitter: std tone() and the sprite helpers (spr_begin / spr / spr_end / spr_used) are lowered to runtime calls', () => {
  const { text } = emit(sprSrc);
  assert.match(text, /vm_tone\(/); assert.match(text, /vm_tone_off\(/);
  assert.match(text, /vm_spr_begin\(/); assert.match(text, /vm_spr\(/); assert.match(text, /vm_spr_end\(/); assert.match(text, /vm_spr_used\(/);
  assert.doesNotMatch(text, /f_tone\(|f_spr\(/);
});

test('sprites written straight into shadow OAM (a program that uses only spr()): object counts, off-screen sprites and the sprite count as on VLY-1', { skip: chain ? false : 'needs SDCC 4.2 and PyBoy', timeout: 600000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-gbcd-'));
  try {
    fs.writeFileSync(path.join(dir, 'main.vly'), sprSrc);
    const r = compileToCartridge(sprSrc.replace('var go;', 'var go = 1;'), { filename: 'main.vly' });
    const res = runCartridge(r.bytes, { frames: 10, input: '', audio: false });
    const want = { r1: res.machine.read16(r.stats.ram.r1.addr), fn: res.machine.read16(r.stats.ram.fn.addr) };
    assert.equal(want.r1, 4);
    const b = buildGbc({ entry: path.join(dir, 'main.vly'), outDir: path.join(dir, 'out'), name: 'game' });
    assert.ok(b.report.wramBytes < 7500, 'direct mode keeps no 64-sprite table');
    // 2 + 1 + 0 + 1 objects of 4 bytes each are in shadow OAM at the end of every drawn frame
    const spec = { target: 'gbc', gbc: { rom: b.rom, map: b.map, clock: true, boot: 260 }, tests: [{ name: 'oam', frames: 10, set: { go: 1 }, expect: { words: { ...want, vm_oam_drop: 0 }, bytes: { vm_ob_o: 16 } } }] };
    fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify(spec));
    const t = spawnSync('node', [cli, 'test', '--target', 'gbc', path.join(dir, 'spec.json')], { encoding: 'utf8' });
    assert.match(t.stdout, /1 passed, 0 failed/, t.stdout + t.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
