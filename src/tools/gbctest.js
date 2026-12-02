// `vly test --target gbc`: run a game's own tests on a Game Boy Color ROM in an emulator (PyBoy, driven by tools/gbc/vlygb.py).
//
// The tests are the same specs `vly test` reads (vly.json "tests", *.test.json): recorded inputs, variable expectations. What differs:
//   * the machine is a ROM and a symbol map instead of a cartridge: the spec (or the flags) name them,
//       "gbc": { "rom": "gbc/game.gbc", "map": "gbc/build/game.map", "hold": 4, "boot": 260, "widths": { "score": 2 }, "ready": { "state": 5, "trans": 0 } }
//   * a test may carry its own "gbc": { ... } object whose keys replace the test's (set, expect, frames, input, inputFile, ready), or "gbc": false to leave it out;
//   * only variable expectations (expect.words, expect.bytes) can be checked: frameHash, stateHash, maxCycles, saves describe the VLY-1 machine
//     and a test that has nothing else is reported as skipped, not passed;
//   * a spec with "target": "gbc" is only run with --target gbc (so a plain `vly test` does not try to build a cartridge for it).
// Input timing is explicit: see buttonsFor() below and docs cli.md ("Game Boy Color tests").

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseInputSpec } from './input.js';

const HELPER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'tools', 'gbc', 'vlygb.py');
export const GBC_HELPER = HELPER;

export const INSTALL_HELP = [
  '`vly test --target gbc` runs the ROM in the PyBoy emulator and needs Python 3 with PyBoy:',
  '    python3 -m pip install pyboy        (PyBoy 2.x; tested with 2.9.0)',
  'Another interpreter: --python /path/to/python (or the VLY_PYTHON environment variable).',
].join('\n');

const num = (v) => (typeof v === 'number' ? v : parseInt(String(v), v && /^\s*0x/i.test(String(v)) ? 16 : 10));

// ---------------------------------------------------------------- symbol maps
/** Parse a linker map into { name: address }. Understands the SDCC/aslink .map ("   0000C0A0  _name  module"), a .sym file ("00:c0a0 name"), and JSON ({ name: address }). */
export function parseSymbols(text) {
  const syms = {};
  const t = text.trim();
  if (t.startsWith('{')) {
    for (const [k, v] of Object.entries(JSON.parse(t))) syms[k.replace(/^_/, '')] = num(v);
    return syms;
  }
  for (const line of text.split(/\r?\n/)) {
    let m = /^\s+([0-9A-Fa-f]{8})\s+_(\w+)\b/.exec(line);                 // aslink map: address, then _name
    if (m) { const k = m[2]; if (!(k in syms)) syms[k] = parseInt(m[1], 16); continue; }
    m = /^\s*(?:[0-9A-Fa-f]{2}:)?([0-9A-Fa-f]{4})\s+([A-Za-z_][\w.@]*)\s*$/.exec(line);   // rgbds / bgb .sym
    if (m && !(m[2] in syms)) syms[m[2]] = parseInt(m[1], 16);
  }
  return syms;
}

/** Variable width in bytes: from "widths" in the spec, else the distance to the next symbol (1 or 2: a u8 next to another variable reads as 1), else 2. */
function widthTable(syms, widths = {}) {
  const addrs = [...new Set(Object.values(syms))].filter((a) => a >= 0xc000 && a < 0xe000).sort((a, b) => a - b);
  return (name, dflt) => {
    if (widths[name] !== undefined) return widths[name];
    const a = syms[name];
    if (a === undefined) return dflt ?? 2;
    const next = addrs.find((x) => x > a);
    const gap = next === undefined ? 2 : next - a;
    return Math.min(2, gap);
  };
}

/** Resolve "name", "name[3]" or "name:2" (name and width in bytes) or a plain address ("0xC010") to { addr, width, label }. */
function resolver(syms, widths, defaultElem) {
  const width = widthTable(syms, widths);
  return (key) => {
    let m = /^(0x[0-9a-f]+|\d+)(?::(\d))?$/i.exec(key);
    if (m) return { addr: num(m[1]), width: m[2] ? Number(m[2]) : defaultElem, label: key };
    m = /^([A-Za-z_]\w*)(?:\[(\d+)\])?(?::(\d))?$/.exec(key);
    if (!m) throw new Error(`cannot read "${key}" (use a variable name, name[3], name:2 or an address)`);
    const base = syms[m[1]];
    if (base === undefined) throw new Error(`"${m[1]}" is not in the symbol map (the map only lists globals; a "static" variable the compiler removes or inlines has no entry)`);
    const w = m[3] ? Number(m[3]) : width(m[1], defaultElem);
    const elem = widths[m[1]] ?? defaultElem;
    return { addr: base + (m[2] ? Number(m[2]) * elem : 0), width: w, label: key };
  };
}

// ---------------------------------------------------------------- expectations
/** "5" -> equals 5; "<=154", ">=1", "<10", ">0", "!=3" and "==5" compare. Numbers and "0x.." work. */
export function parseWant(want) {
  if (typeof want === 'number') return { op: '==', value: want };
  const m = /^\s*(==|!=|<=|>=|<|>)?\s*(0x[0-9a-f]+|-?\d+)\s*$/i.exec(String(want));
  if (!m) throw new Error(`bad expected value "${want}" (a number, or a comparison like "<=154")`);
  return { op: m[1] || '==', value: num(m[2]) };
}
const holds = (op, a, b) => ({ '==': a === b, '!=': a !== b, '<=': a <= b, '>=': a >= b, '<': a < b, '>': a > b })[op];
const mask = (w) => (w >= 4 ? 0xffffffff : (1 << (8 * w)) - 1);

// ---------------------------------------------------------------- input timing
/**
 * VLY-1 input script -> one button mask per Game Boy frame (VLY-1 bit order).
 *
 * Frame f of the script is frame f after the test's start (after the "ready" condition, if any). VLY-1 reads the pad once per frame and never loses
 * a one-frame tap. A Game Boy port can be late (a frame that runs past VBlank misses a short tap), so every press is HELD for at least `hold` frames:
 * a press that lasts k frames in the script lasts max(k, hold) frames here, except that it is cut short so that there is always at least one released
 * frame before the same button's next press (mashing "A@0-99/3" stays a train of taps). hold = 1 gives the script exactly as written.
 * Default hold is 4: that is what the ECHO port needed with presses 12 frames apart.
 */
export function buttonsFor(inputText, frames, hold = 4) {
  const f = parseInputSpec(inputText || '');
  const raw = new Array(frames);
  for (let i = 0; i < frames; i++) raw[i] = f(i);
  const out = raw.slice();
  for (let bit = 1; bit < 256; bit <<= 1) {
    const runs = [];
    for (let i = 0; i < frames; i++) {
      if (raw[i] & bit) { const s = i; while (i + 1 < frames && (raw[i + 1] & bit)) i++; runs.push([s, i]); }
    }
    runs.forEach(([s, e], k) => {
      const next = k + 1 < runs.length ? runs[k + 1][0] : Infinity;
      const end = Math.max(e, Math.min(s + hold - 1, next - 2, frames - 1));
      for (let i = e + 1; i <= end; i++) out[i] |= bit;
    });
  }
  return out;
}

// ---------------------------------------------------------------- python
export function pythonCommand(flags = {}) { return flags.python || process.env.VLY_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'); }

/** Is Python with PyBoy available? Returns null when yes, else the explanation. */
export function gbcUnavailable(flags = {}) {
  const py = pythonCommand(flags);
  const r = spawnSync(py, [HELPER, '--check'], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  if (r.error) return `could not run "${py}" (${r.error.code || r.error.message}).\n${INSTALL_HELP}`;
  if (r.status !== 0 || !/ok/.test(r.stdout || '')) return `Python is there but PyBoy is not (${(r.stderr || '').split('\n').filter(Boolean).pop() || 'import failed'}).\n${INSTALL_HELP}`;
  return null;
}

// ---------------------------------------------------------------- the spec
/** Counters the compiler's glue keeps (vm_oam_drop: a sprite fell off the sprite table; vm_cache_bad: a wrong annotation): the generated tests expect them to be 0. A hand-made ROM has no such table, so a ROM without the symbol is simply not checked for it (a hand port may define `u16 vm_oam_drop;` to be explicit). */
export const GUARD_WORDS = ['vm_oam_drop', 'vm_cache_bad'];

export function specTarget(specPath) {
  try { return JSON.parse(fs.readFileSync(specPath, 'utf8')).target || null; } catch { return null; }
}

export function hasGbcSection(specPath) {
  try { const s = JSON.parse(fs.readFileSync(specPath, 'utf8')); return !!s.gbc || s.target === 'gbc'; } catch { return false; }
}

function mergedTest(t, spec) {
  const g = t.gbc && typeof t.gbc === 'object' ? t.gbc : {};
  const { gbc, ...base } = t;
  const eff = { ...base, ...g };
  if (eff.ready === undefined) eff.ready = spec.gbc?.ready;
  return eff;
}

/** Run one spec file's tests on the ROM. Same result shape as runSpecFile (plus `skipped` entries). */
export async function runGbcSpecFile(specPath, { flags = {} } = {}) {
  const abs = path.resolve(specPath);
  const dir = path.dirname(abs);
  const spec = JSON.parse(fs.readFileSync(abs, 'utf8'));
  const cfg = { ...(spec.gbc || {}) };
  const romRel = flags.rom || cfg.rom, mapRel = flags.map || cfg.map;
  if (!romRel || !mapRel) {
    throw new Error(`${specPath}: say which ROM and symbol map to test: "gbc": { "rom": "...", "map": "..." } in the spec, or --rom and --map (paths in the spec are relative to the spec file)`);
  }
  const rom = path.resolve(flags.rom ? process.cwd() : dir, romRel), map = path.resolve(flags.map ? process.cwd() : dir, mapRel);
  for (const [what, p] of [['ROM', rom], ['symbol map', map]]) if (!fs.existsSync(p)) throw new Error(`${specPath}: the ${what} ${p} does not exist (build the ROM first)`);
  const syms = parseSymbols(fs.readFileSync(map, 'utf8'));
  if (!Object.keys(syms).length) throw new Error(`${map}: no symbols found (expected an SDCC .map, a .sym file or JSON { name: address })`);
  const boot = cfg.boot ?? 260;
  const widths = cfg.widths || {};
  const wordAt = resolver(syms, widths, 2), byteAt = resolver(syms, widths, 1);

  const results = [], plan = [];
  let guardNoted = false;
  (spec.tests || []).forEach((t, ti) => {
    const name = t.name || '(unnamed)';
    const skip = (note) => results.push({ _i: ti, name, ok: true, skipped: true, failures: [], note });
    const fail = (msg) => results.push({ _i: ti, name, ok: false, failures: [msg] });
    if (t.gbc === false || t.gbc?.skip) return skip('not for the Game Boy ("gbc": false)');
    const eff = mergedTest(t, spec);
    const ex = eff.expect || {};
    if (!Object.keys(ex.words || {}).length && !Object.keys(ex.bytes || {}).length) {
      return skip('skipped: nothing the ROM can be checked on (only frameHash, stateHash, maxCycles or saves, which describe the VLY-1 machine); add expect.words or expect.bytes, or a "gbc" object with them');
    }
    try {
      const frames = (eff.frames ?? 60) + (cfg.extraFrames ?? 0);
      const input = [eff.input || '', eff.inputFile ? fs.readFileSync(path.resolve(dir, eff.inputFile), 'utf8') : ''].filter(Boolean).join('\n');
      const useClock = eff.clock ?? cfg.clock;                        // count frames with the runtime's game frame counters instead of the emulator's (see docs)
      const hold = eff.hold ?? cfg.hold ?? (useClock ? 1 : 4);
      const buttons = buttonsFor(input, frames, hold);
      let clock = null;
      if (useClock) {
        for (const k of ['vgb_frames', 'vgb_started', 'vgb_frame_begin', 'vgb_frame_end', 'vgb_pad_mode', 'vgb_pad_val']) if (syms[k] === undefined) throw new Error(`"clock" needs the VLY-1 Game Boy runtime's ${k} in the symbol map: this ROM was not built on it (or it is not in the map)`);
        clock = { frames: syms.vgb_frames, started: syms.vgb_started, begin: syms.vgb_frame_begin, hook: syms.vgb_frame_end, pad_mode: syms.vgb_pad_mode, pad_val: syms.vgb_pad_val };
      }
      const pokes = Object.entries(eff.set || {}).map(([k, v]) => { const r = wordAt(k); return { addr: r.addr, width: r.width, value: Number(v) | 0 }; });
      let ready = null;
      if (eff.ready && Object.keys(eff.ready).length) {
        const { timeout, ...conds } = eff.ready;
        ready = { timeout: timeout ?? 600, conds: Object.entries(conds).map(([k, v]) => { const r = wordAt(k); const w = parseWant(v); return { addr: r.addr, width: r.width, op: w.op, value: w.value }; }) };
      }
      const reads = [], checks = [];
      const skippedGuards = [];
      for (const [k, want] of Object.entries(ex.words || {})) { if (GUARD_WORDS.includes(k) && syms[k] === undefined) { skippedGuards.push(k); continue; } const r = wordAt(k); reads.push({ key: `w:${k}`, addr: r.addr, width: r.width }); checks.push({ kind: 'word', key: `w:${k}`, label: k, width: r.width, want: parseWant(want) }); }
      for (const [k, want] of Object.entries(ex.bytes || {})) {
        (Array.isArray(want) ? want : [want]).forEach((w, i) => {
          const r = byteAt(k);
          reads.push({ key: `b:${k}+${i}`, addr: r.addr + i, width: 1 });
          checks.push({ kind: 'byte', key: `b:${k}+${i}`, label: `${k}+${i}`, width: 1, want: parseWant(w) });
        });
      }
      const shot = eff.screenshot ? path.resolve(dir, eff.screenshot) : (flags['screenshot-dir'] ? path.resolve(String(flags['screenshot-dir']), `${name.replace(/[^\w.-]+/g, '_').slice(0, 60)}.png`) : null);
      if (shot) fs.mkdirSync(path.dirname(shot), { recursive: true });
      plan.push({ _i: ti, name, job: { name, pokes, ready, buttons, frames, reads, shot, clock }, checks, ready, note: skippedGuards.length && !guardNoted && (guardNoted = true) ? `${skippedGuards.join(', ')} not in this ROM's map: not checked (a hand port has no sprite table; define \`u16 vm_oam_drop;\` to check it)` : undefined });
    } catch (e) {
      fail(`error: ${e.message}`);
    }
  });
  if (plan.length) {
    const why = gbcUnavailable(flags);
    if (why) throw new Error(why);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-gbc-'));
    try {
      const jobFile = path.join(tmp, 'job.json'), outFile = path.join(tmp, 'result.json');
      const clean = cfg.clean && syms.main !== undefined && syms.vgb_hold !== undefined && syms.vgb_held !== undefined ? { main: syms.main, hold: syms.vgb_hold, held: syms.vgb_held } : null;       // "clean": every test starts from the state right after init(), as VLY-1 does (docs porting-gbc)
      fs.writeFileSync(jobFile, JSON.stringify({ rom, boot, clean, out: outFile, tests: plan.map((p) => p.job) }));
      const r = spawnSync(pythonCommand(flags), [HELPER, jobFile], { encoding: 'utf8', maxBuffer: 1 << 26, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }, timeout: (cfg.timeoutSeconds ?? 1800) * 1000 });
      if (r.error || r.status !== 0 || !fs.existsSync(outFile)) throw new Error(`the emulator helper failed (exit ${r.status}${r.error ? `, ${r.error.message}` : ''}):\n${(r.stderr || '').split('\n').filter((l) => l && !/UserWarning|SDL2/.test(l)).slice(-12).join('\n')}`);
      const out = JSON.parse(fs.readFileSync(outFile, 'utf8'));
      out.tests.forEach((res, i) => {
        const p = plan[i], failures = [];
        if (res.readyTimeout) failures.push(`the ROM never reached its ready condition (${p.ready.conds.map((c) => `addr 0x${c.addr.toString(16)} ${c.op} ${c.value}`).join(', ')}) within ${p.ready.timeout} frames: it did not start, or the jump did not take`);
        if (res.clockStuck) failures.push('the game never completed the requested number of frames ("clock"): the ROM hung, or it is not running the runtime\'s frame loop');
        for (const c of p.checks) {
          const got = res.reads[c.key] & mask(c.width);
          const w = c.want, want = w.value & (w.op === '==' || w.op === '!=' ? mask(c.width) : 0xffffffff);
          if (!holds(w.op, got, want)) failures.push(`${c.kind} at ${c.label}: expected ${w.op === '==' ? '' : w.op + ' '}${w.value}, got ${got}`);
        }
        results.push({ _i: p._i, name: p.name, ok: failures.length === 0, failures, readyAfter: res.readyAfter, ...(p.note ? { note: p.note } : {}) });
      });
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  // keep the order of the spec
  results.sort((a, b) => a._i - b._i);
  return { file: specPath, results, updated: false, target: 'gbc' };
}
