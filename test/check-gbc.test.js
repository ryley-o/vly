import test from 'node:test';
import assert from 'node:assert/strict';
import { compileToCartridge } from '../src/lang/index.js';
import { Machine } from '../src/core/index.js';
import { checkCartridge, gbcObjects, tilesInUse, gbcShapes, gbcTileUse, gbcEstimate, GBC_COST } from '../src/tools/check.js';

const rom = (src) => compileToCartridge(src, { filename: 't.vly' }).bytes;
const play = (src, frames = 3) => { const m = new Machine(rom(src)); m.boot(); for (let i = 0; i < frames; i++) m.runFrame(0); return m; };
const prog = (body) => `func init() { hide_all_sprites(); lcd(LCD_BG | LCD_OBJ); ${body} }\nfunc frame() {}\n`;
const pick = (r, id) => r.checks.find((c) => c.id === id);

test('gbcObjects: a 16x16 sprite is two 8x16 objects, a 32x32 sprite is eight, a hidden sprite is none', () => {
  assert.equal(gbcObjects(play(prog('sprite(0, 10, 10, 1, SPR_16X16);')).mem).objects, 2);
  assert.equal(gbcObjects(play(prog('sprite(0, 10, 10, 1, SPR_32X32);')).mem).objects, 8);
  assert.equal(gbcObjects(play(prog('sprite(0, 10, 10, 1, SPR_32X32); hide_sprite(0);')).mem).objects, 0);
});

test('gbcObjects: objects off the side of the screen are not counted, and a row of sprites is counted per scanline', () => {
  assert.equal(gbcObjects(play(prog('sprite(0, 200, 10, 1, 0);')).mem).objects, 0);
  const row = gbcObjects(play(prog('var i = 0; while (i < 12) { sprite(i, i * 12, 50, 1, 0); i++; }')).mem);
  assert.equal(row.lineMax, 12);
});

test('tilesInUse counts the distinct tiles of both maps and the sprites', () => {
  const n = tilesInUse(play(prog('set_cell(0, 0, 5); set_cell(1, 0, 6); sprite(0, 10, 10, 9, 0);')).mem);
  assert.ok(n >= 4 && n < 12, `${n}`);   // 0 (the blank cell), 5, 6, 9
});

test('vly check --target gbc: 45 sprites fail, 12 on one row warn, a small game passes, and without the flag nothing is added', () => {
  const many = checkCartridge(rom(prog('var i = 0; while (i < 45) { sprite(i, (i % 9) * 16, (i / 9) * 20 + 4, 1, 0); i++; }')), { frames: 600, gbc: true });
  assert.equal(pick(many, 'gbc_sprites').status, 'fail'); assert.match(pick(many, 'gbc_sprites').message, /45/);
  const row = checkCartridge(rom(prog('var i = 0; while (i < 12) { sprite(i, i * 12, 50, 1, 0); i++; }')), { frames: 600, gbc: true });
  assert.equal(pick(row, 'gbc_sprites').status, 'pass'); assert.equal(pick(row, 'gbc_scanline').status, 'warn');
  const small = checkCartridge(rom(prog('sprite(0, 10, 10, 1, SPR_16X16);')), { frames: 600, gbc: true });
  for (const id of ['gbc_sprites', 'gbc_scanline', 'gbc_tiles', 'gbc_budget']) assert.equal(pick(small, id).status, 'pass', id);
  assert.equal(pick(small, 'gbc_rom').status, 'info');
  const plain = checkCartridge(rom(prog('sprite(0, 10, 10, 1, SPR_16X16);')), { frames: 600 });
  assert.equal(plain.checks.some((c) => c.id.startsWith('gbc')), false);
});

test('vly check --target gbc through the CLI: accepts gbc, refuses any other target', async () => {
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-gbc-'));
  try {
    fs.writeFileSync(path.join(dir, 'main.vly'), prog('sprite(0, 10, 10, 1, SPR_16X16);'));
    const cli = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'cli', 'vly.js');
    const ok = spawnSync('node', [cli, 'check', path.join(dir, 'main.vly'), '--target', 'gbc', '--frames', '600'], { encoding: 'utf8' });
    assert.match(ok.stdout, /gbc_sprites/);
    const bad = spawnSync('node', [cli, 'check', path.join(dir, 'main.vly'), '--target', 'nes', '--frames', '600'], { encoding: 'utf8' });
    assert.notEqual(bad.status, 0); assert.match(bad.stdout + bad.stderr, /--target can only be gbc/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- the per-frame Game Boy checks (frame cost by state, map cells and palette entries per frame, sprite shape, sprite updates, audio, window)
const full = (src) => compileToCartridge(src, { filename: 't.vly' });
const checkGbc = (src, frames = 900) => { const r = full(src); return checkCartridge(r.bytes, { frames, gbc: true, ram: r.stats.ram }); };
const looks = (body, frameBody = '') => `var f;\nfunc init() { hide_all_sprites(); load_font(0); lcd(LCD_BG | LCD_OBJ); ${body} }\nfunc frame() { f++; ${frameBody} }\n`;

test('gbcShapes: an odd first tile on a sprite taller than 8 pixels, 8x8 sprites, and the per-scanline count in 8x16 mode', () => {
  assert.equal(gbcShapes(play(prog('sprite(0, 10, 10, 101, SPR_16X16); sprite(1, 40, 10, 100, SPR_16X16); sprite(2, 70, 10, 7, SPR_8X16);')).mem).odd, 2);
  assert.equal(gbcShapes(play(prog('sprite(0, 10, 10, 100, SPR_16X16); sprite(1, 40, 10, 6, SPR_8X16);')).mem).odd, 0);
  assert.equal(gbcShapes(play(prog('sprite(0, 10, 10, 101, 0); sprite(1, 30, 10, 3, 0);')).mem).odd, 0, 'an 8x8 sprite may use any tile');
  assert.equal(gbcShapes(play(prog('sprite(0, 10, 10, 101, 0); sprite(1, 30, 10, 3, 0);')).mem).singles, 2);
  const row = gbcShapes(play(prog('var i = 0; while (i < 12) { sprite(i, i * 12, 50, 100, 0); i++; }')).mem);
  assert.equal(row.line16Max, 12); assert.equal(row.objects16, 12);
  const big = gbcShapes(play(prog('sprite(0, 10, 10, 100, SPR_32X32);')).mem);
  assert.equal(big.objects16, 8); assert.equal(big.line16Max, 4);
});

test('gbcTileUse: tiles numbered 256 and up (second video bank), and the slots that hold art', () => {
  const u = gbcTileUse(play(prog('load_font(0); sprite(0, 10, 10, 300, 0); set_cell(1, 1, 400); set_cell(2, 1, 5);')).mem);
  assert.equal(u.objHigh, 1); assert.equal(u.bgHigh, 1);
  assert.ok(u.loaded >= 90 && u.loaded < 100, `${u.loaded}`);      // the 95 font glyphs (one is blank)
});

test('vly check --target gbc: a state that costs a lot every frame warns by state; a light state does not', () => {
  const heavy = looks('state = 0;', 'if (state == 0 && f > 60) { state = 1; } if (state == 1) { var i = 0; var s = 0; while (i < 2500) { s += i; i++; } }').replace('var f;', 'var f; var state;');
  const r = checkGbc(heavy, 900);
  const c = pick(r, 'gbc_frame_cost');
  assert.equal(c.status, 'warn'); assert.match(c.message, /state 1/); assert.match(c.message, /over 30%/);
  const light = checkGbc(looks('state = 0;', 'state = 0;').replace('var f;', 'var f; var state;'), 900);
  assert.equal(pick(light, 'gbc_frame_cost').status, 'pass');
});

test('vly check --target gbc: redrawing many map cells a frame warns, a few cells do not', () => {
  const many = checkGbc(looks('', 'fill_cells(0, 0, 20, 8, 1 + (f & 1));'), 600);
  assert.equal(pick(many, 'gbc_cells').status, 'warn'); assert.match(pick(many, 'gbc_cells').message, /more than 40 map cells/);
  const few = checkGbc(looks('', 'set_cell(3, 3, 1 + (f & 1)); set_cell(4, 3, 2 + (f & 1));'), 600);
  assert.equal(pick(few, 'gbc_cells').status, 'pass');
});

test('vly check --target gbc: changing all palettes at once (a fade) warns, flashing one palette does not', () => {
  const fade = checkGbc(looks('', 'var p = 0; while (p < 8) { bg_pal(p, f & 15, (f + 1) & 15, (f + 2) & 15, (f + 3) & 15); obj_pal(p, 0, (f + 1) & 15, (f + 2) & 15, (f + 3) & 15); p++; }'), 600);
  assert.equal(pick(fade, 'gbc_palette').status, 'warn'); assert.match(pick(fade, 'gbc_palette').message, /more than 24 palette entries/);
  const flash = checkGbc(looks('', 'bg_pal(0, f & 15, 0, 0, 0);'), 600);
  assert.equal(pick(flash, 'gbc_palette').status, 'pass');
});

test('vly check --target gbc: a pulse note whose volume changes while it sounds warns; a steady note and a triangle with six volumes behave as said', () => {
  const ramp = checkGbc(looks('', 'tone(0, 440, 15 - (f & 7), 2);'), 600);
  assert.equal(pick(ramp, 'gbc_audio_volume').status, 'warn'); assert.match(pick(ramp, 'gbc_audio_volume').message, /channel 0/);
  const steady = checkGbc(looks('', 'tone(0, 440 + (f & 3) * 20, 9, 2);'), 600);
  assert.equal(pick(steady, 'gbc_audio_volume').status, 'pass');
  const tri = checkGbc(looks('', 'tone(2, 220, 3 + (f & 7), 0);'), 600);
  assert.equal(pick(tri, 'gbc_audio_triangle').status, 'warn');
  assert.equal(pick(steady, 'gbc_audio_triangle'), undefined);
});

test('vly check --target gbc: many sprites that change every frame warn (each is a runtime call), still ones do not; odd tiles and 8x16 line crowding are reported', () => {
  const moving = checkGbc(looks('', 'var i = 0; while (i < 14) { sprite(i, 8 + i * 10, 40 + (f & 7) + i, 100, SPR_16X16); i++; }'), 600);
  assert.equal(pick(moving, 'gbc_sprite_updates').status, 'warn'); assert.match(pick(moving, 'gbc_sprite_updates').message, /14 sprites move/);
  const still = checkGbc(looks('sprite(0, 20, 20, 100, SPR_16X16);', 'sprite(1, 60, 20 + (f & 3), 100, SPR_16X16);'), 600);
  assert.equal(pick(still, 'gbc_sprite_updates').status, 'pass');
  const shape = checkGbc(looks('sprite(0, 20, 20, 101, SPR_16X16);'), 600);
  assert.equal(pick(shape, 'gbc_sprite_shape').status, 'warn'); assert.match(pick(shape, 'gbc_sprite_shape').message, /odd tile/);
  const eights = checkGbc(looks('var i = 0; while (i < 12) { sprite(i, i * 12, 50, 100, 0); i++; }'), 600);
  assert.equal(pick(eights, 'gbc_scanline_16').status, 'warn'); assert.match(pick(eights, 'gbc_scanline_16').message, /8x16 mode/);
  assert.equal(pick(eights, 'gbc_singles').status, 'info');
});

test('vly check --target gbc: the window layer is reported, and nothing new appears without the flag', () => {
  const win = checkGbc(looks('lcd(LCD_BG | LCD_WIN | LCD_OBJ); window_pos(0, 136);'), 600);
  assert.equal(pick(win, 'gbc_window').status, 'info'); assert.match(pick(win, 'gbc_window').message, /WX 0 WY 136/);
  const plain = checkCartridge(full(looks('', 'fill_cells(0, 0, 20, 8, 1 + (f & 1));')).bytes, { frames: 600 });
  assert.equal(plain.checks.some((c) => c.id.startsWith('gbc')), false);
});

// ---- the calibrated per-frame estimate (counted operations -> Game Boy cycles; fitted on STAR RAPTOR, tested on ECHO: see GBC_COST)
test('gbcEstimate: a fixed cost, a cost per moving sprite and per changed palette entry, in lines of 456 cycles; percentiles and the share of late frames', () => {
  const e0 = gbcEstimate([{ moved: 0, pal: 0 }], 'naive');
  assert.ok(Math.abs(e0.mean - GBC_COST.naive.base / 456) < 1e-9);
  const rows = [{ moved: 0, pal: 0 }, { moved: 10, pal: 0 }, { moved: 0, pal: 20 }];
  const e = gbcEstimate(rows, 'naive');
  assert.ok(Math.abs(e.max - (GBC_COST.naive.base + 20 * GBC_COST.naive.perPalette) / 456) < 1e-9);
  assert.ok(Math.abs(e.p50 - (GBC_COST.naive.base + 10 * GBC_COST.naive.perSprite) / 456) < 1e-9);
  assert.equal(e.late, 2 / 3);                                    // 10 moving sprites: 110,000 cycles, 20 palette entries: 114,000 cycles: both over one frame (70,224); the idle frame is not
  assert.ok(e.n === 3);
  assert.ok(gbcEstimate(rows, 'tuned').mean < e.mean, 'the tuned port style costs less per moving sprite');
  assert.deepEqual(gbcEstimate([], 'naive').n, 0);
});

test('gbcEstimate on the calibration games: STAR RAPTOR bot run and ECHO careless play stay within the stated errors', () => {
  const k = GBC_COST.naive, L = 154;
  const lines = (moved, pal) => (k.base + moved * k.perSprite + pal * k.perPalette) / 456;
  assert.ok(lines(0, 0) < L / 4, 'an idle frame is a few dozen lines');
  assert.ok(lines(20, 0) > 2 * L, 'twenty moving sprites through runtime calls need more than two frames (STAR RAPTOR first port: 22.7 frames a second)');
  assert.ok(lines(3, 0) < L, 'a few moving sprites fit in a frame (ECHO)');
});

test('vly check --target gbc: gbc_estimate warns for 30 sprites moving every frame and passes for one', () => {
  const heavy = checkGbc(looks('', 'var i = 0; while (i < 30) { sprite(i, (i * 5 + f) % 150, (i * 4 + f) % 120 + 8, 1, 0); i++; }'), 400);
  const c = pick(heavy, 'gbc_estimate'); assert.ok(c, 'check present');
  assert.equal(c.status, 'warn'); assert.match(c.message, /first port/); assert.match(c.message, /tuned port/);
  const light = checkGbc(looks('', 'sprite(0, 10 + (f % 100), 50, 1, 0);'), 400);
  assert.equal(pick(light, 'gbc_estimate').status, 'pass');
  const plain = checkCartridge(rom(prog('sprite(0, 10, 10, 1, SPR_16X16);')), { frames: 600 });
  assert.equal(plain.checks.some((x) => x.id === 'gbc_estimate'), false);
});

// ---- vly check --profile portable (the CLI turns the gbc measurements into hard limits and adds the source checks)
import { portableProfile } from '../src/tools/portable.js';
import { analyzeGbc } from '../src/gbc/index.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('portable profile: gbc warnings become failures with the profile limits; a clean small game passes', () => {
  const rowSrc = prog('var i = 0; while (i < 12) { sprite(i, i * 12, 50, 1, 0); i++; }');
  const r = portableProfile(checkCartridge(rom(rowSrc), { frames: 600, gbc: true }), null);
  const line = r.checks.find((c) => c.id === 'portable_scanline');
  assert.ok(line && line.status === 'fail' && /profile limit exceeded/.test(line.message), JSON.stringify(line));
  assert.equal(r.ok, false);
  const ok = portableProfile(checkCartridge(rom(prog('sprite(0, 10, 10, 1, 0);')), { frames: 600, gbc: true }), null);
  const bad = ok.checks.filter((c) => c.status === 'fail' && c.id.startsWith('portable_'));
  assert.equal(bad.length, 0, JSON.stringify(bad));
  assert.ok(ok.checks.every((c) => !c.id.startsWith('gbc_')), 'checks are renamed portable_*');
});

test('portable profile: a poke through a computed address is a failure with file:line (no toolchain needed)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-port-'));
  try {
    const f = path.join(dir, 'main.vly');
    fs.writeFileSync(f, 'var k;\nfunc init() { lcd(LCD_BG); }\nfunc frame() {\n  var a = 0x7000 + k;\n  poke8(a, 1);\n  k = (k + 1) & 7;\n}\n');
    const r = portableProfile(checkCartridge(rom(fs.readFileSync(f, 'utf8')), { frames: 600, gbc: true }), analyzeGbc(f));
    const c = r.checks.find((x) => x.id === 'portable_forbidden');
    assert.equal(c.status, 'fail');
    assert.match(c.message, /main\.vly:5/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
