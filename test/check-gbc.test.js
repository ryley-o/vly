import test from 'node:test';
import assert from 'node:assert/strict';
import { compileToCartridge } from '../src/lang/index.js';
import { Machine } from '../src/core/index.js';
import { checkCartridge, gbcObjects, tilesInUse } from '../src/tools/check.js';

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
