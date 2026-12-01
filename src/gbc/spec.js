// A Game Boy test spec made from the game's own vly.json tests: the same recorded inputs and variable expectations, run on the ROM in clock mode (input counted in game frames).
// Tests that only look at a picture hash, the cycle count or save requests cannot run on a ROM and are left out (and counted).
import path from 'node:path';

export function specFromProject(cfg, dir, rom, map) {
  const tests = []; let skipped = 0;
  for (const t of cfg.tests || []) {
    const ex = t.expect || {};
    const words = ex.words || {}, bytes = ex.bytes || {};
    if (!Object.keys(words).length && !Object.keys(bytes).length) { skipped++; continue; }
    if (t.save) { skipped++; continue; }
    const o = { name: t.name, frames: t.frames ?? 60, expect: { ...(Object.keys(words).length ? { words } : {}), ...(Object.keys(bytes).length ? { bytes } : {}) } };
    if (t.input) o.input = t.input;
    if (t.inputFile) o.inputFile = path.resolve(dir, t.inputFile);
    if (t.set && Object.keys(t.set).length) o.set = t.set;
    tests.push(o);
  }
  return { spec: { target: 'gbc', gbc: { rom, map, clock: true, boot: 260 }, tests }, skipped };
}
