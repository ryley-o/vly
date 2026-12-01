// Quality gates: play a cartridge the way a careless player would, for a few minutes of game time, and report what a
// reviewer would want to know. Every WARN is a bug to fix or a decision to explain; every FAIL blocks "finished".
import { faultSnapshot, firstFaultOf, formatSnapshot } from './snapshot.js';
import * as C from '../core/constants.js';
import { toHex } from '../core/sha256.js';
import { runCartridge, screenText, clippedText, edgeText } from './run.js';

const MASKS = [0, 0, 1, 2, 4, 8, 1 | 4, 1 | 8, 2 | 4, 2 | 8]; // none, up, down, left, right, and the diagonals

/** A deterministic "careless player": random directions and buttons, with START and A pressed early to leave menus. */
export function monkeyInput(seed = 12345) {
  let s = seed >>> 0;
  const rnd = (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s >>> 8) % n; };
  let mask = 0, left = 0;
  return (frame) => {
    if (frame === 20 || frame === 90 || frame === 160) return C.BTN.START;
    if (frame === 40 || frame === 60 || frame === 120) return C.BTN.A;
    if (--left <= 0) {
      left = 6 + rnd(19);
      mask = MASKS[rnd(MASKS.length)];
      if (rnd(100) < 45) mask |= C.BTN.A;
      if (rnd(100) < 25) mask |= C.BTN.B;
      if (rnd(100) < 3) mask |= C.BTN.START;
      if (rnd(100) < 2) mask |= C.BTN.SELECT;
    }
    return mask;
  };
}

const BTN_NAMES = ['UP', 'DOWN', 'LEFT', 'RIGHT', 'A', 'B', 'START', 'SELECT'];
const maskName = (m) => BTN_NAMES.filter((_, i) => m & (1 << i)).join('+') || 'nothing';
/** The careless player's input as a script ("A+RIGHT@20-33,..."), so a warning can be replayed: vly run ... --input-file. */
export function monkeyScript(seed = 12345, frames = 7200) {
  const input = monkeyInput(seed), segs = [];
  let cur = 0, from = 0;
  for (let f = 0; f <= frames; f++) {
    const m = f < frames ? input(f) : 0;
    if (m !== cur || f === frames) { if (cur) segs.push(`${maskName(cur)}@${from}-${f - 1}`); cur = m; from = f; }
  }
  return `# the careless player of vly check (seed ${seed}), ${frames} frames\n${segs.join(',\n')}\n`;
}
/** What the careless player pressed that changes a game's state (START, SELECT) and when, for explaining a warning. */
function describeMonkey(seed, frames) {
  const input = monkeyInput(seed), out = { START: [], SELECT: [], first: new Map() };
  let prevS = 0, prevSel = 0;
  for (let f = 0; f < frames; f++) {
    const m = input(f);
    if ((m & C.BTN.SELECT) && !prevSel) out.SELECT.push(f);
    if ((m & C.BTN.START) && !prevS) out.START.push(f);
    prevSel = m & C.BTN.SELECT; prevS = m & C.BTN.START;
    out.first.set(f, m);
  }
  return out;
}
const framesList = (a) => (a.length ? `${a.slice(0, 6).join(', ')}${a.length > 6 ? ` and ${a.length - 6} more` : ''}` : 'never');

export function audibility(samples, frames) {
  if (!samples) return { seconds: 0, of: frames / 60, peak: 0 };
  let peak = 0, loud = 0;
  for (let i = 0; i + 735 <= samples.length; i += 735) {
    let sum = 0;
    for (let k = 0; k < 735; k++) { const v = samples[i + k]; sum += v * v; if (Math.abs(v) > peak) peak = Math.abs(v); }
    if (Math.sqrt(sum / 735) > 0.005) loud++;
  }
  return { seconds: loud / 60, of: frames / 60, peak };
}

function spriteStats(mem) {
  let onScreen = 0, blank = 0;
  if (!(mem[C.LCDC] & C.LCDC_OBJ)) return { onScreen, blank };      // sprites are switched off: nothing is drawn
  for (let i = 0; i < C.OAM_COUNT; i++) {
    const o = C.OAM + i * 8;
    const x = ((mem[o] | (mem[o + 1] << 8)) << 16) >> 16, y = ((mem[o + 2] | (mem[o + 3] << 8)) << 16) >> 16;
    if (x >= 160 || y >= 144 || x <= -32 || y <= -32) continue;
    const tile = (mem[o + 4] | (mem[o + 5] << 8)) & 0x1ff;
    const [tw, th] = [[1, 1], [1, 2], [2, 2], [4, 4]][((mem[o + 6] | (mem[o + 7] << 8)) >> 6) & 3];
    let any = false;                                              // blank only if EVERY tile of the sprite is empty
    for (let t = 0; t < tw * th && !any; t++) for (let k = 0; k < 16 && !any; k++) if (mem[C.TILE_RAM + ((tile + t) & 0x1ff) * 16 + k]) any = true;
    onScreen++;
    if (!any) blank++;
  }
  return { onScreen, blank };
}


/**
 * What a Game Boy Color would have to draw for the sprites on this frame. The Game Boy has 40 objects of 8x8 or 8x16
 * (one size for all of them), at most 10 on a scanline. A VLY-1 sprite of 16x16 or 32x32 is several objects.
 * Returns the cheaper of the two object modes.
 */
export function gbcObjects(mem) {
  const empty = { objects: 0, lineMax: 0, lineAt: 0, mode: 16 };
  if (!(mem[C.LCDC] & C.LCDC_OBJ)) return empty;
  const sprites = [];
  for (let i = 0; i < C.OAM_COUNT; i++) {
    const o = C.OAM + i * 8;
    const x = ((mem[o] | (mem[o + 1] << 8)) << 16) >> 16, y = ((mem[o + 2] | (mem[o + 3] << 8)) << 16) >> 16;
    const [tw, th] = [[1, 1], [1, 2], [2, 2], [4, 4]][((mem[o + 6] | (mem[o + 7] << 8)) >> 6) & 3];
    if (x >= 160 || y >= 144 || x <= -tw * 8 || y <= -th * 8) continue;
    sprites.push({ x, y, tw, h: th * 8 });
  }
  let best = null;
  for (const mode of [8, 16]) {
    const lines = new Array(144).fill(0);
    let objects = 0;
    for (const s of sprites) {
      for (let c = 0; c < s.tw; c++) {
        const cx = s.x + c * 8;
        if (cx >= 160 || cx <= -8) continue;                    // an object off the side is simply not put in the Game Boy's list
        for (let top = s.y; top < s.y + s.h; top += mode) {
          if (top >= 144 || top + mode <= 0) continue;
          objects++;
          for (let l = Math.max(0, top); l < Math.min(144, top + mode); l++) lines[l]++;
        }
      }
    }
    let lineMax = 0, lineAt = 0;
    lines.forEach((n, l) => { if (n > lineMax) { lineMax = n; lineAt = l; } });
    const r = { objects, lineMax, lineAt, mode };
    if (!best || r.lineMax < best.lineMax || (r.lineMax === best.lineMax && r.objects < best.objects)) best = r;
  }
  return best;
}

/** Distinct tiles the picture refers to (both maps and the sprites): the Game Boy Color holds 384 per video bank, 768 in two. */
export function tilesInUse(mem) {
  const seen = new Set();
  for (const base of [C.BG_MAP, C.WIN_MAP]) for (let i = 0; i < 1024; i++) seen.add((mem[base + i * 2] | (mem[base + i * 2 + 1] << 8)) & 0x1ff);
  if (mem[C.LCDC] & C.LCDC_OBJ) {
    for (let i = 0; i < C.OAM_COUNT; i++) {
      const o = C.OAM + i * 8;
      const x = ((mem[o] | (mem[o + 1] << 8)) << 16) >> 16, y = ((mem[o + 2] | (mem[o + 3] << 8)) << 16) >> 16;
      if (x >= 160 || y >= 144 || x <= -32 || y <= -32) continue;
      const tile = (mem[o + 4] | (mem[o + 5] << 8)) & 0x1ff;
      const n = [1, 2, 4, 16][((mem[o + 6] | (mem[o + 7] << 8)) >> 6) & 3];
      for (let t = 0; t < n; t++) seen.add((tile + t) & 0x1ff);
    }
  }
  return seen.size;
}


/**
 * Shape rules a Game Boy Color port has to meet (8x16 object mode, the mode a game with 16x16 sprites must use):
 *  - `odd`: sprites taller than 8 pixels (8x16, 16x16, 32x32) whose first tile number is odd (an 8x16 object ignores bit 0 of its tile: art must start on an even tile);
 *  - `singles`: 8x8 sprites on screen (each is drawn as an 8x16 object: a blank partner tile is needed and it counts 16 lines against the 10-objects-a-line limit);
 *  - `line16Max` / `line16At`: the most objects sharing a scanline in 8x16 mode (an 8x8 sprite counts 16 lines, a 16x16 sprite is 2 objects, a 32x32 sprite 8).
 */
export function gbcShapes(mem) {
  const r = { odd: 0, singles: 0, line16Max: 0, line16At: 0, objects16: 0 };
  if (!(mem[C.LCDC] & C.LCDC_OBJ)) return r;
  const lines = new Array(144).fill(0);
  for (let i = 0; i < C.OAM_COUNT; i++) {
    const o = C.OAM + i * 8;
    const x = ((mem[o] | (mem[o + 1] << 8)) << 16) >> 16, y = ((mem[o + 2] | (mem[o + 3] << 8)) << 16) >> 16;
    const size = ((mem[o + 6] | (mem[o + 7] << 8)) >> 6) & 3;
    const [tw, th] = [[1, 1], [1, 2], [2, 2], [4, 4]][size];
    if (x >= 160 || y >= 144 || x <= -tw * 8 || y <= -th * 8) continue;
    const tile = (mem[o + 4] | (mem[o + 5] << 8)) & 0x1ff;
    if (size === 0) r.singles++; else if (tile & 1) r.odd++;
    for (let c = 0; c < tw; c++) {
      const cx = x + c * 8;
      if (cx >= 160 || cx <= -8) continue;
      const rows = size === 0 ? 1 : th / 2;
      for (let k = 0; k < rows; k++) {
        const top = y + k * 16;
        if (top >= 144 || top + 16 <= 0) continue;
        r.objects16++;
        for (let l = Math.max(0, top); l < Math.min(144, top + 16); l++) lines[l]++;
      }
    }
  }
  lines.forEach((n, l) => { if (n > r.line16Max) { r.line16Max = n; r.line16At = l; } });
  return r;
}

/** Tiles by who uses them: background and window cells, sprites; and how many tile slots hold any art at all (what the cartridge loaded). */
export function gbcTileUse(mem) {
  const bg = new Set(), obj = new Set();
  for (const base of [C.BG_MAP, C.WIN_MAP]) for (let i = 0; i < 1024; i++) bg.add((mem[base + i * 2] | (mem[base + i * 2 + 1] << 8)) & 0x1ff);
  if (mem[C.LCDC] & C.LCDC_OBJ) {
    for (let i = 0; i < C.OAM_COUNT; i++) {
      const o = C.OAM + i * 8;
      const x = ((mem[o] | (mem[o + 1] << 8)) << 16) >> 16, y = ((mem[o + 2] | (mem[o + 3] << 8)) << 16) >> 16;
      if (x >= 160 || y >= 144 || x <= -32 || y <= -32) continue;
      const tile = (mem[o + 4] | (mem[o + 5] << 8)) & 0x1ff;
      const n = [1, 2, 4, 16][((mem[o + 6] | (mem[o + 7] << 8)) >> 6) & 3];
      for (let t = 0; t < n; t++) obj.add((tile + t) & 0x1ff);
    }
  }
  let loaded = 0;
  for (let t = 0; t < 512; t++) { for (let k = 0; k < 16; k++) if (mem[C.TILE_RAM + t * 16 + k]) { loaded++; break; } }
  return { bgHigh: [...bg].filter((t) => t >= 256).length, objHigh: [...obj].filter((t) => t >= 256).length, loaded };
}

/**
 * A per-frame collector for the Game Boy checks: call the function it returns after every frame of one scenario.
 * Measures what changes between frames: map cells (the Game Boy can write about 40 cells and 16-24 palette entries in a VBlank with the screen on), palette entries,
 * tile bytes, the cycles of each frame by the value of the game's `state` variable (stateAddr, when the game has one), the audio registers (volume-only changes of a
 * pulse note cannot be made on the Game Boy without restarting it) and the window.
 */
export function gbcCollector(stateAddr) {
  const t = { frames: 0, rows: [], cells: [], pal: [], tileChanges: [], sprMoved: [], byState: new Map(), vol: [0, 0, 0, 0], volLevels: [new Set(), new Set(), new Set(), new Set()], noise: { min: Infinity, max: 0 }, window: { frames: 0, wx: new Set(), wy: new Set() } };
  const forScenario = () => {
    let prevMaps = null, prevPal = null, prevTiles = null, prevAudio = null, prevOam = null;
    return (m) => {
      const mem = m.mem;
      t.frames++;
      const st = stateAddr == null ? 0 : (m.read16(stateAddr) << 16) >> 16;
      let arr = t.byState.get(st); if (!arr) t.byState.set(st, arr = []);
      arr.push(m.lastCycles);
      const maps = mem.slice(C.BG_MAP, C.BG_MAP + 4096);                       // BG_MAP (2 KB) and WIN_MAP (2 KB) are contiguous
      const pal = mem.slice(C.BG_PAL, C.BG_PAL + 128);
      const tiles = mem.slice(C.TILE_RAM, C.TILE_RAM + 8192);
      if (prevMaps) {
        let cells = 0; for (let i = 0; i < 4096; i += 2) if (maps[i] !== prevMaps[i] || maps[i + 1] !== prevMaps[i + 1]) cells++;
        t.cells.push(cells);
        let entries = 0; for (let i = 0; i < 128; i += 2) if (pal[i] !== prevPal[i] || pal[i + 1] !== prevPal[i + 1]) entries++;
        t.pal.push(entries);
        let tc = 0; for (let i = 0; i < 8192; i += 16) { for (let k = 0; k < 16; k++) if (tiles[i + k] !== prevTiles[i + k]) { tc++; break; } }
        t.tileChanges.push(tc);
      }
      // sprites that moved or changed look this frame (each is a sprite() call that does work on the Game Boy: 2,500-3,500 cycles through the runtime)
      const oam = mem.slice(C.OAM, C.OAM + C.OAM_COUNT * 8);
      const row = { cyc: m.lastCycles, moved: 0, vis: 0, cells: 0, pal: 0, tiles: 0 };
      t.rows.push(row);
      if (prevMaps) { row.cells = t.cells[t.cells.length - 1]; row.pal = t.pal[t.pal.length - 1]; row.tiles = t.tileChanges[t.tileChanges.length - 1]; }
      if (mem[C.LCDC] & C.LCDC_OBJ) {
        for (let i = 0; i < C.OAM_COUNT; i++) {                                              // sprites on screen
          const o = C.OAM + i * 8;
          const x = ((mem[o] | (mem[o + 1] << 8)) << 16) >> 16, y = ((mem[o + 2] | (mem[o + 3] << 8)) << 16) >> 16;
          if (x < 160 && y < 144 && x > -32 && y > -32) row.vis++;
        }
      }
      if (prevOam && (mem[C.LCDC] & C.LCDC_OBJ)) {
        let moved = 0;
        for (let i = 0; i < C.OAM_COUNT; i++) {
          const o = i * 8; let same = true;
          for (let k = 0; k < 8; k++) if (oam[o + k] !== prevOam[o + k]) { same = false; break; }
          if (same) continue;
          const x = ((oam[o] | (oam[o + 1] << 8)) << 16) >> 16, y = ((oam[o + 2] | (oam[o + 3] << 8)) << 16) >> 16;
          const px = ((prevOam[o] | (prevOam[o + 1] << 8)) << 16) >> 16, py = ((prevOam[o + 2] | (prevOam[o + 3] << 8)) << 16) >> 16;
          const on = (a, b) => a < 160 && b < 144 && a > -32 && b > -32;                       // changes wholly off screen cost nothing
          if (on(x, y) || on(px, py)) moved++;
        }
        t.sprMoved.push(moved); row.moved = moved;
      }
      prevOam = oam;
      prevMaps = maps; prevPal = pal; prevTiles = tiles;
      // audio: per channel hz (2 bytes), volume, control; a volume-only change of an active pulse note is something the Game Boy cannot do without restarting the note
      const audio = []; for (let ch = 0; ch < 4; ch++) { const a = C.AUDIO + ch * 4; audio.push({ hz: mem[a] | (mem[a + 1] << 8), vol: mem[a + 2] & 15, on: (mem[a + 3] & 0x80) !== 0 }); }
      for (let ch = 0; ch < 4; ch++) {
        const a = audio[ch];
        if (a.on && a.vol > 0) {
          t.volLevels[ch].add(a.vol);
          if (ch === 3) { t.noise.min = Math.min(t.noise.min, a.hz); t.noise.max = Math.max(t.noise.max, a.hz); }
        }
        const p = prevAudio && prevAudio[ch];
        if (p && ch < 2 && a.on && p.on && a.vol > 0 && p.vol > 0 && a.vol !== p.vol && Math.abs(a.hz - p.hz) <= Math.max(2, p.hz * 0.02)) t.vol[ch]++;
      }
      prevAudio = audio;
      if (mem[C.LCDC] & C.LCDC_WIN) { t.window.frames++; t.window.wx.add(mem[C.WX]); t.window.wy.add(mem[C.WY]); }
    };
  };
  return { t, forScenario };
}


/**
 * A calibrated estimate of the Game Boy work per frame from what the VLY-1 run shows: the fixed cost of a frame, the sprites that move or change in it (each is a sprite()
 * call plus the game's own work on that thing) and the palette entries that change (a fade or flash: colour RAM is rewritten from a shadow copy). Cycles per frame:
 *   cycles = base + moved * perSprite + pal * perPalette        (a Game Boy frame is 70,224 cycles; "lines" are 456 cycles, 154 to a frame)
 * Fitted by least squares per frame on STAR RAPTOR's recorded bot run (15,870 game frames, the same input on VLY-1 and on the ROM, the ROM's own line counter as truth):
 *   naive: the first port (runtime sprite() calls, game logic in C):   r = 0.845 per frame, mean error 0% (fitted), p99 590 lines against 740 measured, 97.5% late against 97.3%
 *   tuned: the hand-tuned port (entity lists, assembly hot loops):      r = 0.818 per frame, mean error 0% (fitted), p99 177 against 197, 2.8% late against 5.4%
 * Tested on ECHO (not in the fit; careless play, world 1; the ROM measured mean 55.2 lines, p50 25, p99 373, 4.9% late): naive predicted mean 57.4 (+4%), p50 24, p99 610, 5.9% late.
 * The VLY-1 cycle count of a frame is NOT used: the ratio of Game Boy work to VLY-1 cycles was 3x for ECHO and 20x for STAR RAPTOR, so any fit on it failed on the other game
 * (it over-predicted ECHO by 100%); the counted operations carry across.
 */
export const GBC_COST = {
  naive: { base: 10950, perSprite: 9930, perPalette: 5140 },
  tuned: { base: 16440, perSprite: 2300, perPalette: 4550 },
};
/** Estimated Game Boy frame work, in lines of 154 (456 cycles), for the per-frame rows of gbcCollector: mean, p50, p95, p99, max and the share of frames over one frame. */
export function gbcEstimate(rows, style = 'naive') {
  const k = GBC_COST[style];
  const est = rows.map((r) => (k.base + r.moved * k.perSprite + r.pal * k.perPalette) / 456).sort((a, b) => a - b);
  if (!est.length) return { n: 0, mean: 0, p50: 0, p95: 0, p99: 0, max: 0, late: 0 };
  const at = (f) => est[Math.min(est.length - 1, Math.floor(est.length * f))];
  return { n: est.length, mean: est.reduce((a, b) => a + b, 0) / est.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: est[est.length - 1], late: est.filter((x) => x > 154).length / est.length };
}

const pct = (a, f) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(b.length * f))] : 0; };
/** The per-frame Game Boy checks (what ECHO and STAR RAPTOR showed a plain budget number hides): see docs ref-gameboy. */
function gbcFrameChecks(add, t, gbc, o) {
  const BUDGET = C.CYCLES_PER_FRAME;
  // 1. frame cost by what the game is doing
  const rows = [...t.byState.entries()].map(([st, a]) => ({ st, n: a.length, p50: pct(a, 0.5), p95: pct(a, 0.95), max: Math.max(...a), over15: a.filter((x) => x > 0.15 * BUDGET).length, over30: a.filter((x) => x > 0.3 * BUDGET).length })).sort((a, b) => b.n - a.n);
  const named = o.ram && o.ram.state;
  const line = (r) => `${named ? `state ${r.st}` : 'all frames'}: ${r.n} frames, p50 ${r.p50}, p95 ${r.p95}, worst ${r.max} cycles; over 15% of the budget ${r.over15}x, over 30% ${r.over30}x`;
  const heavy = rows.filter((r) => r.n >= 60 && r.p95 > 0.3 * BUDGET);
  const heavyFew = rows.filter((r) => r.n < 60 && r.over30 > 0);
  if (heavy.length) add('gbc_frame_cost', 'warn', `${heavy.length === 1 ? 'a' : heavy.length} ${named ? 'state' : 'frame mix'} costs more than 30% of the VLY-1 budget on 1 frame in 20 or more: ${heavy.map(line).join('; ')}`, 'The ratio of a Game Boy frame to the VLY-1 share is not constant: 3 times for ECHO (little work a frame), and about 20 times for the shooter STAR RAPTOR (a median VLY-1 frame of 9.6% of the budget took 2 Game Boy frames: many moving sprites, array code). 30% here is more than one Game Boy frame either way. Do less per frame in that state (update only what changed, compute once, fewer sprites moving each frame), or plan to spread it; see also gbc_sprite_updates.');
  else add('gbc_frame_cost', 'pass', `frame cost by ${named ? 'state' : 'the whole run'}: ${rows.slice(0, 4).map(line).join('; ')}${heavyFew.length ? ` (short states over 30%: ${heavyFew.map((r) => `state ${r.st} x${r.over30}`).join(', ')}: screen changes can be drawn with the screen off)` : ''}`);
  // 1b. the calibrated per-frame estimate (see GBC_COST): what a first port and a tuned port would spend, from the sprites that move and the palette entries that change
  if (t.rows && t.rows.length >= 30) {
    const nv = gbcEstimate(t.rows, 'naive'), tu = gbcEstimate(t.rows, 'tuned');
    const f = (e) => `mean ${Math.round(e.mean)} lines of 154, p95 ${Math.round(e.p95)}, worst ${Math.round(e.max)}, ${Math.round(100 * e.late)}% of frames over a frame`;
    const msg = `estimated Game Boy frame work (calibrated on STAR RAPTOR, 15% typical error per frame): a first port with runtime sprite() calls and C logic: ${f(nv)}; a tuned port (entity lists, assembly hot loops): ${f(tu)}`;
    if (nv.p95 > 154) add('gbc_estimate', 'warn', msg, 'A line is 456 cycles and a frame is 154 lines: over 154 the game runs below 60 frames a second. Measured on STAR RAPTOR: the first port ran at 22.7 frames a second and the hand-tuned one (about 20 optimisation steps) at 55.6. Fewer sprites changing per frame, fewer palette changes (flashes and fades), or plan for the tuned port style (see docs ref-gameboy: Making a port fast).');
    else add('gbc_estimate', 'pass', msg);
  }
  // 2. VRAM writes per frame: cells, palette entries, tiles
  const c40 = t.cells.filter((x) => x > 40).length, c200 = t.cells.filter((x) => x > 200).length, cmax = Math.max(0, ...t.cells);
  if (c40 > 0.01 * t.cells.length && c40 >= 5) add('gbc_cells', 'warn', `${c40} frames (${Math.round(100 * c40 / t.cells.length)}%) changed more than 40 map cells (the most: ${cmax}; ${c200} frames over 200): the Game Boy writes about 40 cells in a VBlank with the screen on and the rest wait or need the screen off`, 'Draw big changes with the screen off (a screen change is invisible under a fade), spread a redraw over several frames, or change only the cells that differ. clear_bg() and redrawing a whole HUD every frame are the usual causes.');
  else add('gbc_cells', 'pass', `at most ${cmax} map cells changed in a frame; ${c40} frames changed more than 40 (the Game Boy writes about 40 a VBlank with the screen on)`);
  const p24 = t.pal.filter((x) => x > 24).length, pAny = t.pal.filter((x) => x > 0).length, pmax = Math.max(0, ...t.pal);
  if (p24 > 0) add('gbc_palette', 'warn', `${p24} frames changed more than 24 palette entries (the most: ${pmax}); ${pAny} frames changed any palette: colour RAM can only be written in VBlank, about 16-24 entries a frame`, 'A fade or palette swap of all 64 entries needs 3-4 VBlanks (the port keeps shadow palettes and copies one half a frame, as ECHO and STAR RAPTOR do), or the screen off. Flashes of one or two palettes are fine.');
  else add('gbc_palette', 'pass', `palette changes: ${pAny} frames changed any entry, at most ${pmax} entries in a frame (VBlank holds about 16-24 writes)`);
  const tmax = Math.max(0, ...t.tileChanges), tany = t.tileChanges.filter((x) => x > 0).length;
  if (tany) add('gbc_tile_writes', tmax > 8 ? 'warn' : 'info', `tile art changed in ${tany} frames (up to ${tmax} tiles at once): the Game Boy copies 16 bytes a tile into VRAM only in VBlank or with the screen off, about 4-8 tiles a frame`, 'Animate by choosing different tiles, not by rewriting tile RAM every frame (a loop of load_tiles costs a port its frame).');
  // sprite updates per frame: each sprite that moves or changes is a sprite() call on the Game Boy (a runtime call of 2,500-3,500 cycles, 4-5% of a frame; STAR RAPTOR: 22 a frame = 2.2 frames)
  if (t.sprMoved.length) {
    const sm = pct(t.sprMoved, 0.5), sp95 = pct(t.sprMoved, 0.95), smax = Math.max(...t.sprMoved), est = Math.round(100 * sp95 * 3000 / 70224);
    if (sp95 >= 10) add('gbc_sprite_updates', 'warn', `${sp95} sprites move or change in 1 frame in 20 (typical ${sm}, most ${smax}): through a runtime sprite() call that is about ${est}% of a Game Boy frame on its own`, 'Measured: a call costs 1,100 cycles when nothing changed and 2,500-3,500 when a 16x16 sprite moved. A port should write the objects directly (a fixed slot per sprite site, about 300 cycles), keep still things still, and draw big or slow things as background tiles; fewer, larger moving sprites.');
    else add('gbc_sprite_updates', 'pass', `${sp95} sprites move or change in 1 frame in 20 (typical ${sm}, most ${smax}): about ${est}% of a Game Boy frame through a runtime sprite() call`);
  }
  // 4. sprite shape rules
  if (gbc.odd > 0) add('gbc_sprite_shape', 'warn', `${gbc.odd} sprite(s) taller than 8 pixels start on an odd tile number: a Game Boy 8x16 object ignores bit 0 of its tile, so the art must start on an even tile`, 'Re-order the art so every 8x16, 16x16 and 32x32 sprite starts on an even tile (tile 100, not 101): the port converts multi-tile sprites to column order and aligns them; hand-placed `load_tiles(art, 101, n)` gets it wrong.');
  else add('gbc_sprite_shape', 'pass', 'every sprite taller than 8 pixels starts on an even tile (a Game Boy 8x16 object needs that)');
  if (gbc.singles > 0) add('gbc_singles', 'info', `up to ${gbc.singles} sprites are 8x8: in 8x16 mode (which 16x16 sprites need) each is an 8x16 object with a blank partner tile and counts 16 lines against the 10-a-line limit`);
  if (gbc.line16Max > 10) add('gbc_scanline_16', 'warn', `in 8x16 mode (the mode a port with 16x16 sprites must use) up to ${gbc.line16Max} objects share a scanline (near y=${gbc.line16At}); more than 10 are dropped${gbc.lineMax <= 10 ? ' (8x8 mode alone would manage, but then a 16x16 sprite is 4 objects)' : ''}`, 'Count 8x8 sprites as 16 lines tall. Spread them, give the busy rows to background tiles, or let the port flicker (rotate which objects are drawn); STAR RAPTOR needed that in about 1% of frames.');
  else add('gbc_scanline_16', 'pass', `in 8x16 mode at most ${gbc.line16Max} objects share a scanline (8x8 sprites counted as 16 lines tall)`);
  // 5. tile budget
  if (gbc.loaded > 0) add('gbc_tile_budget', gbc.loaded > 384 ? 'info' : 'pass', `${gbc.loaded} tile slots hold art after loading (one Game Boy video bank holds 384, two 768); ${gbc.objHigh} tiles used by sprites and ${gbc.bgHigh} by the background are numbered 256 or more (they need the second video bank: a bank bit on every cell and object)`);
  // 6. audio
  const ramp = t.vol[0] + t.vol[1];
  if (ramp >= 6) add('gbc_audio_volume', 'warn', `pulse notes change volume while they sound in ${ramp} frames (channel 0: ${t.vol[0]}, channel 1: ${t.vol[1]}): a Game Boy pulse channel cannot change its volume without restarting the note`, 'Use a hardware envelope (start volume and a decay step) for plucks and decays; a note that must fade by hand restarts every step and clicks. tone() each frame with a falling volume is the usual cause.');
  else add('gbc_audio_volume', 'pass', `pulse notes did not change volume while sounding (${ramp} frames): they map to the Game Boy channels`);
  const lv = t.volLevels[2].size;
  if (lv > 4) add('gbc_audio_triangle', 'warn', `the triangle channel uses ${lv} different volumes (${[...t.volLevels[2]].sort((a, b) => a - b).join(',')}): the Game Boy wave channel has 4 levels (off, 25%, 50%, 100%)`, 'Use at most three audible levels on the triangle voice; the port rounds the rest.');
  if (t.noise.max > 0) add('gbc_audio_noise', 'info', `noise ranges from ${t.noise.min} to ${t.noise.max} Hz: the Game Boy noise pitch moves in octave steps (about 1 Hz to 1 MHz of LFSR clock)`);
  // 7. window
  if (t.window.frames > 0) add('gbc_window', 'info', `the window layer is on in ${t.window.frames} frames at WX ${[...t.window.wx].join('/')} WY ${[...t.window.wy].join('/')}: on the Game Boy WX is x + 7 (x = 0 means 7), the window takes the rest of the screen below WY and to the right of WX, and a port needs a second 32x32 map and its own tiles`);
}

/**
 * @param {Uint8Array} rom
 * @param {{frames?: number, seed?: number}} [o] frames: how long the careless player plays (default 7200 = 2 minutes)
 */
/** How many frames an input script covers: its last frame plus a little. */
export function inputLength(text) {
  let end = 0;
  for (const m of String(text).matchAll(/@\s*(\d+)(?:\s*-\s*(\d+))?/g)) end = Math.max(end, Number(m[2] ?? m[1]));
  return Math.min(54000, end + 120);
}

export function checkCartridge(rom, o = {}) {
  const frames = o.frames ?? 7200;
  const checks = [];
  const add = (id, status, message, hint) => checks.push({ id, status, message, ...(hint ? { hint } : {}) });

  const gcol = o.gbc ? gbcCollector(o.ram && o.ram.state ? o.ram.state.addr : null) : null;      // per-frame Game Boy measurements (only with --target gbc)
  const gframe = (key) => { const f = gcol && gcol.forScenario(); return f ? (_, m) => f(m) : undefined; };
  // scenario 1: nobody touches anything (the title screen)
  const idle = runCartridge(rom, { frames: 600, input: '', audio: true, onFrame: gframe('idle') });
  // scenario 2: START, then A, then nothing
  const started = runCartridge(rom, { frames: 300, input: 'START@30,A@120', audio: false, onFrame: gframe('started') });
  // scenario 3: the careless player, sampled
  const seed = o.seed ?? 12345;
  const monkey = monkeyInput(seed);
  const hashes = new Set(), screens = new Set();
  const notes = new Set();
  const clips = new Set(); const edges = new Set();
  let maxSprites = 0, maxBlank = 0, maxOverBudget = 0;
  const gbc = { objects: 0, lineMax: 0, lineAt: 0, mode: 16, tiles: 0, ch: [false, false, false, false], odd: 0, singles: 0, line16Max: 0, line16At: 0, bgHigh: 0, objHigh: 0, loaded: 0 };   // only read when o.gbc
  const heavyFrames = [];
  let shrill = 0, voiced = 0;
  const listen = (m) => {                                   // tonal channels 0-2: is anything audible, and is it above 1.4 kHz?
    let any = false, high = false;
    for (let ch = 0; ch < 3; ch++) {
      const a = C.AUDIO + ch * 4;
      if ((m.mem[a + 3] & 0x80) && m.mem[a + 2] >= 3) { any = true; if (m.read16(a) > 1400) high = true; }
    }
    if (o.gbc) for (let ch = 0; ch < 4; ch++) { const a = C.AUDIO + ch * 4; if ((m.mem[a + 3] & 0x80) && m.mem[a + 2] >= 3) gbc.ch[ch] = true; }
    if (any) voiced++;
    if (high) shrill++;
  };
  const gbcSample = (m, withTiles) => {
    if (!o.gbc) return;
    const g = gbcObjects(m.mem);
    if (g.objects > gbc.objects) { gbc.objects = g.objects; gbc.mode = g.mode; }
    if (g.lineMax > gbc.lineMax) { gbc.lineMax = g.lineMax; gbc.lineAt = g.lineAt; }
    if (withTiles) {
      gbc.tiles = Math.max(gbc.tiles, tilesInUse(m.mem));
      const u = gbcTileUse(m.mem); gbc.bgHigh = Math.max(gbc.bgHigh, u.bgHigh); gbc.objHigh = Math.max(gbc.objHigh, u.objHigh); gbc.loaded = Math.max(gbc.loaded, u.loaded);
    }
    const sh = gbcShapes(m.mem);
    gbc.odd = Math.max(gbc.odd, sh.odd); gbc.singles = Math.max(gbc.singles, sh.singles);
    if (sh.line16Max > gbc.line16Max) { gbc.line16Max = sh.line16Max; gbc.line16At = sh.line16At; }
  };
  const gRun = gframe('careless');
  const run = runCartridge(rom, {
    frames, input: monkey, audio: true,
    onFrame: (f, m) => {
      if (gRun) gRun(f, m);
      listen(m);
      if (f % 5 === 0) gbcSample(m, f % 15 === 0);
      if (f % 15 !== 0) return;
      hashes.add(toHex(m.frameHash()));
      const st = screenText(m.mem, { sprites: true });
      screens.add(st.text);
      for (const n of st.notes) if (notes.size < 5) notes.add(n);
      for (const n of clippedText(m.mem)) if (clips.size < 5) clips.add(n);
      for (const n of edgeText(m.mem)) if (edges.size < 6) edges.add(n);
      const sp = spriteStats(m.mem);
      maxSprites = Math.max(maxSprites, sp.onScreen); maxBlank = Math.max(maxBlank, sp.blank);
    },
  });

  // scenario 4 (optional): a recorded path, such as a bot's winning run, so late-game screens are checked too
  let script = null;
  if (o.script) {
    const gScript = gframe('script');
    script = runCartridge(rom, {
      frames: inputLength(o.script), input: o.script, audio: true, save: o.save || null,
      onFrame: (f, m) => {
        if (gScript) gScript(f, m);
        listen(m);
        if (f % 5 === 0) gbcSample(m, f % 15 === 0);
        if (f % 15 !== 0) return;
        const st = screenText(m.mem, { sprites: true });
        screens.add(st.text);
        for (const n of st.notes) if (notes.size < 5) notes.add(n);
        for (const n of clippedText(m.mem)) if (clips.size < 5) clips.add(n);
      for (const n of edgeText(m.mem)) if (edges.size < 6) edges.add(n);
        const sp = spriteStats(m.mem);
        maxSprites = Math.max(maxSprites, sp.onScreen); maxBlank = Math.max(maxBlank, sp.blank);
      },
    });
  }

  // faults
  const faultOf = (r, careless) => Object.entries(r.faults).filter(([, n]) => n > 0).map(([k, n]) => `${k} x${n} (first at frame ${r.firstFault[k]}${careless ? `, while the careless player held ${maskName(describeMonkey(seed, r.firstFault[k] + 1).first.get(r.firstFault[k]) || 0)}` : ''})`);
  const faults = [...faultOf(idle), ...faultOf(started), ...faultOf(run, true), ...(script ? faultOf(script) : [])];
  let snapshot = null;
  if (faults.length) {
    // the earliest fault over all the scenarios: replay that scenario up to it and say what the game was doing
    const scenarios = [['the idle title', idle, '', null], ['START then A', started, 'START@30,A@120', null], ['the careless run', run, monkey, monkeyScript(seed, frames)], ...(script ? [['your recorded path', script, o.script, o.script]] : [])];
    const first = scenarios.map(([name, r, input, text]) => ({ name, input, text, f: firstFaultOf(r) })).filter((x) => x.f).sort((a, b) => a.f.frame - b.f.frame)[0];
    if (first) {
      try {
        snapshot = faultSnapshot(rom, { kind: first.f.kind, frame: first.f.frame, input: first.input, save: first.name === 'your recorded path' ? o.save || null : null, symbols: o.symbols, ram: o.ram, watch: o.watch });
        if (snapshot) { snapshot.scenario = first.name; snapshot.inputText = first.text ?? first.input; }
      } catch { /* the explanation is extra: never fail the check for it */ }
    }
  }
  if (faults.length) add('faults', 'fail', `the machine reported faults: ${[...new Set(faults)].join('; ')}`, snapshot
    ? `${formatSnapshot(snapshot)}\n        (found in ${snapshot.scenario}; the picture and the exact input are saved in build/ as check-fault.png and check-fault.input.\n        Replay it: vly run <your game> --input-file build/check-fault.input --frames ${snapshot.frame + 1} --screenshot s.png --watch <variables>)`
    : 'Division by zero, writing to read-only memory, an illegal instruction or running past the cycle budget. Replay the careless run with `vly check --save-input trace.input`, then `vly run build/x.vlc --input-file trace.input --frames <first frame + 1> --screenshot fault.png --watch <variables>`; or use vly run --trace.');
  else add('faults', 'pass', `no faults in ${600 + 300 + frames + (script ? script.frames : 0)} frames of play (idle, START, ${Math.round(frames / 60)} s of careless input${script ? `, and your recorded path of ${Math.round(script.frames / 60)} s` : ''})`);

  // budget
  const worst = Math.max(idle.cycles.max, started.cycles.max, run.cycles.max, script ? script.cycles.max : 0);
  const worstRun = [['the idle title', idle], ['START then A', started], ['the careless run', run], ['your recorded path', script]].filter(([, r]) => r).sort((a, b) => b[1].cycles.max - a[1].cycles.max)[0];
  const where = ` (frame ${worstRun[1].worstFrames[0].frame} of ${worstRun[0]}; replay it: vly run build/x.vlc --worst 5${worstRun[0] === 'your recorded path' ? ' --input-file <your path>' : ''})`;
  const initCycles = Math.max(idle.init.cycles, 0);
  if (idle.init.overran) add('init', 'fail', `init() ran out of its ${idle.init.budget}-cycle budget and was cut off`, 'Spread the setup over several frames (a loading state), or draw less in init().');
  else if (initCycles > 0.6 * idle.init.budget) add('init', 'warn', `init() uses ${initCycles} of ${idle.init.budget} cycles`, 'Close to the limit: it will not survive adding more content.');
  else add('init', 'pass', `init() uses ${initCycles} of ${idle.init.budget} cycles`);
  if (worst > 110000) add('budget', 'fail', `the worst frame uses ${worst} of ${C.CYCLES_PER_FRAME} cycles${where}`, 'It will drop frames. Run with profile on and fix the top function: compute things once per frame, use tiles instead of many sprites, spread work across frames.');
  else if (worst > 80000) add('budget', 'warn', `the worst frame uses ${worst} of ${C.CYCLES_PER_FRAME} cycles${where} (average ${run.cycles.avg})`, 'Little headroom. Find the function with `vly run build/x.vlc --worst 5 [--input-file path]` and fix it before adding anything.');
  else add('budget', 'pass', `the worst frame uses ${worst} of ${C.CYCLES_PER_FRAME} cycles (average ${run.cycles.avg})`);

  // alive
  if (hashes.size <= 2) add('alive', 'fail', `the picture hardly changed in ${Math.round(frames / 60)} seconds of play (${hashes.size} different screens)`, 'The game may be frozen, stuck on a menu that needs a button the test did not press, or crashed into an infinite loop of waiting. Run it with START and A at the title and watch the state variable.');
  else add('alive', 'pass', `the picture changed ${hashes.size} times when sampled (it is not frozen)`);

  // start responds
  if (idle.frameHash === started.frameHash && idle.stateHash === started.stateHash) {
    add('start', 'warn', 'pressing START (then A) on the title changed nothing', 'Players press START or A on a title screen. Make START (and A) begin the game, and show "PRESS START".');
  } else add('start', 'pass', 'pressing START on the title makes something happen');

  // sound
  const ti = audibility(idle.audio, 600), pl = audibility(run.audio, frames);
  const mk = describeMonkey(seed, frames);
  const pressedNote = ` (the careless player pressed START at frames ${framesList(mk.START)} and SELECT at frames ${framesList(mk.SELECT)}: if one of them mutes or pauses, that is the reason; replay it with --save-input)`;
  if (ti.seconds < 1) add('title_sound', 'warn', `the title screen is nearly silent (${ti.seconds.toFixed(1)} s of 10 s audible)`, 'Start the title music in init(), and call music_update() every frame.');
  else add('title_sound', 'pass', `the title screen has sound (${ti.seconds.toFixed(1)} of 10 s)`);
  if (pl.seconds < 0.3 * pl.of) add('play_sound', 'warn', `only ${pl.seconds.toFixed(0)} of ${pl.of.toFixed(0)} seconds of play had any sound${pressedNote}`, 'Add music that plays during the game and a distinct effect for every event (jump, hit, pickup, fail). If a button toggles sound or pauses, lower the volume instead of muting, or make the toggle hard to hit by accident.');
  else add('play_sound', 'pass', `sound is audible for ${pl.seconds.toFixed(0)} of ${pl.of.toFixed(0)} seconds of play`);
  if (Math.max(ti.peak, pl.peak) > 0.6) add('loud', 'warn', `the sound peaks at ${Math.max(ti.peak, pl.peak).toFixed(2)} of full scale`, 'Loud on a small speaker. Lower master_volume() or the channel volumes (music 5-8, effects 9-13).');

  if (shrill >= 180 && shrill > 0.25 * voiced) add('shrill', 'warn', `tones above 1.4 kHz sound for ${(shrill / 60).toFixed(0)} s (${Math.round(100 * shrill / voiced)}% of the time anything is audible)`, 'Shrill on a tiny speaker, and painful when it repeats (a gun, a tick). Keep repeating effects below 800 Hz, volume 3 to 5, 2 to 3 frames; save high pitches for one-off sparkles.');

  // sprites
  if (maxSprites >= 56) add('sprites', 'warn', `up to ${maxSprites} of 64 sprites are on screen at once`, 'Near the hardware limit; use fewer, larger sprites or background tiles for scenery.');
  else add('sprites', 'pass', `at most ${maxSprites} of 64 sprites are on screen`);
  if (maxBlank > 0) add('blank_sprites', 'warn', `${maxBlank} sprite(s) on screen use a blank tile (they draw nothing)`, 'A sprite with an empty tile is usually a wrong tile index or art that was never loaded (load_tiles) at that position.');

  // Game Boy Color target (opt in with --target gbc): what a port would run into. The cartridge itself still runs only on VLY-1.
  if (o.gbc) {
    add('gbc', 'info', 'Game Boy Color target: checking the limits a port to a Game Boy Color cartridge has to meet (docs: hardware, "Porting to the Game Boy Color"). These are measured on the VLY-1 run; the port itself is a rewrite of the game code, not a conversion of the cartridge');
    const shape = gbc.mode === 16 ? '8x16 objects' : '8x8 objects';
    if (gbc.objects > 40) add('gbc_sprites', 'fail', `up to ${gbc.objects} Game Boy objects are needed at once (${shape}; a 16x16 sprite is 2 objects, a 32x32 sprite is 8); the Game Boy has 40`, 'Use fewer sprites, build big things from background tiles, or hide what is not needed (a 32x32 sprite costs 8 objects: a boss made of background tiles costs none).');
    else if (gbc.objects > 32) add('gbc_sprites', 'warn', `up to ${gbc.objects} of the Game Boy's 40 objects are needed at once (${shape})`, 'Close to the limit; leave room for effects and a second player.');
    else add('gbc_sprites', 'pass', `at most ${gbc.objects} of the Game Boy's 40 objects are needed at once (${shape})`);
    if (gbc.lineMax > 10) add('gbc_scanline', 'warn', `up to ${gbc.lineMax} objects share one scanline (near y=${gbc.lineAt}); the Game Boy draws at most 10 and drops the rest`, 'Spread things out vertically, make wide sprites narrower, or rotate which sprites are drawn each frame (flicker is the classic answer).');
    else add('gbc_scanline', 'pass', `at most ${gbc.lineMax} objects share a scanline (the Game Boy draws 10)`);
    add('gbc_tiles', gbc.tiles > 384 ? 'info' : 'pass', gbc.tiles > 384 ? `${gbc.tiles} distinct tiles are on screen at once: more than one video bank (384) holds, so a port needs both banks and a bank bit on each cell (768 in all)` : `${gbc.tiles} distinct tiles are on screen at once (one Game Boy video bank holds 384)`);
    const wb = o.ram ? Math.max(0, ...Object.values(o.ram).map((r) => (r.addr || 0) + (r.bytes || 0))) - C.WRAM : null;
    if (wb == null || !isFinite(wb)) add('gbc_ram', 'info', 'work RAM use was not measured (check the source or project, not a bare cartridge); the Game Boy Color has 8 KB without bank switching and 32 KB with it');
    else if (wb > 8192) add('gbc_ram', 'warn', `variables use ${wb} bytes of work RAM: more than the 8 KB a Game Boy Color reaches without switching RAM banks (32 KB in all, plus the stack)`, 'Fine if the port switches banks, but it complicates the code; shrink big arrays or keep level data in ROM.');
    else add('gbc_ram', 'pass', `variables use ${wb} bytes of work RAM (a Game Boy Color reaches 8 KB without bank switching)`);
    const budgetShare = Math.round(100 * worst / C.CYCLES_PER_FRAME);
    if (worst > 36000) add('gbc_budget', 'warn', `the worst frame uses ${worst} of ${C.CYCLES_PER_FRAME} VLY-1 cycles (${budgetShare}%); a Game Boy has about 70,000 clock cycles a frame, and one VLY-1 16-bit operation takes several of its instructions`, 'Measured on one port (ECHO): a Game Boy frame costs 2.5 to 4 times the VLY-1 share once optimised (13 times for a plain translation), so a VLY-1 frame near 30% fills a whole Game Boy frame and the port must spread that work over several frames. Profile with `vly run --worst 5`, then do less per frame (update only what changed, compute things once).');
    else add('gbc_budget', 'pass', `the worst frame uses ${worst} of ${C.CYCLES_PER_FRAME} VLY-1 cycles (${budgetShare}%): comfortable for a Game Boy port (calibrated on one port, ECHO: a Game Boy frame costs 2.5 to 4 times this share)`);
    const notes = [];
    if (gbc.ch[2]) notes.push('the triangle channel becomes the Game Boy wave channel (a 32-step triangle works, but it has only four volume levels: off, 25%, 50%, 100%)');
    if (gbc.ch[3]) notes.push('the noise channel becomes the Game Boy LFSR noise (the sound differs: choose drum hits by ear)');
    notes.push('the two pulse channels map directly (the Game Boy offers duty 12.5, 25, 50 and 75%)');
    add('gbc_audio', 'info', notes.join('; '));
    gbcFrameChecks(add, gcol.t, gbc, o);
    const kb = Math.ceil(rom.length / 1024);
    add('gbc_rom', 'info', `the cartridge is ${kb} KB: ${rom.length <= 32768 ? 'fits an unbanked 32 KB Game Boy ROM' : 'a Game Boy cart needs a banked memory controller (MBC5 holds up to 8 MB)'}; the 1 KB save fits its save RAM`);
  }

  // text covered
  if (notes.size) add('overlap', 'warn', `sprites cover text: ${[...notes].join('; ')}`, 'Keep gameplay out of the HUD zone; put the HUD in the window layer; move the sprite or the text.');
  else add('overlap', 'pass', 'no sprite covered text in the sampled frames');

  // text cut by the screen edge (a scrolled background that carries a status line, a label placed too far right or down)
  if (clips.size) add('text_clip', 'warn', `text is cut off by the screen edge: ${[...clips].join('; ')}`, 'The background scroll moves every row of the map, status text included. Draw the HUD in the window layer, or move the text by the scroll amount, or do not scroll a screen that has text; keep text 8 px inside every edge. (See `vly docs ref-readability`, section 6.)');
  else add('text_clip', 'pass', 'no text was cut by the screen edge in the sampled frames');
  if (edges.size && !clips.size) add('text_margin', 'info', `text with no margin, touching the screen edge: ${[...edges].join('; ')}`, 'Letters that touch the edge look cramped and are the first thing a rounded phone screen or a bezel hides. Leave one blank cell (8 px) inside every edge for text, or draw a bar or frame behind it (see `vly docs ref-readability`).');

  // variety
  if (screens.size < 4) add('variety', 'warn', `the sampled play showed only ${screens.size} distinct screens of tile layout`, 'Real depth shows up as more places and states: stages, menus, game over, win. The careless player may simply not reach them; script a full run with input to be sure, and see the design playbook (depth targets).');
  else add('variety', 'pass', `${screens.size} distinct tile layouts were seen (title, play, other screens)`);

  // saves
  if (run.saves.length === 0 && idle.saves.length === 0 && started.saves.length === 0 && !(script && script.saves.length)) add('save', 'info', 'the game never asked to save in the sampled play', 'If it has progress, a high score or unlocks, save them with save_set / save_seal / save_commit (1 KB).');
  else {
    const commits = run.saves.length + (script ? script.saves.length : 0), minutes = (frames + (script ? script.frames : 0)) / 3600;
    if (commits > 4 && commits / minutes > 3) add('save_rate', 'warn', `the game wrote its save ${commits} times in ${minutes.toFixed(0)} minutes of play (${(commits / minutes).toFixed(1)} a minute)`, 'Flash wears out (about 100,000 writes per sector). Save at milestones (a level won, a pet fed, leaving a menu), and at most about once a minute, never on a timer every few seconds.');
    add('save', 'pass', 'the game saves');
  }

  // project gates (the CLI passes these when it can see the project folder)
  if (o.originality) { const v = o.originality; add('originality', v.status, v.status === 'pass' ? `it is its own game (the closest reference, ${v.top ? v.top.name : 'none'}, shares ${v.top ? Math.round(100 * Math.max(v.top.code, v.top.art)) : 0}%)` : v.message, v.hint); }
  if (o.libraryTunes && o.libraryTunes.length) add('music', 'info', `the game plays ${o.libraryTunes.length === 1 ? 'a library tune' : o.libraryTunes.length + ' library tunes'} with the notes unchanged (${o.libraryTunes.slice(0, 4).join(', ')}${o.libraryTunes.length > 4 ? ', ...' : ''}); that is fine as a starting point, but other games can start from the same tune`, 'Make it yours: transpose it, change the tempo, cut it to the best phrase, give it your own lead timbre and a drum part, add a motif of your own, and credit the composer in your store listing (`vly docs ref-classics`, section 5).');
  if (o.stockTunes) add('music', 'warn', 'the game plays one of the five stock loops from std/tunes (TUNE_TITLE, TUNE_ADVENTURE, TUNE_ACTION, TUNE_BOSS, TUNE_SPACE); every other game that does sounds the same', 'Start from a ready-made public-domain melody (`vly tune --scene <word>`, guide `vly docs ref-classics`) or compose your own with std/music (`vly docs ref-music`, "Where your music comes from"). The stock loops are placeholders for early builds.');
  if (o.brief) {
    if (!o.brief.present) add('brief', 'warn', 'there is no DESIGN.md: the design brief and content plan were never written down', 'Before building, write DESIGN.md in the project folder: the game in one sentence, the controls, the screens, and a content table (one row per stage or level: theme, new mechanic or enemy, boss or set-piece, music). Show it to the person. See "Depth and length" in `vly docs design`.');
    else if (o.brief.chars < 600) add('brief', 'warn', `DESIGN.md is only ${o.brief.chars} characters`, 'A brief that fits in a tweet is not a plan. Add the content table (one row per stage or level) and what makes this game different from the template or sample game nearest to it.');
    else add('brief', 'pass', 'DESIGN.md exists');
    if (o.brief.checklist && o.brief.checklist.length) add('plan', 'info', `your own plan promises ${o.brief.checklist.length} things (nothing here can verify them):\n          ${o.brief.checklist.map((x) => `[ ] ${x}`).join('\n          ')}`, 'In your final message to the person, go through this list: done, partly done or not done, with the evidence (a test, a recorded run, a screenshot). If you fell short, say so.');
  }
  if (!script) add('path', 'info', 'no recorded path was checked, so the late game (later stages, bosses, the ending) was not looked at', 'Record a winning run with a bot (`vly docs workflow`) and run `vly check --input-file tests/win.input`.');

  for (const c of checks) if ((o.ignore || []).includes(c.id) && (c.status === 'warn' || c.status === 'fail')) { c.message += ' (ignored: you said this does not apply to this run)'; c.status = 'info'; delete c.hint; }
  const verdict = checks.some((c) => c.status === 'fail') ? 'fail' : checks.some((c) => c.status === 'warn') ? 'warn' : 'pass';
  return {
    ok: verdict !== 'fail', verdict,
    summary: `${checks.filter((c) => c.status === 'pass').length} passed, ${checks.filter((c) => c.status === 'warn').length} warnings, ${checks.filter((c) => c.status === 'fail').length} failed`,
    checks,
    ...(snapshot ? { snapshot } : {}),
    stats: { frames, monkey_seed: seed, worst_frame_cycles: worst, avg_frame_cycles: run.cycles.avg, distinct_screens: screens.size, distinct_pictures: hashes.size, max_sprites: maxSprites },
  };
}
