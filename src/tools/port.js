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

/** The hand port of the project (`vly port init` makes the folder): gbc/build.sh builds gbc/build/<name>.gbc and its map; reused when newer than its sources, the runtime and the tools. */
export function ensureHandRom(prj, { rebuild = false, say = () => {} } = {}) {
  const gdir = path.join(prj.dir, 'gbc'), sh = path.join(gdir, 'build.sh');
  if (!fs.existsSync(sh)) throw new PortError(`no hand port here: ${path.relative(process.cwd(), sh) || 'gbc/build.sh'} does not exist (vly port init makes the skeleton)`);
  const out = path.join(gdir, 'build'), rom = path.join(out, `${prj.name}.gbc`), map = path.join(out, `${prj.name}.map`);
  let newest = newestSource(prj.dir);                                                          // the game, its art, the compiler and the runtime
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === 'build') continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else newest = Math.max(newest, fs.statSync(p).mtimeMs); } };
  walk(gdir);
  for (const sub of ['../../tools/gbc']) { const d = path.resolve(HERE, sub); for (const e of fs.readdirSync(d)) { if (/\.(py|sh)$/.test(e)) newest = Math.max(newest, fs.statSync(path.join(d, e)).mtimeMs); } }
  if (fs.existsSync(rom) && fs.existsSync(map) && fs.statSync(rom).mtimeMs >= newest && !rebuild) return { rom, map, built: false, out, hand: true };
  if (!toolchainAvailable()) throw new PortError('building the hand port needs SDCC 4.2 and Python 3 (apt-get install sdcc); or pass --rom and --map of a ROM you built');
  say('building the hand port (gbc/build.sh)...');
  const r = spawnSync('bash', [sh], { cwd: gdir, encoding: 'utf8', env: { ...process.env, VLY: process.env.VLY || path.resolve(HERE, '../..') }, maxBuffer: 1 << 26 });
  if (r.status !== 0 || !fs.existsSync(rom)) throw new PortError(`the hand port did not build (gbc/build.sh exit ${r.status}):\n${((r.stderr || '') + (r.stdout || '')).split('\n').filter((l) => /error|Error|undefined|overflow|No such/i.test(l)).slice(0, 12).join('\n') || (r.stderr || '').slice(-600)}`);
  return { rom, map, built: true, out, hand: true };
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
  return { side_by_side: side, diff_image: diff, differing_pixels: r.compare[frame] ? r.compare[frame].differ : null, ...(r.compare[frame] && r.compare[frame].suspects && r.compare[frame].suspects.length ? { suspects: r.compare[frame].suspects } : {}), layout: 'left: VLY-1, middle: ROM, right: difference in red' };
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
    list.push({ name: s.name, frame: s.frames - 1, ...(c.suspects && c.suspects.length ? { suspects: c.suspects } : {}), differing_pixels: c.differ, of: c.pixels, percent: Math.round(10000 * c.differ / c.pixels) / 100, box: c.box, side_by_side: side, diff_image: diff, vly1_picture: vlyPng });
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

/** The marks a hand port writes (docs porting-gbc, "Profiling a hand ROM"): u8 globals mk0, mk1, ... each holding the lines since VBlank at one point of the frame, or the names in --marks. */
export function markNames(mapFile, wanted) {
  if (wanted && wanted.length) return wanted;
  const names = [];
  for (const l of fs.readFileSync(mapFile, 'utf8').split('\n')) { const m = /^\s+[0-9A-Fa-f]{8}\s+_?(mk\d+)\b/.exec(l); if (m && !names.includes(m[1])) names.push(m[1]); }
  return names.sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
}

export async function portPerf(prj, files, o = {}) {
  needEmulator(o.flags);
  const built = await vlyBuild(prj);
  const std = standardInput(prj, o);
  const ram = built.stats.ram;
  const own = !!(o.rom || o.hand);                                           // a ROM that was not built from the compiler: marks, not function wrappers
  const marks = (own || (o.marks && o.marks.length)) ? markNames(files.map, o.marks) : [];
  const reads = [...(ram.state ? [{ name: 'state', width: 2 }] : []), ...marks.map((n) => ({ name: n, width: 1 }))];
  let prof = null;
  if (o.profile && !own && !marks.length) { try { prof = JSON.parse(fs.readFileSync(path.join(path.dirname(files.rom), 'profnames.json'), 'utf8')); } catch { prof = null; } }
  const r = romJob(prj, files, { frames: std.frames, buttons: buttonsOf(std.text, std.frames), lines: true, reads, pokes: Object.entries(std.sets).filter(([n]) => ram[n]).map(([n, val]) => ({ name: n, value: val, width: ram[n].bytes === 1 ? 1 : 2 })), ...(prof ? { fprof: { names: prof } } : {}) }, o.flags);
  const res = perfResult(prj, std, r, prof, built);
  if (own && o.profile && !marks.length) res.profile_note = 'no marks found: build the hand port with marks (u8 mk0, mk1, ... written with the lines since VBlank at points of game_frame; docs porting-gbc, "Profiling a hand ROM") or pass --marks a,b,c';
  if (marks.length) res.marks = markReport(marks, r);
  return res;
}

/** Lines between consecutive marks, averaged over the frames (a negative step means the frame wrapped past 154: add a video frame). */
export function markReport(all, r) {
  const marks = all.filter((m) => r.values[m].some((v) => v !== 0));                  // a declared mark the code never writes stays 0: left out
  const n = r.lines.length, tot = new Array(marks.length).fill(0), worst = new Array(marks.length).fill(0);
  for (let f = 0; f < n; f++) {
    let prev = 0;
    marks.forEach((m, i) => { const v = r.values[m][f]; let d = v - prev; if (d < 0) d += 154; tot[i] += d; worst[i] = Math.max(worst[i], d); prev = v; });
  }
  return { note: 'lines of work between consecutive marks (mark 0 counts from the VBlank: the runtime before game_frame is in it), mean and worst per game frame', segments: marks.map((m, i) => ({ mark: m, from: i ? marks[i - 1] : 'VBlank', mean_lines: Math.round(10 * tot[i] / n) / 10, worst_lines: worst[i] })) };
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
  else if (o.hand) files = ensureHandRom(prj, { rebuild: o.rebuild, say });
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

// ------------------------------------------------------------------ init: the skeleton of a hand port
/** `vly port init`: <project>/gbc with build.sh, src/<name>.c and src/<name>_a.s, so that the empty skeleton builds and boots; the game is yours to write (docs porting-gbc). */
export async function portInit(prj, { force = false } = {}) {
  const gdir = path.join(prj.dir, 'gbc');
  if (fs.existsSync(path.join(gdir, 'build.sh')) && !force) throw new PortError(`${path.relative(process.cwd(), gdir) || 'gbc'} already has a build.sh: --force replaces the skeleton files (your code in src/ is overwritten too)`);
  const text = fs.readFileSync(prj.entry, 'utf8');
  const sets = [...text.matchAll(/\btileset\s+(\w+)(?:\s+bank\s+\w+)?\s*=\s*"([^"]+)"/g)];
  if (!sets.length) throw new PortError('the entry declares no tileset ("tileset art = \\"../assets/art.tiles\\";"): the art converter needs one');
  const tilesRel = path.relative(gdir, path.resolve(path.dirname(prj.entry), sets[0][2]));
  const tilesAbs = path.resolve(gdir, tilesRel);
  if (!fs.existsSync(tilesAbs)) throw new PortError(`${tilesAbs} does not exist`);
  const tileNames = [...fs.readFileSync(tilesAbs, 'utf8').matchAll(/^tile\s+(\w+)\s*:/gm)].map((m) => m[1]);
  const built = await vlyBuild(prj);
  const ram = built.stats.ram;
  const std = /^(spr_|hud_|dc_|audio_|mus_|music_|sfx_|fade_|tune_|stream_|anim_|ui_|menu_|dlg_|pool_|font_base$|text_pal$|numbuf$)/;           // the standard library's own state: the runtime has its own (font_base, text_pal)
  const mine = Object.keys(ram).filter((n) => !std.test(n));
  const words = mine.filter((n) => ram[n].type === 'word'), bytes = mine.filter((n) => ram[n].type === 'byte'), arrays = mine.filter((n) => /\[\]$/.test(ram[n].type || ''));
  const winRows = /LCD_WIN|window_pos|wtext|set_wcell|WIN_MAP|wprint/.test(text) ? 18 : 4;
  const title = prj.name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15) || 'GAME';
  const vlyRoot = path.resolve(HERE, '../..');
  const base = prj.name.replace(/[^A-Za-z0-9]/g, '_').toLowerCase();
  fs.mkdirSync(path.join(gdir, 'src'), { recursive: true });
  const written = [];
  const put = (rel, body) => { fs.writeFileSync(path.join(gdir, rel), body); written.push(path.join('gbc', rel)); };
  put('build.sh', `#!/bin/bash
# usage: build.sh [out dir]   Hand port of ${prj.name}: art -> Game Boy tiles (tools/gbc/art2gb.py), the data layout (mkrom.py), the shared runtime (runtime/gbc) with src/${base}.c and src/${base}_a.s, then the ROM
#   <out dir>/${prj.name}.gbc and the linker map <out dir>/${prj.name}.map (what \`vly port\` and \`vly test --target gbc\` read variable addresses from; default out dir: gbc/build).
# Needs SDCC 4.2, Python 3. \`vly port status --hand\` runs this and checks the result. Generated by \`vly port init\`: edit freely.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"; VLY="\${VLY:-${vlyRoot}}"        # the folder of the vly install (repo checkout)
OUT="\${1:-$HERE/build}"; GEN="$OUT/gen"; mkdir -p "$GEN"
T="$VLY/tools/gbc"
# SINGLES: tiles drawn as 8x8 sprites. The runtime draws every object as 8x16 (needed for 16x16 sprites), so an 8x8 sprite tile needs a BLANK PARTNER tile after it; art2gb.py --sprite-singles
# adds a copy of each named tile with a blank partner and defines SPR_<name> (use SPR_<name>, not ART_<name>, as the object's tile). Name every 1x1 tile you draw as a sprite; the tiles you only
# use in the background maps stay out of the list. (All 1x1 tiles are listed here to start with: trim it.)
SINGLES="${tileNames.join(',')}"
python3 "$T/art2gb.py" "$HERE/${tilesRel}" --vly "$VLY" --out "$GEN" \${SINGLES:+--sprite-singles "$SINGLES"} > /dev/null
python3 "$T/mkrom.py" layout "$GEN" > /dev/null
echo '#include <stdint.h>' > "$GEN/romdata_inc.h"; cat "$GEN/romdata.h" >> "$GEN/romdata_inc.h"
(cd "$OUT" && cp "$HERE/src/${base}_a.s" . && sdasgb -plosgff ${base}_a.rel ${base}_a.s)          # the assembly hot loops
# VGB_WIN_ROWS: rows of the window layer the runtime keeps a shadow for (4 by default; 18 when the window covers the screen: 900 bytes more RAM). GAME_PROF=1 ./build.sh compiles the marks (-DPROF).
VGB_CFLAGS="-DVGB_WIN_ROWS=${winRows}" GAME_CFLAGS="-DVGB_WIN_ROWS=${winRows} \${GAME_PROF:+-DPROF}" VGB_INC="$GEN" VGB_TITLE=${title} \\
    EXTRA_OBJS="$OUT/${base}_a.rel" bash "$VLY/runtime/gbc/build.sh" "$OUT" ${prj.name} "$HERE/src/${base}.c" > /dev/null
cp "$OUT/${prj.name}.gb" "$OUT/code.gb"
VGB_TITLE=${title} python3 "$T/mkrom.py" stitch "$OUT/code.gb" "$GEN" "$OUT/${prj.name}.gbc"
`);
  fs.chmodSync(path.join(gdir, 'build.sh'), 0o755);
  put(`src/${base}.c`, `// ${base}.c: the Game Boy Color port of ${prj.name}, by hand, on the VLY-1 runtime (runtime/gbc/vgb.h). Generated by \`vly port init\`: an empty skeleton that builds and boots.
// The rules of a port: same integers, same random numbers (vgb_rnd / vgb_rand: VLY-1's xorshift32), same pictures, same variables by the same names. See \`vly docs porting-gbc\`;
// the examples to read are games/nova-sweep/gbc (small: 220 lines of C and 675 of assembly) and games/star-raptor/gbc.
#include "vgb.h"
#include "art.h"            // ART_<tile> / SPR_<tile> (an 8x8 sprite with its blank partner) / FONT_BASE: the tile numbers art2gb.py made
#include "romdata_inc.h"    // BLOB_tiles_BANK / BLOB_tiles_OFF, TILE_COUNT: where the tile data sits in the ROM

// ---- the VLY variables, by their VLY names, as 16-bit words (the tests and \`vly port trace\` read them by name through the linker map; a word is 2 bytes, signed like VLY's)
${words.length ? `i16 ${words.join(', ')};` : '// (the game has no scalar variable)'}
${bytes.length ? `u8 ${bytes.join(', ')};                // byte variables\n` : ''}${arrays.length ? `// arrays of the game, declare them with the VLY names and element sizes (byte -> u8, var -> i16):  ${arrays.join(', ')}\n` : ''}u16 vm_oam_drop;                       // the generated tests expect this to be 0 (a sprite fell off a sprite table); a hand port has no table: it stays 0 (the tools skip it if you leave it out)

#ifdef PROF
u8 mk0, mk1, mk2, mk3;   // marks: \`MK(n)\` stores the lines since VBlank at that point of the frame; vly port perf --profile reads mk0, mk1, ...
#define MK(n) do { u8 l_ = rLY; mk##n = (l_ >= 144 ? l_ - 144 : l_ + 10); } while (0)
#else
#define MK(n)
#endif

extern void frame_asm(void);   // ${base}_a.s: put the per-frame loops (move, collide, build objects) there when the profile says so

void game_init(void) {
    // the game_init checklist (runtime/gbc/vgb.h): the screen is OFF here and both maps are blank; nothing may be written to VRAM with the screen on
    screen_off();
    clear_maps();
    load_tiles(BLOB_tiles_BANK, BLOB_tiles_OFF, 0, TILE_COUNT);
    font_base = FONT_BASE;
    text_pal = 0;
    // palettes: VLY-1's words are 0xRGB with 4 bits a channel:  bg_pal(0, rgb(15,15,15), rgb(10,10,10), rgb(5,5,5), rgb(0,0,0));  obj_pal(...)
    // the first screen: set_cell / fill_cells / put_text (maps), window_pos + set_wcell (window layer), shadow OAM at 0xC000 (objects)
    lcd(LCD_BG | LCD_OBJ);       // add LCD_WIN if the window layer is shown
    screen_on();                 // last
}

void game_frame(void) {
    u8 held = btn_held, newly = btn_new;     // the pad: VLY-1 bit order (UP 1, DOWN 2, LEFT 4, RIGHT 8, A 16, B 32, START 64, SELECT 128)
    MK(0);
    (void)held; (void)newly;
    frame_asm();
    MK(1);
}
`);
  put(`src/${base}_a.s`, `; ${base}_a.s: assembly for the hot loops of the port (SDCC's sm83 assembler: sdasgb). Generated by \`vly port init\`: an empty function so that the build is wired.
; Write a loop here when \`vly port perf --profile\` points at one; call it from game_frame. Variables of the C file are \`_name\`; export a function with \`.globl\` and \`_name::\`.
        .module ${base}_a
        .globl  _frame_asm
        .area   _CODE
_frame_asm::
        ret
`);
  put('README.md', `# ${prj.name}: hand port (generated by \`vly port init\`)

- \`build.sh\` builds the ROM (\`gbc/build/${prj.name}.gbc\` and its map). \`vly port status --hand\` builds it and checks it against the VLY-1 game: the game's tests on the ROM, a frame-by-frame trace, the pictures, size, speed.
- \`src/${base}.c\` is the control flow, the \`game_init\` checklist and the VLY variables as words; \`src/${base}_a.s\` is where assembly loops go.
- Port one thing at a time and run \`vly port status --hand\` after each: \`vly port trace --hand\` names the first frame where a variable differs, \`vly port diff --hand\` the pictures.
- Read \`vly docs porting-gbc\`. The hand-port examples in the vly repo: \`games/nova-sweep/gbc\` (small) and \`games/star-raptor/gbc\`.
`);
  return { created: written, words, bytes, arrays, window_rows: winRows, tileset: path.relative(prj.dir, tilesAbs), singles: tileNames.length, next: `vly port status --hand   # builds and checks it; the empty skeleton passes the build, the tests fail until you port the game` };
}
