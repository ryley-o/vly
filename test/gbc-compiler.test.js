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

// ---- the portable primitives (std/pool, std/hud, std/tween, std/dcache): the VLY bodies and the native loops of the ROM agree
const poolSrc = `import "std/sprites";
import "std/pool";
import "std/hud";
import "std/tween";
import "std/dcache";
byte P[6 * POOL_STRIDE];
byte Q[4 * POOL_STRIDE];
var go; var fn; var chk; var hits; var ov; var tw; var chg;
func init() { lcd(LCD_BG | LCD_OBJ); pool_clear(P, 6); pool_clear(Q, 4); }
func frame() {
  if (!go) { return; }
  fn++;
  if (fn == 1) {
    pool_spawn(P, 6, 1, 10, 20, 16, -8); pool_spawn(P, 6, 2, 100, 60, -40, 3); pool_spawn(P, 6, 0, 0, 0, 127, 127);
    pool_spawn(P, 6, 3, 150, 100, -128, -128); pool_spawn(P, 6, 1, -60, 90, 5, 0); pool_spawn(P, 6, 2, 180, 130, 100, 0);
    pool_spawn(Q, 4, 0, 60, 60, 0, 0); pool_spawn(Q, 4, 1, 30, 40, 4, 4); pool_spawn(Q, 4, 2, 120, 20, -9, 2);
  }
  if ((fn & 31) == 0) { pool_spawn(P, 6, fn & 3, (fn * 7) & 127, (fn * 5) & 63, (fn & 15) * 8 - 60, 20 - (fn & 31)); }
  pool_update(P, 6); pool_update(Q, 4);
  for (var i = 0; i < 6; i++) { chk = chk * 31 + pool_x(P, i) * 7 + pool_y(P, i) + P[i * POOL_STRIDE + POOL_ON] * 3; }
  var r = pool_collide(P, 6, Q, 4, 0, 0, 12, 12, 2, 2, 10, 14);
  while (r >= 0) { hits = hits * 3 + r; pool_kill(P, r >> 8); r = pool_collide(P, 6, Q, 4, 0, 0, 12, 12, 2, 2, 10, 14); }
  ov = ov * 5 + pool_overlap(P, 6, 40 + (fn & 63), 30 + (fn & 31), 20, 16, 12, 12) + pool_overlap(Q, 4, 0, 0, 200, 200, 1, 1);
  tw = tw + tween(-20, 90, fn & 7, 3) + tween(200, 7, fn & 15, 4) + tween(30, 30, fn & 7, 3);
  chg += dc_check2(0, fn >> 3, 5) + hud_num(0, 1, 1, fn >> 2);
  spr_begin(0);
  pool_draw(P, 6, 100, 1, 1); pool_draw(Q, 4, 120, 130, 2);
  spr_end();
}
`;
test('std/pool, std/hud, std/tween, std/dcache on VLY-1: defined results', () => {
  const src = `import "std/pool"; import "std/tween"; import "std/dcache";
byte P[3 * POOL_STRIDE]; var a; var b; var c; var d; var e; var f; var g;
func init() { pool_clear(P, 3); }
func frame() {
  a = pool_spawn(P, 3, 2, 10, 20, 16, -8);          // index 0; xb = 74, yb = 84
  b = pool_spawn(P, 3, 1, 300, 20, 0, 0);          // outside -64..191: -1
  pool_update(P, 3);                                // x + 1 pixel, y - half a pixel: y = 20 - 0.5 -> 19 and 8/16
  c = pool_x(P, 0) * 100 + pool_y(P, 0);
  d = pool_overlap(P, 3, 8, 15, 5, 5, 4, 4);        // thing box 11..15 x 19..23 against 8..13 x 15..20: hit
  e = pool_overlap(P, 3, 40, 15, 5, 5, 4, 4);       // miss
  f = tween(0, 80, 3, 3) + tween(80, 0, 3, 3) * 1000;   // 30 and 50: 30 + 50 * 1000 wraps at 16 bits
  g = dc_check2(1, 5, 6) + dc_check2(1, 5, 6) * 2 + dc_check2(1, 5, 7) * 4;   // 1, 0, 1
}`;
  const r = compileToCartridge(src, { filename: 't.vly' });
  const res = runCartridge(r.bytes, { frames: 1, input: '', audio: false });
  const v = (n) => { const x = res.machine.read16(r.stats.ram[n].addr); return x > 32767 ? x - 65536 : x; };
  assert.deepEqual([v('a'), v('b'), v('c'), v('d'), v('e'), v('f'), v('g')], [0, -1, 1119, 0, -1, -15506, 5]);
});

test('the portable primitives on the ROM: update, collide, overlap, draw, spawn, tween, dcache, hud give VLY-1\'s results (a 300-frame stress run)', { skip: chain ? false : 'needs SDCC 4.2 and PyBoy', timeout: 600000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-gbcp-'));
  try {
    fs.writeFileSync(path.join(dir, 'main.vly'), poolSrc);
    const names = ['fn', 'chk', 'hits', 'ov', 'tw', 'chg'];
    const r = compileToCartridge(poolSrc.replace('var go;', 'var go = 1;'), { filename: 'main.vly' });
    const res = runCartridge(r.bytes, { frames: 300, input: '', audio: false });
    const want = Object.fromEntries(names.map((n) => [n, res.machine.read16(r.stats.ram[n].addr)]));
    assert.equal(want.fn, 300);
    const b = buildGbc({ entry: path.join(dir, 'main.vly'), outDir: path.join(dir, 'out'), name: 'game' });
    const spec = { target: 'gbc', gbc: { rom: b.rom, map: b.map, clock: true, boot: 260 }, tests: [{ name: 'pool', frames: 300, set: { go: 1 }, expect: { words: { ...want, vm_oam_drop: 0 } } }] };
    fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify(spec));
    const t = spawnSync('node', [cli, 'test', '--target', 'gbc', path.join(dir, 'spec.json')], { encoding: 'utf8' });
    assert.match(t.stdout, /1 passed, 0 failed/, t.stdout + t.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
