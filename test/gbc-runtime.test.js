// The Game Boy Color runtime (runtime/gbc): build its self-test game with SDCC and run the game's own tests on the ROM in PyBoy. Skipped when SDCC or PyBoy is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gbcUnavailable } from '../src/tools/gbctest.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => !spawnSync(cmd, ['--version'], { encoding: 'utf8' }).error;
const missing = !have('sdcc') ? 'SDCC is not installed' : !have('sdasgb') ? 'sdasgb is not installed' : !have('makebin') ? 'makebin is not installed' : gbcUnavailable({});

test('runtime/gbc: the self-test game builds and its tests pass on the ROM (sprite allocator, cells, text, save, banked reads, palettes, input)', { skip: missing || false, timeout: 300000 }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'vly-vgb-'));
  try {
    const b = spawnSync('bash', [path.join(ROOT, 'runtime/gbc/build.sh'), out, 'selftest', path.join(ROOT, 'runtime/gbc/test/selftest.c')], { encoding: 'utf8', env: { ...process.env, VGB_TITLE: 'SELFTEST' } });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    const r = spawnSync('node', [path.join(ROOT, 'cli/vly.js'), 'test', '--target', 'gbc', path.join(ROOT, 'runtime/gbc/test'), '--rom', path.join(out, 'selftest.gb'), '--map', path.join(out, 'selftest.map'), '--json'], { encoding: 'utf8' });
    const res = JSON.parse(r.stdout);
    const bad = res.files.flatMap((f) => f.results).filter((t) => !t.ok && !t.skipped);
    assert.deepEqual(bad, [], JSON.stringify(bad));
    assert.ok(res.pass >= 7, `only ${res.pass} tests ran`);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});
