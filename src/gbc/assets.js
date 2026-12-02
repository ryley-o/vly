// Tiles. VLY-1 programs load tile art into a 512-tile VM tile RAM (load_tiles, load_font) and then name tiles by VM number. The Game Boy needs its own numbering (8x16 objects are
// column-major pairs, an 8x8 sprite needs a blank partner), so every loaded tileset becomes a SEGMENT: a ROM table VM tile -> Game Boy tile for map cells and another for sprites. load_tiles()
// is lowered to "this segment is now at VM tile `first`" (vm_load_seg), which is how the same code works for constant and computed `first`. All converted tiles are loaded into VRAM once, at boot.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FONT = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'spec', 'font.json'), 'utf8')).glyphs;
const BLANK = new Uint8Array(16);

function planar(t) {                       // VLY 2bpp-packed (4 px/byte, MSB first) -> Game Boy: per row (low plane byte, high plane byte), MSB = leftmost
  const out = new Uint8Array(16);
  for (let r = 0; r < 8; r++) {
    let lo = 0, hi = 0;
    for (let x = 0; x < 8; x++) { const v = (t[2 * r + (x >> 2)] >> (6 - 2 * (x & 3))) & 3; lo |= (v & 1) << (7 - x); hi |= (v >> 1) << (7 - x); }
    out[2 * r] = lo; out[2 * r + 1] = hi;
  }
  return out;
}
function fontTile(c) {
  const rows = c === 32 ? ['0'] : (FONT[String.fromCharCode(c)] || []);
  const t = new Uint8Array(16);
  for (let r = 0; r < 8; r++) {
    const bits = rows[r] || '00000'; let v = 0;
    for (let i = 0; i < 5; i++) if (bits[i] === '1') v |= 0x80 >> (i + 1);       // glyph 5 px wide in columns 1-5, ink = colour 3
    t[2 * r] = v; t[2 * r + 1] = v;
  }
  return t;
}

/** Lowering of the standard-library calls that name tiles; collects the segments the program loads. */
export function makeLowering() {
  const segs = [];                            // { kind: 'tileset'|'font', sym }
  const segOf = (kind, sym) => { let i = segs.findIndex((s) => s.kind === kind && s.sym === sym); if (i < 0) { i = segs.length; segs.push({ kind, sym }); } return i; };
  const lower = (em, e, sym) => {
    const name = e.name;
    if (name === 'load_tiles') {
      const a = e.args[0];
      const s = a.k === 'id' ? em.resolve(a) : null;
      if (!s || s.kind !== 'tileset') em.refuse(e, 'load_tiles() needs the name of a tileset as its first argument', 'the compiler converts tile art at build time');
      const count = em.constOf(e.args[2]);
      if (count !== null && count !== s.tiles.count) em.refuse(e, `load_tiles() loads ${count} of the ${s.tiles.count} tiles of '${s.name}'; load the whole tileset (a partial load cannot be converted)`);
      const id = segOf('tileset', s);
      const first = em.expr(e.args[1]);
      return { c: `vm_load_seg(${id}, ${first.c})`, impure: true };
    }
    if (name === 'load_font') {
      const id = segOf('font', null);
      const first = em.expr(e.args[0]);
      em.usedGlobals.add('font_base');
      const t = em.temp();
      return { c: `(${t} = ${first.c}, g_font_base = ${t}, vm_load_seg(${id}, ${t}))`, impure: true };
    }
    if (name === 'put_text') {                                        // the character loop in C: one call, the cells written by the VM layer's fast path
      em.usedGlobals.add('font_base'); em.usedGlobals.add('text_pal');
      const args = [...e.args, { k: 'id', name: 'font_base', file: e.file, line: e.line, col: e.col }, { k: 'id', name: 'text_pal', file: e.file, line: e.line, col: e.col }];
      return { c: em.callC('vm_put_text', args), impure: true };
    }
    if (name === 'set_cell' || name === 'fill_cells') {                    // std/graphics map writes without a VLY call per cell (the cell code is in the runtime)
      return { c: em.callC(name === 'set_cell' ? 'vm_set_cell' : 'vm_fill_cells', e.args), impure: true };
    }
    if (/^pool_(clear|spawn|spawn16|kill|x|y|set|alive|update|draw|overlap|collide|cull)$/.test(name) || name === 'tween') {      // std/pool and std/tween: native loops of the runtime (the VLY bodies run on VLY-1)
      return { c: em.callC('vm_' + name, e.args), impure: true };
    }
    if (name === 'spr_begin' || name === 'spr' || name === 'spr_end' || name === 'spr_used') {      // std/sprites with its state in the runtime (a program that reads spr_n itself would see it unset: not done)
      return { c: em.callC('vm_' + name, e.args), impure: true };
    }
    if (name === 'tone' || name === 'tone_off') {                       // the channel registers kept as variables and applied once a frame (std tone() is three decoded pokes)
      return { c: em.callC(name === 'tone' ? 'vm_tone' : 'vm_tone_off', e.args), impure: true };
    }
    if (name === 'sprite' || name === 'move_sprite' || name === 'hide_sprite' || name === 'hide_all_sprites') {      // one call into the sprite table instead of four decoded pokes
      const fn = { sprite: 'vm_sprite', move_sprite: 'vm_msprite', hide_sprite: 'vm_hide', hide_all_sprites: 'vm_hide_all' }[name];
      return { c: em.callC(fn, e.args), impure: true };
    }
    return null;
  };
  return { lower, segs };
}

/** Which 1x1 tiles are used as 8x8 sprites: a function that draws sprites and mentions tile art by name (or reads a table that does). They get an object copy with a blank partner. */
function detectSingles(ctx, em, extra) {
  const out = new Set(extra || []);
  const spriteFns = [];
  const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach((x) => walk(x, f)); return; } f(n); for (const k of Object.keys(n)) if (k !== 'file') walk(n[k], f); };
  for (const name of em.funcs.keys()) {
    const sym = ctx.syms.get(name.replace(/__c$/, ''));
    if (!sym) continue;
    let draws = false; const ids = new Set();
    walk(sym.node.body, (n) => { if (n.k === 'call' && (n.name === 'sprite' || n.name === 'move_sprite' || n.name === 'spr')) draws = true; if (n.k === 'id') ids.add(n.name); });
    if (!draws) continue;
    for (const id of ids) {
      out.add(id);
      const t = ctx.syms.get(id);
      if (t && t.kind === 'table') walk(t.node.values, (n) => { if (n.k === 'id') out.add(n.name); });
    }
  }
  return out;
}

export function buildTiles(ctx, em, o) {
  const { segs } = o.lowering;
  const mention = detectSingles(ctx, em, o.config && o.config.spriteTiles);
  // An 8x8 sprite is an 8x16 object on the Game Boy and needs a blank partner tile. Which tiles are drawn as 8x8 sprites cannot be told from the source (a program adds to a tile number: flame0 + 1),
  // so every 1x1 tile gets an object copy with a blank partner when the tiles still fit (512); otherwise only the tiles a sprite-drawing function names.
  let ones = 0, base = 2; for (const sg of segs) { if (sg.kind === 'font') base += 95; else { base += sg.sym.tiles.count; for (const n of sg.sym.tiles.names) if (n.w * n.h === 1) ones++; } }
  const allSingles = base + 3 * ones + 8 <= 500;
  const gb = [BLANK, BLANK];                  // GB tile 0 blank (cells default to 0), 1 pads so that the first even-aligned art starts even
  const blankSet = new Set([0, 1]);
  const push = (t) => { gb.push(t); return gb.length - 1; };
  const segInfo = [];
  const notes = [];
  for (const sg of segs) {
    if (sg.kind === 'font') {
      const gb0 = gb.length; const n = 95;
      for (let c = 32; c < 127; c++) push(fontTile(c));
      segInfo.push({ n, gb0, bg: Array.from({ length: n }, (_, i) => gb0 + i), obj: Array.from({ length: n }, (_, i) => gb0 + i), rev: Array.from({ length: n }, (_, i) => i) });
      continue;
    }
    const t = sg.sym.tiles, vt = (i) => t.data.subarray(i * 16, i * 16 + 16);
    const bg = new Array(t.count).fill(0), obj = new Array(t.count).fill(0);
    const gb0 = gb.length;
    for (const n of [...t.names].sort((a, b) => a.index - b.index)) {
      const { w, h } = n;
      if (w * h > 1 && gb.length % 2) { push(BLANK); notes.push(`pad before ${n.name}`); }
      const base = gb.length;
      for (let c = 0; c < w; c++) for (let r = 0; r < h; r++) push(planar(vt(n.index + r * w + c)));
      for (let k = 0; k < w * h; k++) { const r = Math.floor(k / w), c = k % w; bg[n.index + k] = base + c * h + r; obj[n.index + k] = base + c * h + r; }
      if (w * h === 1 && (allSingles || mention.has(`${sg.sym.name}_${n.name}`))) {      // an 8x16 object with a blank lower half
        if (gb.length % 2) push(BLANK);
        const p = push(planar(vt(n.index))); push(BLANK); obj[n.index] = p;
      }
    }
    const rev = new Array(gb.length - gb0).fill(0);
    for (let i = 0; i < t.count; i++) if (bg[i] >= gb0 && bg[i] - gb0 < rev.length) rev[bg[i] - gb0] = i;
    segInfo.push({ n: t.count, gb0, bg, obj, rev });
  }
  for (let i = 0; i < gb.length; i++) if (gb[i].every((b) => b === 0)) blankSet.add(i);
  const blob = new Uint8Array(gb.length * 16); gb.forEach((t, i) => blob.set(t, i * 16));
  if (gb.length > 512) throw new Error(`the art needs ${gb.length} Game Boy tiles after conversion; two video banks hold 512 in this runtime`);
  const blankBits = new Uint8Array(Math.ceil(Math.max(gb.length, 8) / 8)); for (const i of blankSet) blankBits[i >> 3] |= 1 << (i & 7);
  const arr = (n, a) => `static const u16 ${n}[${Math.max(1, a.length)}] = { ${a.length ? a.join(',') : '0'} };`;
  let c = '#include "vgbvm.h"\n';
  segInfo.forEach((s, i) => { c += arr(`sb${i}`, s.bg) + '\n' + arr(`so${i}`, s.obj) + '\n' + arr(`sr${i}`, s.rev) + '\n'; });
  c += `const VmSeg vm_segs[${Math.max(1, segInfo.length)}] = { ${segInfo.length ? segInfo.map((s, i) => `{ ${s.n}, ${s.gb0}, ${s.rev.length}, sb${i}, so${i}, sr${i} }`).join(', ') : '{ 0, 0, 0, 0, 0, 0 }'} };\n`;
  c += `const u8 vm_nseg = ${segInfo.length};\nu16 vm_seg_first[${Math.max(1, segInfo.length)}];\n`;
  c += `const u8 vm_blank_bits[${blankBits.length}] = { ${Array.from(blankBits).join(',')} };\n`;
  c += `const u16 vm_tile_count = ${gb.length};\nconst u8 vm_tile_bank = ${o.bank};\n`;
  return { c, blob, bank: o.bank, tiles: gb.length, notes, singles: [...mention].filter((x) => /_/.test(x)).length };
}
