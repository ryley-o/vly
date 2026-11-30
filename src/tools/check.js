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

  // scenario 1: nobody touches anything (the title screen)
  const idle = runCartridge(rom, { frames: 600, input: '', audio: true });
  // scenario 2: START, then A, then nothing
  const started = runCartridge(rom, { frames: 300, input: 'START@30,A@120', audio: false });
  // scenario 3: the careless player, sampled
  const seed = o.seed ?? 12345;
  const monkey = monkeyInput(seed);
  const hashes = new Set(), screens = new Set();
  const notes = new Set();
  const clips = new Set(); const edges = new Set();
  let maxSprites = 0, maxBlank = 0, maxOverBudget = 0;
  const gbc = { objects: 0, lineMax: 0, lineAt: 0, mode: 16, tiles: 0, ch: [false, false, false, false] };   // only read when o.gbc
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
    if (withTiles) gbc.tiles = Math.max(gbc.tiles, tilesInUse(m.mem));
  };
  const run = runCartridge(rom, {
    frames, input: monkey, audio: true,
    onFrame: (f, m) => {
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
    script = runCartridge(rom, {
      frames: inputLength(o.script), input: o.script, audio: true, save: o.save || null,
      onFrame: (f, m) => {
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
