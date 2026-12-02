// `vly port`: the tools for moving a finished VLY-1 game to a Game Boy Color ROM (docs porting-gbc).
//   trace   run the VLY-1 game and the ROM on the same recorded input and compare named state words every game frame; the first divergence, with a picture of both
//   diff    side-by-side pictures at chosen frames or at the states the game's tests end in, with the pixel difference and a diff image
//   perf    frame cost on the ROM over a recorded input: frames a second, lines of work, late frames, the worst frames with their game state (per function with --profile)
//   status  everything a port must satisfy in one run: the game's own tests on the ROM, the trace, the pictures, the sizes, and the speed (a recommendation, never a failure)
// The emulator half is tools/gbc/vlyport.py (PyBoy). The ROM is started from a CLEAN START (the runtime's vgb_hold hook), so frame 0 of the ROM is frame 0 of VLY-1: counters,
// the random generator and the game state match, which `vly test --target gbc` (about 80 game frames after power-on) cannot give.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildFile } from './build.js';
import { runCartridge } from './run.js';
import { parseInputSpec } from './input.js';
import { encodePNG } from './png.js';
import { buildGbc, toolchainAvailable } from '../gbc/index.js';
import { specFromProject } from '../gbc/spec.js';
import { runGbcSpecFile, pythonCommand, gbcUnavailable } from './gbctest.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HELPER = path.resolve(HERE, '../../tools/gbc/vlyport.py');
export const PERF_NOTE = 'RECOMMENDED, not enforced: 30 frames a second or more is a good port, 45 or more a very good one; a slower ROM is still a valid port (say so in the store listing). A hand port (docs porting-gbc) is optional.';
export class PortError extends Error { constructor(m, extra) { super(m); this.extra = extra; } }

// ------------------------------------------------------------------ project
function findConfig(from) {
  let dir = path.resolve(from || '.');
  if (fs.existsSync(dir) && !fs.statSync(dir).isDirectory()) dir = path.dirname(dir);
  while (!fs.existsSync(path.join(dir, 'vly.json')) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  return fs.existsSync(path.join(dir, 'vly.json')) ? dir : null;
}

/** The project around `arg` (a folder, an entry file, or nothing: the current folder). */
export function loadProject(arg) {
  const dir = findConfig(arg || '.');
  if (!dir) throw new PortError('no vly.json found: run vly port from the game\'s project folder (or give its entry file)');
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'vly.json'), 'utf8'));
  const entry = path.resolve(dir, cfg.entry || 'src/main.vly');
  if (!fs.existsSync(entry) || !/\.vly$/.test(entry)) throw new PortError(`the entry ${entry} is not a .vly file: only VLY source can be built for the Game Boy`);
  return { dir, cfg, entry, name: String(cfg.name || 'game').replace(/[^A-Za-z0-9_-]/g, '-'), out: path.join(dir, 'build', 'gbc'), work: path.join(dir, 'build', 'port') };
}

function newestSource(dir) {
  let t = 0;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === 'build' || e.name === 'node_modules' || e.name.startsWith('.')) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(vly|tiles|map|txt|json|bin|asm)$/.test(e.name)) t = Math.max(t, fs.statSync(p).mtimeMs); } };
  walk(dir);
  for (const sub of ['../gbc', '../../runtime/gbc']) {                      // a newer compiler or runtime means a new ROM too
    const d = path.resolve(HERE, sub);
    const stack = [d];
    while (stack.length) { const x = stack.pop(); for (const e of fs.readdirSync(x, { withFileTypes: true })) { if (e.name === 'build' || e.name === 'test') continue; const p = path.join(x, e.name); if (e.isDirectory()) stack.push(p); else if (/\.(js|c|h|s|sh)$/.test(e.name)) t = Math.max(t, fs.statSync(p).mtimeMs); } }
  }
  return t;
}

/** The ROM and its symbol map: reused when newer than every source file, else (re)built. */
export function ensureRom(prj, { rebuild = false, profile = false, say = () => {} } = {}) {
  const out = profile ? path.join(prj.dir, 'build', 'gbc-profile') : prj.out;
  const rom = path.join(out, `${prj.name}.gbc`), map = path.join(out, `${prj.name}.map`);
  const fresh = fs.existsSync(rom) && fs.existsSync(map) && fs.statSync(rom).mtimeMs >= newestSource(prj.dir) && (!profile || fs.existsSync(path.join(out, 'profnames.json')));
  if (fresh && !rebuild) return { rom, map, built: false, out };
  if (!toolchainAvailable()) throw new PortError('building the ROM needs SDCC 4.2 and Python 3 (apt-get install sdcc); or pass --rom and --map of a ROM you built');
  say(`building the ROM${profile ? ' (profile build)' : ''}... (a big game takes a few minutes)`);
  fs.mkdirSync(out, { recursive: true });
  try { buildGbc({ entry: prj.entry, outDir: out, name: prj.name, config: { title: prj.cfg.name, ...(prj.cfg.gbc || {}), ...(profile ? { prof: true, profMin: 400, allowTightRam: true } : {}) } }); }
  catch (e) { throw new PortError(`the Game Boy build failed: ${e.message.split('\n').slice(0, 6).join(' | ')}`); }
  return { rom, map, built: true, out };
}

export function romSizes(rom, map) {
  const t = fs.readFileSync(map, 'utf8');
  const area = (n) => { const m = new RegExp(`^${n}\\s+[0-9A-F]+\\s+([0-9A-F]+) =`, 'm').exec(t); return m ? parseInt(m[1], 16) : 0; };
  return { rom_bytes: fs.statSync(rom).size, code_bytes: area('_CODE') + area('_HOME'), ram_bytes: area('_DATA'), ram_limit: 8160 };
}

// ------------------------------------------------------------------ the two runs
async function vlyBuild(prj) { const b = await buildFile(prj.entry); if (!b.stats || !b.stats.ram) throw new PortError('could not read the variable addresses of the VLY-1 build'); return b; }

const inputFn = (text) => parseInputSpec(text || '');
const buttonsOf = (text, n) => { const f = inputFn(text); return Array.from({ length: n }, (_, i) => f(i)); };

/** Names of the scalar (word or byte) globals of the game, `state` first, then the project's "watch" list, then the rest. */
export function defaultWatch(prj, built, limit = 8) {
  const ram = built.stats.ram;
  const scalar = (n) => ram[n] && (ram[n].type === 'word' || ram[n].type === 'byte');
  const names = [];
  const add = (n) => { if (scalar(n) && !names.includes(n)) names.push(n); };
  add('state');
  for (const n of Array.isArray(prj.cfg.watch) ? prj.cfg.watch : []) add(n);
  for (const n of Object.keys(ram)) { if (names.length >= limit) break; if (!/^(spr_|hud_|dc_|audio_|mus_|sfx_|fade_|numbuf|font_base|text_pal)/.test(n)) add(n); }
  return names.slice(0, Math.max(limit, 1));
}

function vlyValues(built, input, frames, watch, sets) {
  const ram = built.stats.ram;
  const w = watch.map((n) => ({ name: n, addr: ram[n].addr, bytes: ram[n].bytes === 1 ? 1 : 2 }));
  const pokes = Object.entries(sets).map(([n, v]) => ({ addr: ram[n].addr, value: v, bytes: ram[n].bytes === 1 ? 1 : 2 }));
  const r = runCartridge(built.bytes, { frames, input, watch: w, watchLimit: 5_000_000, pokes });
  const out = Object.fromEntries(watch.map((n) => [n, new Array(frames).fill(0)]));
  for (const n of watch) {
    const ch = r.changes.filter((c) => c.name === n);
    let cur = (ch.find((c) => c.frame === -1) || { to: 0 }).to, k = 0;
    const later = ch.filter((c) => c.frame >= 0).sort((a, b) => a.frame - b.frame);
    for (let f = 0; f < frames; f++) { while (k < later.length && later[k].frame <= f) { cur = later[k].to; k++; } out[n][f] = cur; }
  }
  return { values: out, result: r };
}

function pngOf(rgba) { return Buffer.from(encodePNG(160, 144, rgba, 4)); }

function romJob(prj, files, job, flags = {}) {
  const jobFile = path.join(os.tmpdir(), `vlyport-${process.pid}-${Math.random().toString(36).slice(2, 8)}.json`);
  fs.writeFileSync(jobFile, JSON.stringify({ rom: files.rom, map: files.map, ...job }));
  try {
    const r = spawnSync(pythonCommand(flags), [HELPER, jobFile], { encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }, timeout: 3600 * 1000 });
    if (r.error) throw new PortError(`could not run python: ${r.error.message}`);
    if (r.status !== 0) throw new PortError(`the emulator helper failed: ${(r.stderr || r.stdout || '').split('\n').filter(Boolean).slice(-3).join(' | ')}`);
    return JSON.parse(r.stdout);
  } finally { fs.rmSync(jobFile, { force: true }); }
}

/** Is the emulator there? Throws PortError with the install help when not. */
export function needEmulator(flags = {}) {
  const why = gbcUnavailable(flags);
  if (why) throw new PortError(`the ROM runs in the PyBoy emulator, which is not available.\n${why}`);
}

// ------------------------------------------------------------------ inputs
/** The input to run: --input / --input-file, else the project's standard run (the longest recorded input among its tests, with that test's `set`), else START at 30. */
export function standardInput(prj, o = {}) {
  if (o.input) return { text: o.input, frames: o.frames || 600, sets: o.sets || {}, from: '--input' };
  if (o.inputFile) { const t = fs.readFileSync(o.inputFile, 'utf8'); return { text: t, frames: o.frames || inputLength(t), sets: o.sets || {}, from: o.inputFile }; }
  let best = null;
  for (const t of prj.cfg.tests || []) {
    let text = t.input || '';
    if (t.inputFile) { const f = path.resolve(prj.dir, t.inputFile); if (fs.existsSync(f)) text = `${fs.readFileSync(f, 'utf8')}\n${text}`; }
    if (!text.trim()) continue;
    const len = Math.min(t.frames ?? inputLength(text), 3000);
    const score = (t.inputFile ? 100000 : 0) + len;                     // a recorded play (inputFile) beats a short scripted press
    if (!best || score > best.score) best = { text, frames: len, score, sets: t.set || {}, from: `test "${t.name}"` };
  }
  if (best) { delete best.score; return { ...best, frames: o.frames || best.frames, sets: { ...best.sets, ...(o.sets || {}) } }; }
  return { text: 'START@30', frames: o.frames || 600, sets: o.sets || {}, from: 'default (START at frame 30)' };
}
export function inputLength(text) { let end = 0; for (const m of String(text).matchAll(/@\s*(\d+)(?:\s*-\s*(\d+))?/g)) end = Math.max(end, Number(m[2] ?? m[1])); return Math.min(6000, end + 60); }

function writers(prj, name) {
  const out = [];
  const srcDir = path.dirname(prj.entry);
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.vly$/.test(e.name)) files.push(p); } };
  walk(srcDir);
  const re = new RegExp(`(^|[^\\w.])${name}(\\s*\\[[^\\]]*\\])?\\s*(\\+\\+|--|=[^=]|[-+*/&|^%]=|<<=|>>=)|(\\+\\+|--)\\s*${name}\\b`);
  for (const f of files) {
    let fn = '(top level)';
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      const m = /^\s*func\s+(\w+)/.exec(line); if (m) fn = m[1];
      if (!/^\s*\/\//.test(line) && re.test(line) && !/^\s*(var|byte)\s/.test(line)) out.push({ file: path.relative(prj.dir, f), line: i + 1, func: fn });
    });
  }
  return out.slice(0, 8);
}

// ------------------------------------------------------------------ trace
export async function portTrace(prj, files, o = {}) {
  needEmulator(o.flags);
  const built = await vlyBuild(prj);
  const std = standardInput(prj, o);
  const watch = (o.watch && o.watch.length ? o.watch : defaultWatch(prj, built)).filter((n) => built.stats.ram[n]);
  if (!watch.length) throw new PortError('nothing to compare: the game has no scalar variables to watch (use --watch name,name)');
  const frames = std.frames;
  const v = vlyValues(built, std.text, frames, watch, std.sets);
  const rom = romJob(prj, files, { frames, buttons: buttonsOf(std.text, frames), reads: watch.map((n) => ({ name: n, width: built.stats.ram[n].bytes === 1 ? 1 : 2 })), pokes: Object.entries(std.sets).map(([n, val]) => ({ name: n, value: val, width: built.stats.ram[n].bytes === 1 ? 1 : 2 })) }, o.flags);
  return traceResult(prj, files, built, std, watch, v, rom, o);
}

export function traceResult(prj, files, built, std, watch, v, rom, o = {}) {
  const frames = std.frames;
  let div = null;
  for (let f = 0; f < frames && !div; f++) {
    const diffs = watch.filter((n) => (v.values[n][f] & (built.stats.ram[n].bytes === 1 ? 0xff : 0xffff)) !== (rom.values[n][f] & (built.stats.ram[n].bytes === 1 ? 0xff : 0xffff)));
    if (diffs.length) div = { frame: f, differing: diffs.map((n) => ({ name: n, vly1: v.values[n][f], rom: rom.values[n][f] })), all: watch.map((n) => ({ name: n, vly1: v.values[n][f], rom: rom.values[n][f] })) };
  }
  const res = { ok: !div, frames, input: std.from, watch, clean_start: rom.hold, match: !div, divergence: div, note: rom.hold ? undefined : 'this ROM was built on an older runtime without the clean-start hook: counters differ from frame 0; rebuild the ROM' };
  if (div) {
    res.candidate_writers = writers(prj, div.differing[0].name);
    try { res.picture = divergencePicture(prj, files, built, std, div.frame, o); } catch (e) { res.picture_error = e.message; }
  }
  return res;
}

function divergencePicture(prj, files, built, std, frame, o = {}) {
  fs.mkdirSync(prj.work, { recursive: true });
  const vlyShot = runCartridge(built.bytes, { frames: frame + 1, input: std.text, screenshotFrames: [frame + 1], pokes: Object.entries(std.sets).map(([n, val]) => ({ addr: built.stats.ram[n].addr, value: val, bytes: built.stats.ram[n].bytes === 1 ? 1 : 2 })) }).screenshots;
  const shot = vlyShot.get(frame + 1) || [...vlyShot.values()][0];
  const vlyPng = path.join(prj.work, `vly1-frame${frame}.png`);
  fs.writeFileSync(vlyPng, pngOf(shot.rgba || shot));
  const side = path.join(prj.work, `trace-frame${frame}.png`), diff = path.join(prj.work, `trace-frame${frame}-diff.png`);
  const r = romJob(prj, files, { frames: frame + 1, buttons: buttonsOf(std.text, frame + 1), pokes: Object.entries(std.sets).map(([n, val]) => ({ name: n, value: val, width: built.stats.ram[n].bytes === 1 ? 1 : 2 })), compare: [{ frame, vly: vlyPng, diff, side }] }, o.flags);
  return { side_by_side: side, diff_image: diff, differing_pixels: r.compare[frame] ? r.compare[frame].differ : null, layout: 'left: VLY-1, middle: ROM, right: difference in red' };
}

// ------------------------------------------------------------------ diff
export async function portDiff(prj, files, o = {}) {
  needEmulator(o.flags);
  const built = await vlyBuild(prj);
  fs.mkdirSync(prj.work, { recursive: true });
  const states = [];
  if (o.at && o.at.length) {
    const std = standardInput(prj, { ...o, frames: Math.max(...o.at) + 1 });
    for (const f of o.at) states.push({ name: `frame ${f}`, frames: f + 1, frame: f, input: std.text, sets: std.sets });
  } else {
    for (const t of prj.cfg.tests || []) {
      const ex = t.expect || {};
      if (!Object.keys(ex.words || {}).length && !Object.keys(ex.bytes || {}).length) continue;
      if (t.save || (t.frames ?? 60) > (o.maxFrames ?? 1500)) continue;
      let text = t.input || '';
      if (t.inputFile) { const f = path.resolve(prj.dir, t.inputFile); if (fs.existsSync(f)) text = `${fs.readFileSync(f, 'utf8')}\n${text}`; }
      states.push({ name: t.name, frames: t.frames ?? 60, frame: (t.frames ?? 60) - 1, input: text, sets: t.set || {} });
    }
    if (!states.length) states.push({ name: 'frame 299', frames: 300, frame: 299, input: 'START@30', sets: {} });
  }
  const list = [];
  for (const [i, s] of states.slice(0, o.max ?? 8).entries()) {
    const safe = s.name.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 30);
    const ram = built.stats.ram;
    const pokes = Object.entries(s.sets).filter(([n]) => ram[n]).map(([n, val]) => ({ addr: ram[n].addr, value: val, bytes: ram[n].bytes === 1 ? 1 : 2 }));
    const shots = runCartridge(built.bytes, { frames: s.frames, input: s.input, screenshotFrames: [s.frames], pokes }).screenshots;
    const shot = shots.get(s.frames) || [...shots.values()][0];
    const vlyPng = path.join(prj.work, `diff${i}-${safe}-vly1.png`);
    fs.writeFileSync(vlyPng, pngOf(shot.rgba || shot));
    const side = path.join(prj.work, `diff${i}-${safe}-side.png`), diff = path.join(prj.work, `diff${i}-${safe}-diff.png`);
    const r = romJob(prj, files, { frames: s.frames, buttons: buttonsOf(s.input, s.frames), pokes: Object.entries(s.sets).filter(([n]) => ram[n]).map(([n, val]) => ({ name: n, value: val, width: ram[n].bytes === 1 ? 1 : 2 })), compare: [{ frame: s.frames - 1, vly: vlyPng, diff, side }] }, o.flags);
    const c = r.compare[s.frames - 1];
    list.push({ name: s.name, frame: s.frames - 1, differing_pixels: c.differ, of: c.pixels, percent: Math.round(10000 * c.differ / c.pixels) / 100, box: c.box, side_by_side: side, diff_image: diff, vly1_picture: vlyPng });
  }
  return { ok: true, states: list, explanation: DIFF_EXPLAIN, layout: 'side-by-side images: left VLY-1, middle ROM, right difference in red (grey where equal)' };
}
export const DIFF_EXPLAIN = 'The ROM starts from a clean start (the game\'s frame() is held until the run begins), so frames(), the random generator and the game state match VLY-1 from frame 0; a difference is therefore a real one. Colours are compared as 4-bit values (VLY-1 RGB444 against the Game Boy\'s RGB555). The ROM is held for 24 video frames before the picture is taken, so the queue of map cells (40 a VBlank) has drained: a picture is never half-built. Known causes of a small difference: a game frame that overran shows the previous frame\'s objects (late frames); a screen that takes the game itself several frames to build; 19+ objects on one scanline flicker (10 are drawn); text the ROM writes in a different order. docs porting-gbc, "Gotchas".';

// ------------------------------------------------------------------ perf
export function perfStats(lines) {
  const n = lines.length, s = [...lines].sort((a, b) => a - b);
  const video = lines.reduce((a, x) => a + Math.max(1, Math.ceil(x / 154)), 0);
  const q = (p) => s[Math.min(n - 1, Math.floor(n * p))];
  return { frames: n, fps: Math.round(600 * n / video) / 10, mean_lines: Math.round(lines.reduce((a, x) => a + x, 0) / n), p50_lines: q(0.5), p95_lines: q(0.95), worst_lines: s[n - 1], late_percent: Math.round(1000 * lines.filter((x) => x > 154).length / n) / 10 };
}

export async function portPerf(prj, files, o = {}) {
  needEmulator(o.flags);
  const built = await vlyBuild(prj);
  const std = standardInput(prj, o);
  const ram = built.stats.ram;
  const reads = ram.state ? [{ name: 'state', width: 2 }] : [];
  let prof = null;
  if (o.profile) { try { prof = JSON.parse(fs.readFileSync(path.join(path.dirname(files.rom), 'profnames.json'), 'utf8')); } catch { prof = null; } }
  const r = romJob(prj, files, { frames: std.frames, buttons: buttonsOf(std.text, std.frames), lines: true, reads, pokes: Object.entries(std.sets).filter(([n]) => ram[n]).map(([n, val]) => ({ name: n, value: val, width: ram[n].bytes === 1 ? 1 : 2 })), ...(prof ? { fprof: { names: prof } } : {}) }, o.flags);
  return perfResult(prj, std, r, prof, built);
}

export function perfResult(prj, std, r, prof, built) {
  const st = perfStats(r.lines);
  const buttons = buttonsOf(std.text, std.frames);
  const worst = r.lines.map((l, f) => ({ frame: f, lines: l, state: r.values.state ? r.values.state[f] : null, buttons: buttons[f] })).sort((a, b) => b.lines - a.lines).slice(0, 8);
  const res = { ok: true, input: std.from, ...st, worst_frames: worst, note: PERF_NOTE, counters: r.counters };
  if (r.values.state) {
    const by = {};
    r.lines.forEach((l, f) => { const s = r.values.state[f]; (by[s] ||= []).push(l); });
    res.by_state = Object.entries(by).map(([s, a]) => ({ state: Number(s), ...perfStats(a) })).sort((a, b) => b.frames - a.frames).slice(0, 8);
  }
  if (prof && r.fprof) {
    res.profile = { note: 'self lines per game frame by function, measured with line marks (profile build; the marks cost time themselves, trust the order, not the digits)', functions: prof.map((n, i) => ({ function: n, lines_per_frame: Math.round(10 * r.fprof[i] / st.frames) / 10 })).sort((a, b) => b.lines_per_frame - a.lines_per_frame).slice(0, 12) };
  }
  return res;
}

// ------------------------------------------------------------------ status
export async function portStatus(prj, o = {}) {
  const checks = [];
  const add = (id, ok, message, extra = {}) => checks.push({ id, status: ok === null ? 'info' : ok ? 'pass' : 'fail', message, ...extra });
  const say = o.say || (() => {});
  needEmulator(o.flags);
  let files;
  if (o.rom && o.map) files = { rom: path.resolve(o.rom), map: path.resolve(o.map) };
  else files = ensureRom(prj, { rebuild: o.rebuild, say });
  add('build', true, `ROM ${path.relative(prj.dir, files.rom)}`);
  const sizes = romSizes(files.rom, files.map);
  add('size', sizes.ram_bytes <= 7900, `ROM ${(sizes.rom_bytes / 1024) | 0} KB, code ${(sizes.code_bytes / 1024).toFixed(1)} KB, work RAM ${sizes.ram_bytes} of ${sizes.ram_limit} bytes`, sizes);
  // 1. the game's own tests on the ROM
  let tests = { pass: 0, fail: 0, skipped: 0 };
  try {
    const { spec, skipped } = specFromProject(prj.cfg, prj.dir, files.rom, files.map, {});
    if (spec.tests.length) {
      fs.mkdirSync(prj.work, { recursive: true });
      const sp = path.join(prj.work, 'gbc.test.json');
      fs.writeFileSync(sp, JSON.stringify(spec));
      const r = await runGbcSpecFile(sp, { flags: o.flags || {} });
      const failed = [];
      for (const t of r.results) { if (t.skipped) tests.skipped++; else if (t.ok) tests.pass++; else { tests.fail++; failed.push({ name: t.name, failures: t.failures }); } }
      add('tests', tests.fail === 0, `the game's own tests on the ROM: ${tests.pass} passed, ${tests.fail} failed${skipped ? `, ${skipped} of vly.json left out (picture hash, cycles or saves)` : ''}`, { ...tests, failed });
    } else add('tests', null, 'the game has no tests with expect.words or expect.bytes to run on the ROM (add some: docs porting-gbc, "the tests to write")');
  } catch (e) { add('tests', false, `could not run the tests on the ROM: ${e.message}`); }
  // 2. trace + 3. pictures + 4. speed
  try {
    const built = await vlyBuild(prj);
    const std = standardInput(prj, { frames: o.frames ? o.frames : undefined, inputFile: o.inputFile, input: o.input });
    const watch = defaultWatch(prj, built);
    const v = vlyValues(built, std.text, std.frames, watch, std.sets);
    const ram = built.stats.ram;
    const rom = romJob(prj, files, { frames: std.frames, buttons: buttonsOf(std.text, std.frames), lines: true, reads: watch.map((n) => ({ name: n, width: ram[n].bytes === 1 ? 1 : 2 })), pokes: Object.entries(std.sets).filter(([n]) => ram[n]).map(([n, val]) => ({ name: n, value: val, width: ram[n].bytes === 1 ? 1 : 2 })) }, o.flags);
    const tr = traceResult(prj, files, built, std, watch, v, rom, { flags: o.flags });
    add('trace', tr.match, tr.match ? `${std.frames} frames of ${std.from}: ${watch.length} state words (${watch.join(', ')}) equal on VLY-1 and the ROM every frame` : `first divergence at frame ${tr.divergence.frame}: ${tr.divergence.differing.map((d) => `${d.name} VLY-1 ${d.vly1} / ROM ${d.rom}`).join('; ')}`, { trace: tr });
    const pf = perfResult(prj, std, rom, null, built);
    add('speed', null, `${pf.fps} frames a second on ${std.from}: mean ${pf.mean_lines} lines, p95 ${pf.p95_lines}, worst ${pf.worst_lines}, ${pf.late_percent}% of frames late. ${PERF_NOTE}`, { perf: { fps: pf.fps, mean_lines: pf.mean_lines, p50_lines: pf.p50_lines, p95_lines: pf.p95_lines, worst_lines: pf.worst_lines, late_percent: pf.late_percent }, recommended_fps: 30, meets_recommended: pf.fps >= 30 });
    const df = await portDiff(prj, files, { flags: o.flags, max: 5 });
    const bad = df.states.filter((s) => s.percent > 2);
    add('pictures', bad.length === 0, `${df.states.length} stored states compared: ${df.states.map((s) => `${s.name.slice(0, 28)} ${s.differing_pixels} px`).join('; ')}${bad.length ? `; over 2% (${bad.map((s) => s.name).join(', ')})` : ''}`, { states: df.states });
  } catch (e) { if (e instanceof PortError) add('trace', false, e.message); else throw e; }
  const failed = checks.filter((c) => c.status === 'fail').length;
  return { ok: failed === 0, verdict: failed ? 'FAIL' : 'PASS', failed, checks, note: PERF_NOTE };
}
