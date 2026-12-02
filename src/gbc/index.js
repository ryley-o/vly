// vly build --target gbc: VLY source -> C -> SDCC (the runtime in vly/runtime/gbc) -> .gbc and a symbol map.
//
// Code layout (the Game Boy sees 16 KB of bank 0 and one switchable bank at 0x4000; the runtime and everything running while a bank is switched must be in bank 0):
//   bank 0   crt0, vgb_core, rodata (strings, tables, flat assets), vmpure (arithmetic), the bank gates
//   bank 1   the runtime library, vgbvm, the game functions that fit
//   bank N   the other game functions (largest first), each reached through a gate in bank 0 that switches the bank and back.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadProgram, emitProgram, assembleC, layoutBanks } from './program.js';
import { stitch, BANK } from './rom.js';
import { scanAnnotations } from './annot.js';
import { buildTiles, makeLowering } from './assets.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME = path.join(HERE, '..', '..', 'runtime', 'gbc');
const CODE_LIMIT = 32250;               // bytes of bank 0 + 1 (0x0180 .. 0x7FFF is 32,384, all areas counted; headroom for the runtime's own growth)
const BANK_ROOM = 15800;

export function toolchainAvailable() { const r = spawnSync('sdcc', ['--version'], { encoding: 'utf8' }); return !r.error && spawnSync('python3', ['--version']).status === 0; }

// VM functions that touch the runtime library (bank 1): code running in another bank reaches them through a gate. name -> number of arguments.
const GATED = { peek: 1, peek8: 1, poke: 2, poke8: 2, copy: 3, fill: 3, select_bank: 1, bg_get: 1, win_get: 1, bg_set: 2, win_set: 2, bgpal_set: 2, objpal_set: 2, bgpal_get: 1, objpal_get: 1, load_seg: 2, clear_bg: 0, put_text: 6, tone: 4, tone_off: 1, spr_end: 0, set_cell: 3, fill_cells: 5 };
const PURE = { pool_clear: 'VM_POOL', pool_spawn: 'VM_POOL', pool_spawn16: 'VM_POOL', pool_kill: 'VM_POOL', pool_x: 'VM_POOL', pool_y: 'VM_POOL', pool_set: 'VM_POOL', pool_alive: 'VM_POOL', pool_update: 'VM_POOL', pool_draw: 'VM_POOL', pool_overlap: 'VM_POOL', pool_collide: 'VM_POOL', pool_cull: 'VM_POOL', tween: 'VM_POOL', sprite: '', msprite: '', hide: '', hide_all: '', oam_set: '', rnd: 'VM_RND', srand: 'VM_RND', fmul: 'VM_FMUL', udiv: 'VM_UDIV', umod: 'VM_UDIV', sdiv: 'VM_SDIV', smod: 'VM_SDIV', shl: 'VM_SHIFT', sar: 'VM_SHIFT', shr: 'VM_SHIFT' };

function mapSizes(mapText) {
  const syms = [];
  for (const l of mapText.split('\n')) { const m = /^\s+([0-9A-F]{8})\s+(_\w+)\s/.exec(l); if (m) syms.push([parseInt(m[1], 16), m[2]]); }
  syms.sort((a, b) => a[0] - b[0]);
  const sizes = {};
  for (let i = 0; i + 1 < syms.length; i++) if (syms[i][1].startsWith('_f_')) sizes[syms[i][1].slice(3)] = syms[i + 1][0] - syms[i][0];
  let code = 0;                                                  // everything linked into banks 0 and 1: code, the gates (HOME) and the start-up and initialised-data copies
  for (const area of ['_CODE', '_HOME', '_INITIALIZER', '_GSINIT', '_GSFINAL']) { const m = new RegExp(`^${area}\\s+[0-9A-F]+\\s+([0-9A-F]+) =`, 'm').exec(mapText); if (m) code += parseInt(m[1], 16); }
  return { sizes, code };
}

function gateText(name, f, bank) {
  const ps = Array.from({ length: f.params }, (_, i) => `int a${i}`).join(', ') || 'void', as = Array.from({ length: f.params }, (_, i) => `a${i}`).join(', ');
  return `int gt_${name}(${ps}) { u8 o = vgb_cb; int r; ROM_BANK = ${bank}; vgb_cb = ${bank}; r = f_${name}(${as}); ROM_BANK = o; vgb_cb = o; return r; }`;
}
function vgateText(name, n) {
  const ps = Array.from({ length: n }, (_, i) => `int a${i}`).join(', ') || 'void', as = Array.from({ length: n }, (_, i) => `a${i}`).join(', ');
  return `int vg_${name}(${ps}) { u8 o = vgb_cb; int r; ROM_BANK = 1; vgb_cb = 1; r = vm_${name}(${as}); ROM_BANK = o; vgb_cb = o; return r; }`;
}

/** Plan which functions go to which bank. sizes: bytes per function from a previous (unbanked) link. */
export function planBanks(funcs, sizes, codeTotal, freeBanks, force, margin = 0, hot = null) {
  const names = [...funcs.keys()];
  const size = (n) => sizes[n] || 400;
  const bankOf = new Map(names.map((n) => [n, 1]));
  if (!force && codeTotal <= CODE_LIMIT - margin) return { bankOf, banks: [] };
  const sumAll = names.reduce((a, n) => a + size(n), 0);
  const fixed = codeTotal - sumAll;
  const vmUse = new Map(names.map((n) => [n, new Set([...funcs.get(n).text.matchAll(/\bvm_(\w+)\(/g)].map((m) => m[1]).filter((v) => v in GATED))]));
  // the call graph, in depth-first order from frame(): callers and callees end up next to each other, so fewer calls cross a bank
  const order = []; const seen = new Set();
  const dfs = (n) => { if (seen.has(n) || !funcs.has(n)) return; seen.add(n); order.push(n); for (const c of funcs.get(n).callees) dfs(c); };
  dfs('frame'); dfs('init'); for (const n of names) dfs(n);
  // which functions to move out: with a profile (calls per frame by function), the coldest per byte first; without, the largest
  const bySize = names.filter((n) => n !== 'init' && n !== 'frame').sort((a, b) => hot ? ((hot[a] || 0) + 0.001) / size(a) - ((hot[b] || 0) + 0.001) / size(b) : size(b) - size(a));
  const assign = (set) => {                                     // next-fit over the DFS order
    const banks = []; const map = new Map(names.map((n) => [n, 1]));
    for (const n of order) {
      if (!set.has(n)) continue;
      const sz = size(n) + 40;
      let b = banks[banks.length - 1];
      if (!b || b.used + sz > BANK_ROOM) { b = { no: banks.length < freeBanks.length ? freeBanks[banks.length] : undefined, used: 0, names: [] }; if (b.no === undefined) throw new Error('no ROM bank left for code'); banks.push(b); }
      b.used += sz; b.names.push(n); map.set(n, b.no);
    }
    return { banks, map };
  };
  const estimate = (set) => {
    const { map } = assign(set);
    const gated = new Set(); const vgs = new Set();
    for (const n of names) for (const c of funcs.get(n).callees) if (map.get(c) !== map.get(n) && map.has(c)) gated.add(c);
    for (const n of set) for (const v of vmUse.get(n)) vgs.add(v);
    const unb = names.filter((n) => map.get(n) === 1).reduce((a, n) => a + size(n), 0);
    return fixed + unb + gated.size * 46 + vgs.size * 40 + 80 + margin;
  };
  const set = new Set();
  for (const n of bySize) { if (!force && estimate(set) <= CODE_LIMIT) break; set.add(n); }
  const { banks, map } = assign(set);
  return { bankOf: map, banks, estimate: estimate(set) };
}

/**
 * @param {{entry: string, outDir: string, name?: string, config?: object}} o
 * @returns {{rom: string, map: string, c: string, report: object}}
 */
export function buildGbc(o) {
  const entry = path.resolve(o.entry);
  const outDir = path.resolve(o.outDir);
  const name = o.name || 'game';
  const config = o.config || {};
  const gen = path.join(outDir, 'gen');
  fs.mkdirSync(gen, { recursive: true });
  const ann = new Map();
  const readFile = (p, from) => {
    const dir = from && !from.startsWith('<') ? path.dirname(path.resolve(path.dirname(entry), from)) : path.dirname(entry);
    const full = path.resolve(dir, p);
    if (/\.vly$/i.test(p)) { const t = fs.readFileSync(full, 'utf8'); scanAnnotations(t, ann); return t; }
    return /\.(tiles|map|txt)$/i.test(p) ? fs.readFileSync(full, 'utf8') : new Uint8Array(fs.readFileSync(full));
  };
  const entryText = fs.readFileSync(entry, 'utf8'); scanAnnotations(entryText, ann);
  for (const [fname, list] of Object.entries(config.hints || {})) ann.set(fname, (ann.get(fname) || []).concat(list));
  const ctx = loadProgram(entryText, { filename: path.basename(entry), readFile });
  const lowering = makeLowering();
  const em = emitProgram(ctx, { lower: lowering.lower, ann, checkCache: config.checkCache });
  const banks = layoutBanks(ctx, em.usedAssets);
  const free = []; for (let b = 2; free.length < 40; b++) if (!banks.has(b)) free.push(b);
  const tileBank = free.shift();
  const tiles = buildTiles(ctx, em, { config, lowering, bank: tileBank });
  const prog = assembleC(ctx, em);
  for (const f of prog.funcs.values()) f.text = f.text.replace(/A@(\w+)@/g, (m, n) => String(((ctx.syms.get(n).vaddr << 16) >> 16)));
  fs.copyFileSync(path.join(HERE, 'rt', 'vgbvm.h'), path.join(gen, 'vgbvm.h'));
  for (const f of ['vgbvm.c', 'vmpure.c']) fs.copyFileSync(path.join(HERE, 'rt', f), path.join(gen, f));
  fs.writeFileSync(path.join(gen, 'vmcfg.c'), tiles.c);
  const winRows = config.winRows || (/vm_win_|-22528|f_wtext|f_set_wcell|f_wprint|f_clear_win/.test([...prog.funcs.values()].map((f) => f.text).join('')) ? 18 : 4);
  const pureDefs = new Set(); const allText = [...prog.funcs.values()].map((f) => f.text).join('\n');
  if (/vm_udivq|vm_umodq|vm_sdiv|vm_smod|vm_udiv|vm_umod/.test(allText)) { pureDefs.add('VM_DIVK'); }
  for (const [fn, def] of Object.entries(PURE)) if (def && new RegExp(`\\bvm_${fn}\\(`).test(allText)) pureDefs.add(def);
  const usesSpr = /\bvm_spr(_begin|_end|_used)?\(/.test(allText);
  const direct = usesSpr && !config.noDirectSprites && em.notes.every((n) => /^(<std>|std\/)/.test(n.file) || !/^(poke|copy|fill)/.test(n.what)) && !/\bvm_(sprite|msprite|hide)\(|\bvm_oam_\w*\(/.test(allText);      // only std/sprites draws: no table, spr() writes shadow OAM at once
  const sprCflags = `${usesSpr ? '-DVM_SPR ' : ''}${direct ? '-DVM_DIRECT ' : ''}`;
  const hotFile = path.join(outDir, 'hot.json');
  const hotInfo = config.hot || (fs.existsSync(hotFile) ? JSON.parse(fs.readFileSync(hotFile, 'utf8')) : null);
  let sizeInfo = config.sizes || (fs.existsSync(path.join(outDir, 'sizes.json')) ? JSON.parse(fs.readFileSync(path.join(outDir, 'sizes.json'), 'utf8')) : null);
  if (config.prof) {                                            // profile build: every function is wrapped in line marks (inclusive time), results in vm_fprof[] (names in profnames.json)
    const big = sizeInfo ? sizeInfo.sizes : {};
    const names = [...prog.funcs.keys()].filter((n) => config.profOnly ? config.profOnly.includes(n) : (big[n] || 999) > (config.profMin || 450));      // (the wrappers need work RAM, and the small functions are not where time goes)
    fs.writeFileSync(path.join(outDir, 'profnames.json'), JSON.stringify(names));
    names.forEach((n, i) => {
      const f = prog.funcs.get(n);
      const ps = Array.from({ length: f.params }, (_, k) => `int a${k}`).join(', ') || 'void', as = Array.from({ length: f.params }, (_, k) => `a${k}`).join(', ');
      f.text = f.text.replace(`int f_${n}(`, `int f_${n}__b(`) + `int f_${n}(${ps}) { u16 t = vm_lines_now(), sv = vm_child, d; int r; vm_child = 0; r = f_${n}__b(${as}); d = vm_lines_now() - t; vm_fprof[${i}] += d - vm_child; vm_child = sv + d; return r; }\n`;
      f.protoExtra = `int f_${n}__b(${ps});`;
    });
    prog.header += `extern u16 vm_child;\nextern u16 vm_fprof[${names.length}];\n` + names.map((n) => prog.funcs.get(n).protoExtra).join('\n') + '\n';
    prog.rodata += `u16 vm_fprof[${names.length}];\n`;
  }
  const sizesFile = path.join(outDir, 'sizes.json');
  let plan = sizeInfo ? planBanks(prog.funcs, sizeInfo.sizes, sizeInfo.code, [...free], config.forceBanks, sizeInfo.margin || 0, hotInfo) : { bankOf: new Map([...prog.funcs.keys()].map((n) => [n, 1])), banks: [] };
  const attempt = (plan) => {
    const bankOf = plan.bankOf;
    const files = [];
    const usedGates = new Set(), usedVGates = new Set();
    const fnText = (n, f) => {
      const b = bankOf.get(n);
      const [first, ...rest] = f.text.split('\n'); let body = rest.join('\n');
      body = body.replace(/\bf_(\w+)\(/g, (m, c) => { const cb = bankOf.get(c); if (cb === undefined || cb === b) return m; usedGates.add(c); return `gt_${c}(`; });
      if (b !== 1) body = body.replace(/\bvm_(\w+)\(/g, (m, v) => { if (!(v in GATED)) return m; usedVGates.add(v); return `vg_${v}(`; });
      return `${first}\n${body}`;
    };
    const byBank = new Map();
    for (const [n, f] of prog.funcs) { const b = bankOf.get(n); if (!byBank.has(b)) byBank.set(b, []); byBank.get(b).push(fnText(n, f)); }
    const entryCall = (n) => { const b = bankOf.get(n); if (b === undefined || b === 1) return `f_${n}`; usedGates.add(n); return `gt_${n}`; };
    const b1 = (byBank.get(1) || []).slice();
    const initCall = prog.hasInit ? entryCall('init') : null;
    b1.push(`void game_init(void) {\n  vm_boot();\n${prog.inits.map((x) => '  ' + x).join('\n')}\n${initCall ? `  ${initCall}();` : ''}\n  vm_boot_done();\n}`);
    b1.push((config.prof || config.profFrame) ? `void game_frame(void) {\n  vm_prof[0] = vm_lines_now();\n  ${entryCall('frame')}();\n  vm_prof[1] = vm_lines_now();\n  vm_frame_end();\n  vm_prof[2] = vm_lines_now();\n}` : `void game_frame(void) {\n  ${entryCall('frame')}();\n  vm_frame_end();\n}`);
    const gateDecl = [], gateDef = [];
    for (const c of usedGates) { const f = prog.funcs.get(c); const ps = Array.from({ length: f.params }, (_, i) => `int a${i}`).join(', ') || 'void'; gateDecl.push(`int gt_${c}(${ps});`); gateDef.push(gateText(c, f, bankOf.get(c))); }
    for (const v of usedVGates) { const n = GATED[v]; const ps = Array.from({ length: n }, (_, i) => `int a${i}`).join(', ') || 'void'; gateDecl.push(`int vg_${v}(${ps});`); gateDef.push(vgateText(v, n)); }
    const header = prog.header + 'extern u8 vgb_cb;\n' + prog.protos.join('\n') + '\n' + gateDecl.join('\n') + '\n';
    fs.writeFileSync(path.join(gen, 'gen.h'), header);
    const write = (fname, text, flags) => { fs.writeFileSync(path.join(gen, fname), text); if (flags) fs.writeFileSync(path.join(gen, fname + '.flags'), flags); else fs.rmSync(path.join(gen, fname + '.flags'), { force: true }); files.push(path.join(gen, fname)); };
    write('rodata.c', prog.rodata + '\nu8 vgb_cb = 1;\n');
    write('gates.c', `#include "gen.h"\n${gateDef.join('\n')}\n`);
    files.push(path.join(gen, 'vmcfg.c'));                                                       // the tile tables are read by the assembly OAM builder from any bank: they must sit in bank 0 like the strings
    write('vmpure.c', fs.readFileSync(path.join(gen, 'vmpure.c'), 'utf8'), [...pureDefs].map((d) => `-D${d}`).join(' '));
    write('game_b1.c', `#include "gen.h"\n${b1.join('\n')}\n`);
    files.push(path.join(gen, 'vgbvm.c'));
    const link = [];
    for (const [b, texts] of byBank) { if (b === 1) continue; write(`game_b${b}.c`, `#include "gen.h"\n${texts.join('\n')}\n`, `--codeseg BANK${b}`); link.push(`-Wl-b_BANK${b}=0x${(b * 0x10000 + 0x4000).toString(16)}`); }
    return { files, link, top: Math.max(1, ...[...byBank.keys()]) };
  };
  const run = (plan, helperSource) => {
    const a = attempt(plan);
    let first = '';
    const poolUsed = /\bvm_pool_/.test(allText);                                          // the pool loops (and their variables) only when the program calls std/pool
    fs.writeFileSync(path.join(gen, 'vmoam.s'), fs.readFileSync(path.join(HERE, 'rt', 'vmoam.s'), 'utf8').split('\n').reduce((acc, l) => { if (l === ';;P-begin') acc.skip = !poolUsed; else if (l === ';;P-end') acc.skip = false; else if (!acc.skip && !(l.endsWith(';;P') && !poolUsed)) acc.out.push(l); return acc; }, { out: [], skip: false }).out.join('\n'));              // the sprite table -> shadow OAM builder (assembly, bank 0)
    spawnSync('sdasgb', ['-plosgff', 'vmoam.rel', 'vmoam.s'], { cwd: gen });
    first = path.join(gen, 'vmoam.rel');
    if (/vm_udivq|vm_umodq|vm_sdiv|vm_smod|vm_udiv|vm_umod/.test(allText)) {                  // assembly helpers go into bank 0 with the rest of the arithmetic
      fs.copyFileSync(path.join(HERE, 'rt', 'vmdiv.s'), path.join(gen, 'vmdiv.s'));
      spawnSync('sdasgb', ['-plosgff', 'vmdiv.rel', 'vmdiv.s'], { cwd: gen });
      first += ' ' + path.join(gen, 'vmdiv.rel');
    }
    if (plan.banks.length && helperSource) {            // SDCC's own helpers (multiply, divide, call through hl) are in the library and would land in bank 1: link them into bank 0
      const hd = path.join(gen, 'helpers'); fs.mkdirSync(hd, { recursive: true });
      const lib = '/usr/share/sdcc/lib/sm83/sm83.lib';
      const mods = helperSource;
      const list = [];
      for (const mname of mods) { spawnSync('sdar', ['-x', lib, mname], { cwd: hd }); list.push(path.join(hd, mname)); }
      first = (first ? first + ' ' : '') + list.join(' ');
    }
    const topBank = Math.max(a.top, ...[...banks.keys()], tileBank) + 1;
    let nb = 2; while (nb < topBank) nb *= 2;
    const env = { ...process.env, VGB_INC: gen, VGB_TITLE: (config.title || name).toUpperCase().slice(0, 15), SDCC_OPT: config.sdccOpt || process.env.GBC_SDCC_OPT || '--opt-code-speed --max-allocs-per-node 50000',
      GAME_CFLAGS: `-DVGB_WIN_ROWS=${winRows} ${sprCflags}-DVM_SPRITES=${direct ? 1 : (config.sprites || 64)} -Dstatic=`, VGB_CFLAGS: `-DVGB_WIN_ROWS=${winRows}`, LINK_FLAGS: a.link.join(' '), FIRST_OBJS: first, MAKEBIN_FLAGS: `-yC -yt 0x1B -ya 1 -yo ${nb}` };
    const r = spawnSync('bash', [path.join(RUNTIME, 'build.sh'), outDir, name, ...a.files], { env, encoding: 'utf8', maxBuffer: 1 << 26 });
    fs.writeFileSync(path.join(outDir, 'sdcc.log'), (r.stdout || '') + (r.stderr || ''));
    return r;
  };
  let r = run(plan, sizeInfo && sizeInfo.helpers);
  const mapPath = path.join(outDir, `${name}.map`);
  if (fs.existsSync(mapPath) && !config.noBanking && plan.banks.length === 0) {
    const info = mapSizes(fs.readFileSync(mapPath, 'utf8'));
    if (info.code > CODE_LIMIT || (r.status !== 0 && /buffer is too small/.test((r.stdout || '') + (r.stderr || '')))) {
      info.helpers = [...new Set([...fs.readFileSync(mapPath, 'utf8').matchAll(/sm83\.lib\s+\[ (\S+) \]/g)].map((m) => m[1]))];
      fs.writeFileSync(sizesFile, JSON.stringify(info));
      plan = planBanks(prog.funcs, info.sizes, info.code, [...free], false, 0, hotInfo);
      r = run(plan, info.helpers);
    }
  }
  for (let iter = 0; iter < 3 && fs.existsSync(mapPath) && plan.banks.length && !config.noBanking; iter++) {      // banked, but the first part still overflows: tighten and plan again
    const info = mapSizes(fs.readFileSync(mapPath, 'utf8'));
    if (info.code <= CODE_LIMIT) break;
    const sz = JSON.parse(fs.readFileSync(sizesFile, 'utf8'));
    sz.margin = (sz.margin || 0) + (info.code - CODE_LIMIT) + 200;
    fs.writeFileSync(sizesFile, JSON.stringify(sz));
    plan = planBanks(prog.funcs, sz.sizes, sz.code, [...free], false, sz.margin, hotInfo);
    r = run(plan, sz.helpers);
  }
  if (r.status !== 0) throw new Error(`SDCC failed (see ${path.join(outDir, 'sdcc.log')}):\n${((r.stdout || '') + (r.stderr || '')).split('\n').filter((l) => /error|Error|overflow|buffer/.test(l)).slice(0, 12).join('\n')}`);
  let map = fs.readFileSync(mapPath, 'utf8');
  const dm = /^_DATA\s+[0-9A-F]+\s+([0-9A-F]+) =/m.exec(map); const wram = dm ? parseInt(dm[1], 16) : 0;
  if (wram > 7900 && !config.allowTightRam) throw new Error(`work RAM: the program and the runtime need ${wram} of the 8,160 bytes the Game Boy has for variables, which leaves under ${8160 - wram} for the stack (it overflows and the ROM hangs). Use fewer/smaller arrays, or set "gbc": { "allowTightRam": true } to build anyway. The VLY-1 sprite table copy (512 B), the cell queue and sprite allocator (2 KB), and the map shadows (2.3 KB, 3.2 KB with the full-screen window) are the fixed costs.`);
  // the gates and bank-0 code must really be below 0x4000
  const bad = [...map.matchAll(/^\s+([0-9A-F]{8})\s+_(gt_\w+|vg_\w+|vm_(?:rnd|srand|fmul|udiv|umod|sdiv|smod|shl|sar|shr))\s/gm)].filter((m) => parseInt(m[1], 16) >= 0x4000 && parseInt(m[1], 16) < 0x10000);
  if (bad.length) throw new Error(`bank 0 is full: ${bad.length} bank gates ended up above 0x4000 (${bad[0][2]}); the data in bank 0 (strings, tables) is too big`);
  const code = new Uint8Array(fs.readFileSync(path.join(outDir, `${name}.gb`)));
  const rom = stitch(code, banks, tiles.blob ? [{ bank: tileBank, off: 0, data: tiles.blob }] : [], config.title || name);
  const romPath = path.join(outDir, `${name}.gbc`);
  fs.writeFileSync(romPath, rom);
  const alias = [];
  for (const m of map.matchAll(/^\s+([0-9A-F]{8})\s+_g_(\w+)\s/gm)) alias.push(`      ${m[1]}  _${m[2]}                                   (alias of g_${m[2]})`);
  map += '\n' + alias.join('\n') + '\n';
  fs.writeFileSync(mapPath, map);
  const info = mapSizes(map);
  return { rom: romPath, map: mapPath, c: path.join(gen, 'game_b1.c'), report: { functions: [...em.funcs.keys()], unsupported: em.unsupported, notes: em.notes, stats: em.stats, romBytes: rom.length, dataBanks: [...banks.keys()], codeBanks: plan.banks.map((b) => ({ bank: b.no, bytes: b.used, functions: b.names.length })), codeBytes: info.code, wramBytes: wram, tiles: tiles.tiles } };
}

/** What the compiler knows about a program without building it (vly check --target gbc): refusals, slow paths, size and RAM estimates. */
export function analyzeGbc(entry, o = {}) {
  entry = path.resolve(entry);
  const readFile = (p, from) => {
    const dir = from && !from.startsWith('<') ? path.dirname(path.resolve(path.dirname(entry), from)) : path.dirname(entry);
    const full = path.resolve(dir, p);
    return /\.(vly|tiles|map|txt)$/i.test(p) ? fs.readFileSync(full, 'utf8') : new Uint8Array(fs.readFileSync(full));
  };
  try {
    const ctx = loadProgram(fs.readFileSync(entry, 'utf8'), { filename: path.basename(entry), readFile });
    const lowering = makeLowering();
    const em = emitProgram(ctx, { lower: lowering.lower });
    const prog = assembleC(ctx, em);
    let ram = 0;
    for (const n of em.usedGlobals) { const s = ctx.syms.get(n); ram += s.kind === 'array' ? (ctx.constEval(s.node.size) || 0) * (s.node.elem === 8 ? 1 : 2) : 2; }
    const winUse = /vm_win_|-22528|f_wtext|f_set_wcell|f_wprint|f_clear_win/.test([...prog.funcs.values()].map((f) => f.text).join(''));
    const fixed = 2304 + (winUse ? 900 : 0) + 1024 + 1024 + 512 + 128 + 700;    // shadow OAM, cell shadows (rows 4 / 18), sprite allocator, cell queue, VM sprite table, palettes, runtime variables
    const cbytes = [...prog.funcs.values()].reduce((a, f) => a + f.text.length, 0);
    return { ok: true, functions: em.funcs.size, cChars: cbytes, notes: em.notes, stats: em.stats, ramEstimate: ram + fixed, ramVariables: ram, window: winUse, tileSegments: lowering.segs.length };
  } catch (e) {
    if (e && e.errors) return { ok: false, errors: e.errors.map((x) => ({ file: x.file, line: x.line, message: x.message })) };
    throw e;
  }
}
