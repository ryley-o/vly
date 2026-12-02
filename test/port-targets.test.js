// "targets": ["vly1", "gbc"] in vly.json (GBC-aware mode) and `vly port` (trace, diff, perf, status). The pure parts always run; the ROM parts need SDCC 4.2 and PyBoy and are skipped without them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { projectTargets, targetsGbc } from '../src/tools/targets.js';
import { portRating, portableProfile } from '../src/tools/portable.js';
import { perfStats, traceResult, standardInput, loadProject, PERF_NOTE } from '../src/tools/port.js';
import { toolchainAvailable } from '../src/gbc/index.js';
import { gbcUnavailable } from '../src/tools/gbctest.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const cli = path.join(ROOT, 'cli', 'vly.js');
const chain = toolchainAvailable() && !gbcUnavailable();
const vly = (args, cwd, timeout = 900000) => spawnSync('node', [cli, ...args], { cwd, encoding: 'utf8', timeout });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vly-targets-'));
const SMALL = 'var k;\nfunc init() { lcd(LCD_BG | LCD_OBJ); hide_all_sprites(); }\nfunc frame() { k++; sprite(0, k & 127, 40, 1, 0); }\n';
const project = (dir, cfg, src = SMALL) => { fs.mkdirSync(path.join(dir, 'src'), { recursive: true }); fs.writeFileSync(path.join(dir, 'src', 'main.vly'), src); fs.writeFileSync(path.join(dir, 'vly.json'), JSON.stringify({ name: 'small', entry: 'src/main.vly', ...cfg })); };

test('targets: the default is ["vly1"], "gbc" turns the GBC-aware mode on, anything else is an error that says how to fix it', () => {
  assert.deepEqual(projectTargets({}), ['vly1']); assert.deepEqual(projectTargets(null), ['vly1']);
  assert.equal(targetsGbc({ targets: ['vly1'] }), false); assert.equal(targetsGbc({ targets: ['vly1', 'gbc'] }), true); assert.equal(targetsGbc({ targets: ['gbc'] }), true);
  assert.throws(() => projectTargets({ targets: 'gbc' }), /must be a list/);
  assert.throws(() => projectTargets({ targets: ['vly1', 'nes'] }), /"vly1" and\/or "gbc"/);
});

test('port difficulty rating: easy when the compiled ROM should hold 60, moderate when only a hand port could, hard when even that misses', () => {
  assert.equal(portRating(40, 80).rating, 'easy');
  assert.equal(portRating(70, 120).rating, 'moderate');
  assert.equal(portRating(70, 200).rating, 'hard');
  assert.match(portRating(70, 120).text, /hand port/);
});

test('GBC-aware profile: limits fail, the frame rate only warns (never fails), with a rating', () => {
  const est = 'estimated Game Boy frame work (calibrated): a first port: mean 300 lines of 154, p95 600, worst 900; a tuned port (entity lists): mean 90 lines of 154, p95 200, worst 300, 10% of frames over a frame';
  const mk = () => ({ ok: true, checks: [{ id: 'gbc_estimate', status: 'warn', message: est }, { id: 'gbc_scanline', status: 'warn', message: '12 objects share a line' }] });
  const aware = portableProfile(mk(), null, { aware: true });
  assert.equal(aware.checks.find((c) => c.id === 'portable_estimate').status, 'warn');
  assert.equal(aware.checks.find((c) => c.id === 'portable_estimate').rating, 'hard');
  assert.equal(aware.checks.find((c) => c.id === 'portable_scanline').status, 'fail');
  assert.equal(aware.ok, false);                                                      // only because of the scanline limit
  const rateOnly = portableProfile({ ok: true, checks: [{ id: 'gbc_estimate', status: 'warn', message: est }] }, null, { aware: true });
  assert.equal(rateOnly.ok, true);
  const flag = portableProfile({ ok: true, checks: [{ id: 'gbc_estimate', status: 'warn', message: est }] }, null);               // --profile portable keeps its own rule
  assert.equal(flag.checks[0].status, 'fail');
});

test('without the setting nothing about the Game Boy appears in vly check or vly test; with it the profile is reported', () => {
  const plain = tmp(), aware = tmp();
  try {
    project(plain, {}); project(aware, { targets: ['vly1', 'gbc'] });
    const c0 = vly(['check', '--frames', '600', '--json'], plain);
    assert.doesNotMatch(c0.stdout, /gbc|portable|Game Boy/i, c0.stdout.slice(0, 400));
    const c1 = vly(['check', '--frames', '600', '--json'], aware);
    const ids = JSON.parse(c1.stdout).checks.map((c) => c.id);
    assert.ok(ids.includes('portable_sprites') && ids.includes('portable_estimate'), ids.join(','));
    assert.ok(!ids.some((i) => i.startsWith('gbc_')));
    const c2 = vly(['check', '--frames', '600'], aware);
    assert.match(c2.stdout, /GBC-aware/);
    fs.writeFileSync(path.join(plain, 'vly.json'), JSON.stringify({ name: 'small', entry: 'src/main.vly', tests: [{ name: 'runs', frames: 20, expect: { words: { k: 20 } } }] }));
    const t0 = vly(['test'], plain);
    assert.match(t0.stdout, /1 passed, 0 failed/); assert.doesNotMatch(t0.stdout, /GBC|Game Boy/i);
  } finally { fs.rmSync(plain, { recursive: true, force: true }); fs.rmSync(aware, { recursive: true, force: true }); }
});

test('GBC-aware vly check: a raw poke through a computed address and too many sprites on a line are failures with file:line', () => {
  const dir = tmp();
  try {
    project(dir, { targets: ['vly1', 'gbc'] }, 'var k;\nfunc init() { lcd(LCD_BG | LCD_OBJ); hide_all_sprites(); }\nfunc frame() {\n  var a = 0x7000 + k;\n  poke8(a, 1);\n  k = (k + 1) & 7;\n  for (var i = 0; i < 12; i++) { sprite(i, i * 12, 50, 1, 0); }\n}\n');
    const r = vly(['check', '--frames', '600', '--json'], dir);
    const checks = JSON.parse(r.stdout).checks;
    const forb = checks.find((c) => c.id === 'portable_forbidden');
    assert.equal(forb.status, 'fail'); assert.match(forb.message, /main\.vly:5/);
    assert.equal(checks.find((c) => c.id === 'portable_scanline').status, 'fail');
    assert.notEqual(r.status, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('GBC-aware vly test: the profile line is added; the ROM tests run when SDCC and PyBoy are there and are skipped with a clear message when not', { timeout: 900000 }, () => {
  const dir = tmp();
  try {
    project(dir, { targets: ['vly1', 'gbc'], tests: [{ name: 'runs', frames: 20, expect: { words: { k: 20 } } }] });
    const r = vly(['test'], dir);
    assert.match(r.stdout, /PASS  vly.json :: GBC-aware profile/);
    if (chain) assert.match(r.stdout, /PASS  vly.json :: GBC-aware ROM :: runs/, r.stdout + r.stderr);
    else assert.match(r.stdout, /SKIP  vly.json :: GBC-aware ROM tests: /);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('port trace result: the first divergence frame, both values, and a clean match', () => {
  const built = { stats: { ram: { a: { bytes: 2 }, b: { bytes: 2 } } } };
  const std = { frames: 4, from: 'x', sets: {} };
  const same = traceResult({ dir: '/nonexistent', entry: '/nonexistent/main.vly', work: os.tmpdir() }, {}, built, std, ['a', 'b'], { values: { a: [1, 2, 3, 4], b: [0, 0, 0, 0] } }, { hold: true, values: { a: [1, 2, 3, 4], b: [0, 0, 0, 0] } });
  assert.equal(same.match, true); assert.equal(same.divergence, null);
  const prj = { dir: os.tmpdir(), entry: path.join(os.tmpdir(), 'nope', 'main.vly'), work: os.tmpdir() };
  fs.mkdirSync(path.dirname(prj.entry), { recursive: true });
  const diff = (() => { try { return traceResult(prj, {}, built, std, ['a', 'b'], { values: { a: [1, 2, 3, 4], b: [0, 0, 5, 5] } }, { hold: true, values: { a: [1, 2, 3, 4], b: [0, 0, 0, 5] } }); } catch (e) { return { err: e.message }; } })();
  assert.equal(diff.match, false); assert.equal(diff.divergence.frame, 2);
  assert.deepEqual(diff.divergence.differing, [{ name: 'b', vly1: 5, rom: 0 }]);
});

test('port perf statistics: frames a second from lines of work (154 = one video frame), late frames, worst', () => {
  const s = perfStats([100, 100, 200, 400]);                 // 1 + 1 + 2 + 3 video frames for 4 game frames
  assert.equal(s.fps, Math.round(600 * 4 / 7) / 10);
  assert.equal(s.worst_lines, 400); assert.equal(s.late_percent, 50);
  assert.match(PERF_NOTE, /RECOMMENDED, not enforced/);
});

test('port: the standard input is the longest recorded run of the project (inputFile first), else START', () => {
  const prj = loadProject(path.join(ROOT, 'games', 'nova-sweep'));
  const std = standardInput(prj);
  assert.match(std.from, /holding A/); assert.ok(std.frames >= 500);
  assert.equal(standardInput({ cfg: {}, dir: '.' }).text, 'START@30');
});

test('vly port status on NOVA SWEEP: build, its tests on the ROM, the trace and the pictures all pass; the speed is only a recommendation', { skip: chain ? false : 'needs SDCC 4.2 and PyBoy', timeout: 1500000 }, () => {
  const r = vly(['port', 'status', '--json'], path.join(ROOT, 'games', 'nova-sweep'), 1500000);
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, true, r.stdout.slice(0, 800));
  const by = Object.fromEntries(j.checks.map((c) => [c.id, c]));
  assert.equal(by.tests.status, 'pass'); assert.equal(by.trace.status, 'pass'); assert.equal(by.pictures.status, 'pass'); assert.equal(by.speed.status, 'info');
  assert.ok(by.speed.perf.fps > 20 && by.speed.recommended_fps === 30);
  assert.ok(by.pictures.states.every((s) => s.differing_pixels === 0), 'NOVA SWEEP pictures are exact from a clean start');
});

test('vly port trace / perf / diff on TUMBLE: matches frame by frame, reports lines per frame, pictures are exact (title shower included)', { skip: chain ? false : 'needs SDCC 4.2 and PyBoy', timeout: 1500000 }, () => {
  const cwd = path.join(ROOT, 'games', 'tumble');
  const t = JSON.parse(vly(['port', 'trace', '--frames', '400', '--json'], cwd, 1500000).stdout);
  assert.equal(t.match, true); assert.equal(t.clean_start, true); assert.ok(t.watch.includes('state'));
  const p = JSON.parse(vly(['port', 'perf', '--frames', '400', '--json'], cwd).stdout);
  assert.ok(p.fps > 10 && p.mean_lines > 0 && p.worst_frames.length > 0 && p.note);
  const d = JSON.parse(vly(['port', 'diff', '--at', '199', '--input', 'A@9000', '--json'], cwd).stdout);
  assert.equal(d.states[0].differing_pixels, 0);
});

test('vly build --target gbc without -o writes into <project>/build/gbc (where vly port looks), not next to the project', { skip: chain ? false : 'needs SDCC 4.2 and PyBoy', timeout: 600000 }, () => {
  const parent = tmp();
  try {
    const dir = path.join(parent, 'proj');
    project(dir, {});
    const r = vly(['build', 'src/main.vly', '--target', 'gbc'], dir);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(fs.existsSync(path.join(dir, 'build', 'gbc', 'small.gbc')), r.stdout);
    assert.ok(!fs.existsSync(path.join(parent, 'build')), 'nothing is written outside the project');
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
});

test('vly port init makes a hand-port skeleton that builds and boots; its build step passes `vly port status --hand` (the game is still to port)', { skip: chain ? false : 'needs SDCC 4.2 and PyBoy', timeout: 1500000 }, () => {
  const dir = tmp();
  try {
    for (const d of ['src', 'assets', 'tests']) fs.cpSync(path.join(ROOT, 'games', 'nova-sweep', d), path.join(dir, d), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'games', 'nova-sweep', 'vly.json'), path.join(dir, 'vly.json'));
    const i = JSON.parse(vly(['port', 'init', '--json'], dir).stdout);
    assert.ok(i.created.includes('gbc/build.sh') && i.created.some((f) => /\.c$/.test(f)) && i.created.some((f) => /_a\.s$/.test(f)));
    assert.ok(i.words.includes('state') && i.words.includes('score') && !i.words.includes('font_base'));
    assert.match(vly(['port', 'init'], dir).stderr + vly(['port', 'init'], dir).stdout, /already has a build.sh/);
    const st = JSON.parse(vly(['port', 'status', '--hand', '--json'], dir, 1500000).stdout);
    const by = Object.fromEntries(st.checks.map((c) => [c.id, c]));
    assert.equal(by.build.status, 'pass'); assert.equal(by.size.status, 'pass');
    assert.equal(by.tests.status, 'fail', 'an empty skeleton cannot pass the game\'s tests');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the shipped hand port of NOVA SWEEP (games/nova-sweep/gbc) passes vly port status --hand: tests, trace, exact pictures, 60 frames a second', { skip: chain ? false : 'needs SDCC 4.2 and PyBoy', timeout: 1500000 }, () => {
  const r = vly(['port', 'status', '--hand', '--json'], path.join(ROOT, 'games', 'nova-sweep'), 1500000);
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, true, r.stdout.slice(0, 900));
  const by = Object.fromEntries(j.checks.map((c) => [c.id, c]));
  assert.ok(by.tests.pass >= 5 && by.trace.status === 'pass');
  assert.ok(by.pictures.states.every((s) => s.differing_pixels === 0));
  assert.ok(by.speed.perf.fps >= 55 && by.speed.perf.mean_lines < 60, JSON.stringify(by.speed.perf));
});

test('vly port perf --rom --map --profile on a hand ROM reports lines between marks (GAME_PROF build of the NOVA SWEEP hand port)', { skip: chain ? false : 'needs SDCC 4.2 and PyBoy', timeout: 1500000 }, () => {
  const out = tmp();
  try {
    const cwd = path.join(ROOT, 'games', 'nova-sweep');
    const b = spawnSync('bash', [path.join(cwd, 'gbc', 'build.sh'), out], { encoding: 'utf8', env: { ...process.env, GAME_PROF: '1' } });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    const r = vly(['port', 'perf', '--rom', path.join(out, 'nova-sweep.gbc'), '--map', path.join(out, 'nova-sweep.map'), '--profile', '--frames', '300', '--json'], cwd, 900000);
    const j = JSON.parse(r.stdout);
    assert.ok(j.fps >= 55, String(j.fps));
    assert.ok(j.marks && j.marks.segments.length >= 6 && j.marks.segments[0].from === 'VBlank', JSON.stringify(j.marks));
    assert.ok(j.marks.segments.every((s) => s.mean_lines >= 0 && s.mean_lines < 154));
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});
