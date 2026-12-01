// The whole program: load (VLY front end), lay out banked data, emit C for what is reachable, assemble the C file.
import { Ctx, INTRINSICS } from '../lang/compiler.js';
import { CompileError } from '../lang/lexer.js';
import { parse } from '../lang/parser.js';
import { STDLIB_SOURCE } from '../lang/stdlib.js';
import { Emitter } from './emit.js';

export const V_BASE = 0x8000;        // banked data is read through this window of the VLY address space (the hardware bank window at 0x4000 also holds code and constants, so it cannot be)
export const SAVE_BASE = 0xE000;     // SAVE and FONT move here from 0x6000/0x6400 (which are ROM on the Game Boy)
export const FONT_BASE_ADDR = 0xE400;
const w16 = (x) => (x << 16) >> 16;

export class GbcCtx extends Ctx {
  // asset NAME bank auto records R: the same helpers as VLY-1's, reading through the V window
  declareRecords(it, sym, name, data, std) {
    const R = it.records;
    if (!data.length || data.length % R) { this.err(it, `${it.path} is ${data.length} bytes, which is not a whole number of ${R}-byte records`); return; }
    const per = Math.floor(8192 / R), count = data.length / R, banks = Math.ceil(count / per);
    if (banks > 120) { this.err(it, `${count} records of ${R} bytes need ${banks} banks; the cartridge has 125`); return; }
    sym.records = R; sym.perBank = per; sym.count = count;
    const c = (n, v) => this.syms.set(`${name}_${n}`, { kind: 'constval', name: `${name}_${n}`, value: w16(v), node: it, std });
    c('COUNT', count); c('RECORD', R); c('PER_BANK', per);
    const at = `bankof(${name}) + udiv(i, ${per})`, a = `${V_BASE} + umod(i, ${per}) * ${R}`;
    this.loadSource([
      `func ${name}_peek8(i, j) { return bank_peek8(${at}, ${a} + j); }`,
      `func ${name}_peek(i, j) { return bank_peek(${at}, ${a} + j); }`,
      `func ${name}_load(i, dst) { var prev = peek8(ROMBANK); select_bank(${at}); copy(dst, ${a}, ${R}); select_bank(prev); return ${R}; }`,
    ].join('\n'), `<records ${name}>`, true);
  }
}

export function loadProgram(source, opts) {
  const file = opts.filename || 'main.vly';
  const ctx = new GbcCtx(opts);
  const errors = ctx.errors;
  const protect = (fn) => { try { return fn(); } catch (e) { if (e instanceof CompileError) { errors.push(...e.errors); return undefined; } throw e; } };
  protect(() => ctx.loadSource(STDLIB_SOURCE, '<std>', true));
  // the two regions that were ROM addresses
  for (const [n, v] of [['SAVE', SAVE_BASE], ['FONT', FONT_BASE_ADDR]]) { const s = ctx.syms.get(n); if (s) s.value = w16(v); }
  protect(() => ctx.loadSource(source, file, false));
  if (errors.length) throw new CompileError(errors);
  protect(() => ctx.packAutoBanks());
  if (errors.length) throw new CompileError(errors);
  const frameSym = ctx.syms.get('frame');
  if (!frameSym || frameSym.kind !== 'func') throw new CompileError({ file, line: 1, col: 1, message: 'missing required function: func frame() { ... }' });
  return ctx;
}

// Banked data: every asset/strings in bank b sits in GB bank b (16 KB, at most 8 KB used, as in VLY-1), at the offsets assigned here; its address is V_BASE + offset.
export function layoutBanks(ctx, used) {
  const banks = new Map();     // bank -> { used, chunks: [{off, data}] }
  const slot = (b) => { let x = banks.get(b); if (!x) banks.set(b, x = { used: 0, chunks: [] }); return x; };
  for (const s of ctx.syms.values()) {
    if (!used.has(s.name) || !(s.kind === 'asset' || s.kind === 'tilemap') || s.bank == null) continue;
    const data = s.kind === 'tilemap' ? ctx.buildTilemap(s) : s.data;
    if (s.records) {
      const step = s.perBank * s.records;
      for (let i = 0; i < s.banks; i++) { const x = slot(s.bank + i); const part = data.subarray(i * step, Math.min((i + 1) * step, data.length)); if (i === 0) { s.vaddr = V_BASE + x.used; } x.chunks.push({ off: x.used, data: part, name: s.name }); x.used += part.length; }
    } else {
      const x = slot(s.bank); s.vaddr = V_BASE + x.used; x.chunks.push({ off: x.used, data, name: s.name }); x.used += data.length;
    }
  }
  return banks;
}

function cstr(text) {
  const bytes = Buffer.from(String(text), 'utf8');
  let out = '';
  for (const b of bytes) {
    if (b === 0x22) out += '\\"'; else if (b === 0x5c) out += '\\\\'; else if (b >= 32 && b < 127 && b !== 0x3f) out += String.fromCharCode(b);
    else out += '\\' + b.toString(8).padStart(3, '0');
  }
  return out;
}

export function emitProgram(ctx, o = {}) {
  const em = new Emitter(ctx, { intrinsics: INTRINSICS, assetAddr: (s) => s.vaddr, lower: o.lower, ann: o.ann, checkCache: o.checkCache });
  em.initRegions();
  const entry = ['frame'];
  if (ctx.syms.get('init')) entry.unshift('init');
  for (const n of entry) em.useFunc(n);
  // functions reachable from the entry points, emitted in discovery order
  const errors = [];
  while (em.queue.length) {
    const n = em.queue.shift();
    if (em.funcs.has(n)) continue;
    try { em.emitFunction(n); } catch (e) { if (e instanceof CompileError) errors.push(...e.errors); else throw e; }
  }
  if (errors.length) throw new CompileError(errors);
  return em;
}

// The C of the program in pieces: `header` (declarations every file needs), `rodata` (strings, tables, flat assets: must be visible from every code bank, so they go in bank 0), `funcs` (name -> text), `entry`.
export function assembleC(ctx, em) {
  const hdr = ['// generated by vly build --target gbc: do not edit', '#include "vgb.h"', '#include "vgbvm.h"', ''];
  const ro = ['#include "gen.h"', ''];
  const tableDefs = [];
  for (const name of em.usedTables) {
    const s = ctx.syms.get(name); const n = s.node;
    const vals = n.values;
    const consts = vals.map((v) => ctx.constEval(v));
    if (vals.some((v) => v.k === 'str')) {
      const items = vals.map((v, i) => (v.k === 'str' ? em.strLabel(v.v) : consts[i] !== null ? `(const char *)${consts[i] & 0xffff}u` : null));
      if (items.some((x) => x === null)) throw new CompileError({ file: n.file, line: n.line, col: n.col, message: `table '${name}': entries must be constants or strings` });
      hdr.push(`extern const char * const t_${name}[${vals.length}];`);
      tableDefs.push(`const char * const t_${name}[${vals.length}] = { ${items.join(', ')} };`);
    } else {
      if (consts.some((c) => c === null)) throw new CompileError({ file: n.file, line: n.line, col: n.col, message: `table '${name}': entries must be constants (numbers, constants, or strings in word tables)` });
      if (n.elem === 8) { hdr.push(`extern const unsigned char t_${name}[${vals.length}];`); tableDefs.push(`const unsigned char t_${name}[${vals.length}] = { ${consts.map((c) => c & 255).join(', ')} };`); }
      else { hdr.push(`extern const int t_${name}[${vals.length}];`); tableDefs.push(`const int t_${name}[${vals.length}] = { ${consts.join(', ')} };`); }
    }
  }
  const flat = [];
  for (const name of em.usedAssets) {
    const s = ctx.syms.get(name);
    if (s.kind === 'tileset' || s.bank != null) continue;       // tilesets are converted; banked data is in the ROM image, read through the V window
    const data = s.kind === 'tilemap' ? ctx.buildTilemap(s) : s.data;
    hdr.push(`extern const unsigned char a_${name}[${data.length}];`);
    flat.push(`const unsigned char a_${name}[${data.length}] = { ${Array.from(data).join(',')} };`);
  }
  const inits = [], glob = [];
  for (const name of em.usedGlobals) {
    const s = ctx.syms.get(name); const n = s.node;
    if (s.kind === 'global') {
      let init = 0;
      if (n.init) {
        if (n.init.k === 'str') { inits.push(`g_${name} = (int)${em.strLabel(n.init.v)};`); }
        else { const c = ctx.constEval(n.init); if (c === null) throw new CompileError({ file: n.file, line: n.line, col: n.col, message: `the initial value of '${name}' must be a constant or a string` }); init = c; }
      }
      hdr.push(`extern int g_${name};`); glob.push(`int g_${name}${init ? ` = ${init}` : ''};`);
    } else if (s.kind === 'array') {
      const size = ctx.constEval(n.size);
      if (size === null || size <= 0) throw new CompileError({ file: n.file, line: n.line, col: n.col, message: `the size of array '${name}' must be a positive constant` });
      const ty = n.elem === 8 ? 'unsigned char' : 'int';
      hdr.push(`extern ${ty} g_${name}[${size}];`); glob.push(`${ty} g_${name}[${size}];`);
    }
  }
  const strs = [];
  for (const [text, label] of em.strings) { hdr.push(`extern const char ${label}[];`); strs.push(`const char ${label}[] = "${cstr(text)}";`); }
  for (const x of em.extraRodata) { hdr.push(x.decl); ro.push(x.def); }
  ro.push(...strs, ...tableDefs, ...flat, ...glob);
  const protos = [...em.funcs.values()].map((f) => `${f.proto};`);
  return { header: hdr.join('\n') + '\n', protos, rodata: ro.join('\n') + '\n', funcs: new Map([...em.funcs].map(([n, f]) => [n, f])), inits, hasInit: !!ctx.syms.get('init') };
}
