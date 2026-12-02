// vly check --profile portable: the limits of the VLY portable profile (docs portable), enforced on the VLY-1 run.
// It reuses the Game Boy Color measurements of `vly check --target gbc` (objects, objects per line, map / palette / tile writes per frame, frame cost against the port estimate,
// work RAM) and makes them hard failures with the profile's numbers, then adds what only the source shows: constructs the profile forbids, with file:line.
// No SDCC and no emulator: the estimate comes from the VLY-1 trace. `vly build --target gbc` is still the real check.

/** The limits, in one place (docs portable has the same table). */
// measured: the same game on the VLY-1 trace estimate (a hand-tuned port's model) and on the ROM built from the profile's primitives (NOVA SWEEP: 61 lines estimated, 161 measured)
export const ROM_OVER_TUNED = 2.6;
export const PROFILE = {
  objects: 40, perLine: 10, cellsPerFrame: 40, paletteEntriesPerFrame: 24, tileWritesPerFrame: 0, ramBytes: 7600, vlyFrameBudget: 120000, gbcFrameBudget: 70224, portCost: 3,
};

const HARD = new Set(['gbc_scanline', 'gbc_scanline_16', 'gbc_cells', 'gbc_palette', 'gbc_tile_writes', 'gbc_compiler_ram', 'gbc_ram', 'gbc_sprite_shape', ]);

/** Rewrite the checks of `r` (result of checkCartridge with gbc: true) for the portable profile; `analysis` is analyzeGbc(source) or null (cartridge given). */
export function portRating(tunedMean, tunedP95) {
  const compiled = Math.round(tunedMean * ROM_OVER_TUNED);
  const fps = (lines) => Math.round(600 / Math.max(1, Math.ceil(lines / 154))) / 10;
  if (compiled <= 154) return { rating: 'easy', compiled_fps: 60, hand_fps: 60, text: 'easy: the compiled ROM (vly build --target gbc) should hold 60 frames a second; ship it' };
  if (tunedP95 <= 154) return { rating: 'moderate', compiled_fps: fps(compiled), hand_fps: 60, text: `moderate: the compiled ROM should run at about ${fps(compiled)} frames a second; a hand port (docs porting-gbc) could reach 60` };
  return { rating: 'hard', compiled_fps: fps(compiled), hand_fps: fps(tunedP95), text: `hard: even a hand-tuned port would miss 60 frames a second in 1 frame in 20 (p95 ${tunedP95} lines); the compiled ROM about ${fps(compiled)}: expect a 30-45 frames a second port unless the per-frame work is cut` };
}

/** opts.aware: the project says "targets": ["vly1", "gbc"] (docs porting-gbc): every limit is a failure except the frame rate, which is only a warning with an estimate and a port-difficulty rating. */
export function portableProfile(r, analysis, opts = {}) {
  const out = [];
  for (const c of r.checks) {
    if (c.id === 'gbc_estimate') {
      const m = /a tuned port[^:]*: mean (\d+) lines of 154, p95 (\d+), worst (\d+)/.exec(c.message);
      if (!m) { out.push({ ...c, id: 'portable_estimate' }); continue; }
      const mean = +m[1], p95 = +m[2], rom = Math.round(mean * ROM_OVER_TUNED);
      const text = `estimated Game Boy frame work of a hand-tuned port: mean ${mean} lines of 154, p95 ${p95}, worst ${m[3]}; the ROM built from the profile's primitives measured ${ROM_OVER_TUNED}x that on NOVA SWEEP, so expect about ${rom} lines a frame here`;
      if (opts.aware) {
        const rt = portRating(mean, p95);
        out.push({ id: 'portable_estimate', status: rt.rating === 'easy' ? 'pass' : 'warn', rating: rt.rating, message: `${text}. Port difficulty ${rt.text}`, hint: rt.rating === 'easy' ? undefined : 'Only a warning: a game below 60 frames a second is still a valid Game Boy port. Measure the real ROM with `vly port perf`.' });
        continue;
      }
      if (p95 > 154) out.push({ id: 'portable_estimate', status: 'fail', message: `profile limit exceeded: ${text}: even a hand-tuned port would miss 60 frames a second in 1 frame in 20`, hint: 'Do less per frame: fewer things moving, update only what changed, spread the work over several frames (docs portable: the budget rules).' });
      else if (rom > 154) out.push({ id: 'portable_estimate', status: 'info', message: `${text}: the game will run in the 30-45 frames a second class on the ROM, not at 60` });
      else out.push({ id: 'portable_estimate', status: 'pass', message: text });
      continue;
    }
    if (c.id.startsWith('gbc_') && c.status === 'warn' && HARD.has(c.id)) out.push({ ...c, id: c.id.replace(/^gbc_/, 'portable_'), status: 'fail', message: `profile limit exceeded: ${c.message}` });
    else if (c.id === 'gbc_tile_writes') out.push({ ...c, id: 'portable_tile_writes', status: 'fail', message: `the profile allows no tile-RAM writes at runtime: ${c.message}`, hint: 'Load all art with load_tiles() in init() and animate by choosing different tiles.' });
    else out.push(c.id.startsWith('gbc_') ? { ...c, id: c.id.replace(/^gbc_/, 'portable_') } : c);
  }
  const add = (id, status, message, hint) => out.push({ id, status, message, ...(hint ? { hint } : {}) });
  if (analysis) {
    if (!analysis.ok) add('portable_forbidden', 'fail', `the Game Boy compiler refuses: ${analysis.errors.slice(0, 3).map((e) => e.message.split('\n')[0]).join(' | ')}`, 'Rewrite the construct it names (asm, halt, a partial load_tiles are refused).');
    else {
      const mine = (n) => !/^(<std>|std\/)/.test(n.file);
      const writes = analysis.notes.filter((n) => mine(n) && /^(poke|copy|fill)/.test(n.what));
      const reads = analysis.notes.filter((n) => mine(n) && /^peek/.test(n.what));
      if (writes.length) add('portable_forbidden', 'fail', `${writes.length} memory write${writes.length > 1 ? 's' : ''} through a computed address (the profile forbids them; the ROM goes through a slow generic decoder): ${writes.slice(0, 5).map((n) => `${n.file}:${n.line}`).join(', ')}`, 'Use the call that exists (set_cell, fill_cells, sprite, tone, put_text, bg_pal) or a constant region base plus an offset (BG_MAP + n).');
      else add('portable_forbidden', 'pass', 'no raw memory write through a computed address in the game source');
      if (reads.length) add('portable_computed_reads', 'info', `${reads.length} memory read${reads.length > 1 ? 's' : ''} through a computed address (fine for strings and tables in ROM, slow elsewhere): ${reads.slice(0, 5).map((n) => `${n.file}:${n.line}`).join(', ')}`);
      const ram = analysis.ramEstimate;
      add('portable_variables', ram > PROFILE.ramBytes ? 'fail' : 'pass', `work RAM on the Game Boy: about ${ram} of 8,160 bytes (${analysis.ramVariables} B of your variables); the profile keeps it under ${PROFILE.ramBytes}`, ram > PROFILE.ramBytes ? 'Use byte arrays (byte x[n]) where values fit 0-255, fewer or smaller arrays.' : undefined);
    }
  }
  r.checks = out;
  const failed = out.filter((c) => c.status === 'fail').length;
  const warned = out.filter((c) => c.status === 'warn').length;
  r.verdict = failed ? 'fail' : warned ? 'warn' : 'pass'; r.ok = !failed;
  r.summary = `${failed} failed, ${warned} warnings (portable profile)`;
  return r;
}
