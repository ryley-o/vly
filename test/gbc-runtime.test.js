// The Game Boy Color runtime (runtime/gbc): build its self-test game with SDCC and run the game's own tests on the ROM in PyBoy. Skipped when SDCC or PyBoy is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gbcUnavailable } from '../src/tools/gbctest.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => !spawnSync(cmd, ['--version'], { encoding: 'utf8' }).error;
const missing = !have('sdcc') ? 'SDCC is not installed' : !have('sdasgb') ? 'sdasgb is not installed' : !have('makebin') ? 'makebin is not installed' : gbcUnavailable({});

test('runtime/gbc: the self-test game builds and its tests pass on the ROM (sprite allocator, cells, text, save, banked reads, palettes, input)', { skip: missing || false, timeout: 300000 }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-vgb-'));
  try {
    const b = spawnSync('bash', [path.join(ROOT, 'runtime/gbc/build.sh'), out, 'selftest', path.join(ROOT, 'runtime/gbc/test/selftest.c')], { encoding: 'utf8', env: { ...process.env, VGB_TITLE: 'SELFTEST' } });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    const r = spawnSync('node', [path.join(ROOT, 'cli/vly.js'), 'test', '--target', 'gbc', path.join(ROOT, 'runtime/gbc/test'), '--rom', path.join(out, 'selftest.gb'), '--map', path.join(out, 'selftest.map'), '--json'], { encoding: 'utf8' });
    const res = JSON.parse(r.stdout);
    const bad = res.files.flatMap((f) => f.results).filter((t) => !t.ok && !t.skipped);
    assert.deepEqual(bad, [], JSON.stringify(bad));
    assert.ok(res.pass >= 7, `only ${res.pass} tests ran`);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('runtime/gbc: vgb_rnd / vgb_rand / vgb_mod8 / vgb_srand are VLY-1\'s generator bit for bit (4,800 draws checked against the VLY-1 machine)', { skip: missing || false, timeout: 300000 }, async () => {
  const { compileToCartridge } = await import('../src/lang/index.js');
  const { runCartridge } = await import('../src/tools/run.js');
  const src = `var i; var fr; var ca; var cb; var cc; var cd; var done;
func init() { lcd(LCD_BG); }
func frame() {
  if (done) { return; }
  if (fr == 0) { srand(7, 99); }
  for (var k = 0; k < 40; k++) { ca = ca * 31 + rnd(); cb = cb * 31 + rand(i % 250 + 1); cc = cc * 31 + umod(ca + i * 977, i % 253 + 2); i++; }
  fr++;
  if (fr == 60) { srand(0, 0); cd = rnd(); cd = cd * 31 + rnd(); srand(0x1234, 0xFFFF); cd = cd * 31 + rnd(); done = 1; }
}`;
  const r = compileToCartridge(src, { filename: 'rand.vly' });
  const res = runCartridge(r.bytes, { frames: 70, input: '', audio: false });
  const want = Object.fromEntries(['ca', 'cb', 'cc', 'cd', 'done'].map((n) => [n, res.machine.read16(r.stats.ram[n].addr)]));
  assert.equal(want.done, 1);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-vgbr-'));
  try {
    const b = spawnSync('bash', [path.join(ROOT, 'runtime/gbc/build.sh'), out, 'randtest', path.join(ROOT, 'runtime/gbc/test/randtest.c')], { encoding: 'utf8', env: { ...process.env, VGB_TITLE: 'RANDTEST' } });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    const spec = { target: 'gbc', gbc: { rom: path.join(out, 'randtest.gb'), map: path.join(out, 'randtest.map'), clock: true, boot: 260 }, tests: [{ name: 'rand', frames: 70, expect: { words: { ...want, vm_oam_drop: 0 } } }] };            // a hand ROM has no vm_oam_drop: the guard is skipped, not failed
    fs.writeFileSync(path.join(out, 'spec.json'), JSON.stringify(spec));
    const t = spawnSync('node', [path.join(ROOT, 'cli/vly.js'), 'test', '--target', 'gbc', path.join(out, 'spec.json')], { encoding: 'utf8' });
    assert.match(t.stdout, /1 passed, 0 failed/, t.stdout + t.stderr);
    assert.match(t.stdout, /vm_oam_drop not in this ROM's map: not checked/, t.stdout);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('vly port diff names its suspects: a map cell the runtime never wrote (the boot logo) and a tile that is empty in video memory', { skip: missing || false, timeout: 300000 }, async () => {
  const { encodePNG } = await import('../src/tools/png.js');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-vgbs-'));
  try {
    const b = spawnSync('bash', [path.join(ROOT, 'runtime/gbc/build.sh'), out, 'suspect', path.join(ROOT, 'runtime/gbc/test/suspect.c')], { encoding: 'utf8', env: { ...process.env, VGB_TITLE: 'SUSPECT' } });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    fs.writeFileSync(path.join(out, 'white.png'), encodePNG(160, 144, Buffer.alloc(160 * 144 * 4, 255), 4));
    const job = { rom: path.join(out, 'suspect.gb'), map: path.join(out, 'suspect.map'), frames: 3, buttons: [0, 0, 0], compare: [{ frame: 2, vly: path.join(out, 'white.png'), diff: path.join(out, 'd.png'), side: path.join(out, 's.png') }] };
    fs.writeFileSync(path.join(out, 'job.json'), JSON.stringify(job));
    const r = spawnSync('python3', [path.join(ROOT, 'tools/gbc/vlyport.py'), path.join(out, 'job.json')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const sus = JSON.parse(r.stdout).compare['2'].suspects;
    assert.ok(sus.some((x) => /never wrote/.test(x) && /screen_off\(\); clear_maps\(\)/.test(x)), JSON.stringify(sus));
    assert.ok(sus.some((x) => /empty in video memory/.test(x) && /40/.test(x)), JSON.stringify(sus));
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});
