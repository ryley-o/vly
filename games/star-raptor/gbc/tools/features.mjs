// usage: node features.mjs <main.vly> <input file | - | monkey[:seed]> <frames> <out.json>
// The per-frame counted operations of a VLY-1 run, as `vly check --target gbc` sees them (sprites moved or changed, sprites on screen, palette entries and map cells changed,
// VLY-1 cycles): the input of calibrate.py, which fits the cost model in check.js (GBC_COST) against the ROM's own line counter (measure.py, LINES_OUT=file).
import fs from 'node:fs';
import path from 'node:path';
import { compileToCartridge } from '../../../../src/lang/index.js';
import { runCartridge } from '../../../../src/tools/run.js';
import { gbcCollector, monkeyInput } from '../../../../src/tools/check.js';
const [src, inp, frames, out] = process.argv.slice(2);
const text = /\.(tiles|vly|map|txt)$/;
const r = compileToCartridge(fs.readFileSync(src, 'utf8'), { filename: src, readFile: (p, from) => fs.readFileSync(path.resolve(path.dirname(path.resolve(from || src)), p), text.test(p) ? 'utf8' : null) });
const col = gbcCollector(r.stats.ram.state ? r.stats.ram.state.addr : null);
const f = col.forScenario();
const input = inp === '-' ? '' : inp.startsWith('monkey') ? monkeyInput(Number(inp.split(':')[1] || 12345)) : fs.readFileSync(inp, 'utf8');
runCartridge(r.bytes, { frames: +frames, input, audio: false, onFrame: (_, m) => f(m) });
fs.writeFileSync(out, JSON.stringify(col.t.rows));
console.log(col.t.rows.length, 'frames');
