// Annotations that tell the compiler what the author knows (VLY-1 ignores them: they are comments).
//   // @cache(expr, expr, ...)             above a func: when every expression has the same value as at the previous call, the call is skipped. For routines that only draw (write sprites and map cells,
//                                          which stay as they were): the expressions are everything the drawing depends on (globals, parameters, parts of them: `t >> 4`).
//   // @memo(expr, ...)                    above a func of 1-4 parameters: a pure function (the result depends on the arguments and on the expressions, which are the state it reads).
//                                          Results are remembered (8 entries); when an expression changes they are forgotten.
//   // @lerp(max=EXPR, step=EXPR, range=N) above func f(a, b) whose body is (a * (max - s) + b * s) / max with s = the step counter limited to max, for |b - a| <= range and a >= range:
//                                          a table of the interpolation replaces the two multiplies and the division (exact: the original body runs when the conditions do not hold).
// The same can be given without touching the source: config.hints = { funcName: [{ kind: 'cache', args: ['n', 'anim'] }] } (vly.json "gbc": { "hints": ... }).
// vly build --target gbc --check-cache runs the skipped bodies anyway and counts any run that would have written something different (vm_cache_bad in the map).
import { parse } from '../lang/parser.js';

/** Scan source text for annotation comments; returns Map funcName -> [{kind, args: [string]}]. */
export function scanAnnotations(text, into = new Map()) {
  let pending = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^\s*\/\/\s*@(cache|memo|lerp)\s*\((.*)\)\s*$/.exec(line);
    if (m) { pending.push({ kind: m[1], args: splitArgs(m[2]) }); continue; }
    const f = /^\s*func\s+(\w+)/.exec(line);
    if (f) { if (pending.length) into.set(f[1], (into.get(f[1]) || []).concat(pending)); pending = []; continue; }
    if (line.trim() && !/^\s*\/\//.test(line)) pending = [];
  }
  return into;
}
export function splitArgs(s) {
  const out = []; let depth = 0, cur = '';
  for (const ch of s) { if (ch === '(' || ch === '[') depth++; if (ch === ')' || ch === ']') depth--; if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch; }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
export function parseExpr(src, file) { return parse(`const __e = ${src};`, file)[0].value; }

/** Wrap the function `rec` (already emitted as f_<name>) according to its annotations. Returns the records to register (the wrapper under `name`, the original under `name__c`). */
export function wrap(em, name, fn, rec, anns) {
  const cache = anns.find((a) => a.kind === 'cache'), memo = anns.find((a) => a.kind === 'memo'), lerp = anns.find((a) => a.kind === 'lerp');
  const body = `${name}__c`;
  const bodyRec = { ...rec, proto: rec.proto.replace(`f_${name}(`, `f_${body}(`), text: rec.text.replace(`int f_${name}(`, `int f_${body}(`) };
  const pn = fn.params.map((p, i) => `p${i}_${p}`);
  const decl = `int f_${name}(${pn.length ? pn.map((p) => `int ${p}`).join(', ') : 'void'})`;
  const call = `f_${body}(${pn.join(', ')})`;
  // expressions are evaluated in the function's own scope (parameters by their C names)
  em.fn = { node: fn, name, scopes: [new Map(fn.params.map((p, i) => [p, pn[i]]))], decls: [], temps: 0, tempMax: 0, n: 0, loops: 0, callees: new Set([body]) };
  const ex = (s) => { const e = em.expr(parseExpr(s, fn.file)); return e.c; };
  let pre = '', text = '', lines = [];
  const check = !!em.o.checkCache;
  const id = em.cacheIds = (em.cacheIds || 0) + 1;
  if (lerp) {
    const kv = Object.fromEntries(lerp.args.map((a) => { const i = a.indexOf('='); return [a.slice(0, i).trim(), a.slice(i + 1).trim()]; }));
    const M = em.ctx.constEval(parseExpr(kv.max, fn.file)), R = em.ctx.constEval(parseExpr(kv.range, fn.file));
    if (M === null || M < 1 || M > 32 || R === null || R < 1 || R > 64 || fn.params.length !== 2) em.ctx.fail(fn, '@lerp needs two parameters, a constant max (1-32) and a constant range (1-64)');
    const tab = []; for (let d = -R; d <= R; d++) for (let s = 0; s <= M; s++) tab.push(Math.floor(d * s / M));
    em.extraRodata.push({ decl: `extern const signed char t_lerp_${name}[${tab.length}];`, def: `const signed char t_lerp_${name}[${tab.length}] = { ${tab.join(',')} };` });
    const step = ex(kv.step);
    const fast = `{ int s = ${step}; if (s >= 0 && ${pn[0]} >= ${R}) { int d = ${pn[1]} - ${pn[0]}; if (s > ${M}) s = ${M}; if (d >= -${R} && d <= ${R}) { int r = ${pn[0]} + t_lerp_${name}[(d + ${R}) * ${M + 1} + s];`;
    text = `${decl} {\n  ${fast} ${check ? `if (r != ${call}) vm_cache_bad++; ` : ''}return r; } } }\n  return ${call};\n}\n`;
    em.stats.lerp = (em.stats.lerp || 0) + 1;
  } else if (memo) {
    if (fn.params.length < 1 || fn.params.length > 4) em.ctx.fail(fn, '@memo needs a function of 1 to 4 parameters');
    const ins = [...memo.args.map(ex), 'vm_gen'];     // vm_gen: bumped by hide_all_sprites(), clear_bg() and fill(): all caches are forgotten
    const tmp = em.fn.tempMax;
    lines.push(`static unsigned char m${id}_ok[8]; static int m${id}_r[8]; static unsigned char m${id}_v;`);
    for (let i = 0; i < pn.length; i++) lines.push(`static int m${id}_a${i}[8];`);
    for (let i = 0; i < ins.length; i++) lines.push(`static int m${id}_e${i};`);
    const key = pn.map((p, i) => `(unsigned)${p} * ${[1, 5, 25, 125][i]}u`).join(' + ');
    const eq = pn.map((p, i) => `m${id}_a${i}[h] == ${p}`).join(' && ');
    const chg = ins.map((x, i) => `i${i} != m${id}_e${i}`).join(' || ') || '0';
    const temps = []; for (let i = 0; i < em.fn.tempMax; i++) temps.push(`int vt${i};`);
    text = `${lines.join('\n')}\n${decl} {\n  ${temps.join(' ')} int ${ins.map((x, i) => `i${i}`).join(', ') || 'i_'}; unsigned h; int r; unsigned char k;\n  ${ins.map((x, i) => `i${i} = ${x};`).join(' ')}\n  if (!m${id}_v || ${chg}) { for (k = 0; k < 8; k++) m${id}_ok[k] = 0; ${ins.map((x, i) => `m${id}_e${i} = i${i};`).join(' ')} m${id}_v = 1; }\n  h = (${key}) & 7u;\n  if (m${id}_ok[h] && ${eq}) { ${check ? `r = ${call}; if (r != m${id}_r[h]) vm_cache_bad++; ` : ''}return m${id}_r[h]; }\n  r = ${call}; m${id}_ok[h] = 1; ${pn.map((p, i) => `m${id}_a${i}[h] = ${p};`).join(' ')} m${id}_r[h] = r; return r;\n}\n`;
    em.stats.memo = (em.stats.memo || 0) + 1;
  } else if (cache) {
    const ins = [...cache.args.map(ex), 'vm_gen'];
    lines.push(`static unsigned char c${id}_v;`);
    for (let i = 0; i < ins.length; i++) lines.push(`static int c${id}_e${i};`);
    const temps = []; for (let i = 0; i < em.fn.tempMax; i++) temps.push(`int vt${i};`);
    const same = ins.map((x, i) => `i${i} == c${id}_e${i}`).join(' && ') || '1';
    text = `${lines.join('\n')}\n${decl} {\n  ${temps.join(' ')} int ${ins.map((x, i) => `i${i}`).join(', ') || 'i_'};\n  ${ins.map((x, i) => `i${i} = ${x};`).join(' ')}\n  if (c${id}_v && ${same}) { ${check ? `{ unsigned b1 = vm_oam_changes, b2 = vm_cell_changes; ${call}; if (vm_oam_changes != b1 || vm_cell_changes != b2) { vm_cache_bad++; vm_cache_last = ${id}; } }` : ''} return 0; }\n  ${ins.map((x, i) => `c${id}_e${i} = i${i};`).join(' ')} c${id}_v = 1;\n  return ${call};\n}\n`;
    em.stats.cached = (em.stats.cached || 0) + 1;
  } else return null;
  return [[name, { callees: new Set([body]), params: fn.params.length, proto: decl, text, line: rec.line, file: rec.file }], [body, bodyRec]];
}
