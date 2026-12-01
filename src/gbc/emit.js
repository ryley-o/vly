// VLY -> C for SDCC (sm83). One VLY value is one C `int` (16 bits on this target): signed compares, arithmetic shifts, wraparound, as in docs/language.md.
// What cannot be expressed is refused with file:line (see `unsupported`); nothing is guessed.
import { CompileError } from '../lang/lexer.js';
import { wrap as wrapAnnotated } from './annot.js';

const w16 = (x) => (x << 16) >> 16;
const CMP = new Set(['==', '!=', '<', '<=', '>', '>=']);
const UNS = { ult: '<', ule: '<=', ugt: '>', uge: '>=' };

// Hardware regions of the VLY-1 memory map as the generated code sees them (regionOf). SAVE and FONT are moved by the compiler (GbcCtx) so that no C object can sit in a region.
export const REGIONS = ['TILES', 'BG_MAP', 'WIN_MAP', 'OAM', 'BG_PAL', 'OBJ_PAL', 'LCDC', 'FRAME', 'STATUS', 'SAVECTL', 'ROMBANK', 'AUDIO', 'SAVE', 'FONT'];

export class Emitter {
  constructor(ctx, o = {}) {
    this.ctx = ctx;
    this.o = o;                                   // { vbase, lower: Map name->fn(e)->c|null }
    this.funcs = new Map();                       // name -> C text
    this.queue = [];
    this.usedGlobals = new Set(); this.usedTables = new Set(); this.usedAssets = new Set();
    this.strings = new Map();                     // text -> label
    this.unsupported = [];                        // { file, line, what }
    this.notes = [];                              // places that fell back to slow generic paths
    this.stats = { pokes: 0, pokesLowered: 0, peeks: 0, peeksLowered: 0, calls: 0 };
    this.regions = null;
    this.extraRodata = [];                         // { decl, def } pieces the annotations add (interpolation tables)
    this.tileSegs = [];                           // static load_tiles / load_font calls: { kind, first, count, sym }
  }

  base(name) { const v = this.ctx.constEval({ k: 'id', name }); return v === null ? null : v & 0xffff; }
  initRegions() {
    const r = {};
    r.TILES = [this.base('TILES'), 0x2000]; r.BG_MAP = [this.base('BG_MAP'), 0x800]; r.WIN_MAP = [this.base('WIN_MAP'), 0x800];
    r.OAM = [this.base('OAM'), 0x200]; r.BG_PAL = [this.base('BG_PAL'), 0x40]; r.OBJ_PAL = [this.base('OBJ_PAL'), 0x40];
    r.REGS = [this.base('LCDC'), 0x50]; r.AUDIO = [this.base('AUDIO'), 0x20]; r.SAVE = [this.base('SAVE'), 0x400]; r.FONT = [this.base('FONT'), 0x600];
    this.regions = r;
  }
  regionOf(a) { for (const [n, [b, len]] of Object.entries(this.regions)) if (a >= b && a < b + len) return { name: n, base: b, off: a - b }; return null; }

  refuse(node, what, hint) {
    this.unsupported.push({ file: node.file, line: node.line, what });
    throw new CompileError({ file: node.file, line: node.line, col: node.col, message: `gbc: ${what}${hint ? ` (${hint})` : ''}`, text: (this.ctx.files.get(node.file) || [])[node.line - 1] });
  }

  strLabel(text) { let l = this.strings.get(text); if (!l) { l = `s_${this.strings.size}`; this.strings.set(text, l); } return l; }

  // ---- functions ----
  emitFunction(name) {
    const sym = this.ctx.syms.get(name);
    const fn = sym.node;
    this.fn = { node: fn, name, scopes: [new Map()], decls: [], temps: 0, tempMax: 0, n: 0, loops: 0, callees: new Set() };
    fn.params.forEach((p, i) => { if (this.fn.scopes[0].has(p)) this.ctx.fail(fn, `duplicate parameter '${p}'`); this.fn.scopes[0].set(p, `p${i}_${p}`); });
    const body = this.stmt(fn.body, 1);
    const decls = this.fn.decls.map((d) => `  int ${d} = 0;`);
    const temps = []; for (let i = 0; i < this.fn.tempMax; i++) temps.push(`  int vt${i};`);
    const params = fn.params.length ? fn.params.map((p, i) => `int p${i}_${p}`).join(', ') : 'void';
    const rec = { callees: this.fn.callees, params: fn.params.length, proto: `int f_${name}(${params})`, text: `int f_${name}(${params}) {\n${decls.join('\n')}${decls.length ? '\n' : ''}${temps.join('\n')}${temps.length ? '\n' : ''}${body}  return 0;\n}\n`, line: fn.line, file: fn.file };
    const anns = this.o.ann && this.o.ann.get(name);
    const w = anns && anns.length ? wrapAnnotated(this, name, fn, rec, anns) : null;
    if (w) { for (const [n, r] of w) this.funcs.set(n, r); } else this.funcs.set(name, rec);
  }
  useFunc(name) { if (!this.funcs.has(name) && !this.queue.includes(name)) this.queue.push(name); }
  temp() { const f = this.fn; const t = f.temps++; if (f.temps > f.tempMax) f.tempMax = f.temps; return `vt${t}`; }
  releaseTemps(n) { this.fn.temps = n; }

  lookup(name) { for (let i = this.fn.scopes.length - 1; i >= 0; i--) { const v = this.fn.scopes[i].get(name); if (v) return v; } return null; }
  resolve(e) {
    const l = this.lookup(e.name);
    if (l) return { kind: 'local', c: l };
    const s = this.ctx.syms.get(e.name);
    if (!s) this.ctx.fail(e, `unknown name '${e.name}'.${this.ctx.suggest(e.name, [...this.fn.scopes.flatMap((m) => [...m.keys()])])}`);
    return s;
  }
  isLocal(name) { return this.lookup(name) !== null; }
  constOf(e) { return this.ctx.constEval(e, (n) => this.isLocal(n)); }

  // ---- statements ----
  ind(n) { return '  '.repeat(n); }
  stmt(s, d) {
    const I = this.ind(d);
    const mark = this.fn.temps;
    let out;
    switch (s.k) {
      case 'block': {
        this.fn.scopes.push(new Map());
        out = ''; for (const x of s.body) out += this.stmt(x, d);
        this.fn.scopes.pop();
        return out;
      }
      case 'local': {
        const scope = this.fn.scopes[this.fn.scopes.length - 1];
        if (scope.has(s.name)) this.ctx.fail(s, `'${s.name}' is already declared in this scope`);
        const cn = `l${this.fn.n++}_${s.name}`;
        const init = s.init ? this.expr(s.init).c : null;          // (the new name is not visible in its own initialiser, as in VLY)
        scope.set(s.name, cn); this.fn.decls.push(cn);
        out = init !== null && this.constOf(s.init) !== 0 ? `${I}${cn} = ${init};\n` : `${I}${cn} = 0;\n`;
        break;
      }
      case 'assign': out = `${I}${this.assign(s)};\n`; break;
      case 'expr': out = `${I}${this.expr(s.e, true).c};\n`; break;
      case 'if': {
        const c = this.cond(s.cond);
        out = `${I}if (${c}) {\n${this.stmtBody(s.then, d + 1)}${I}}`;
        if (s.els) out += ` else {\n${this.stmtBody(s.els, d + 1)}${I}}`;
        out += '\n'; break;
      }
      case 'while': out = `${I}while (${this.cond(s.cond)}) {\n${this.stmtBody(s.body, d + 1)}${I}}\n`; break;
      case 'for': {
        this.fn.scopes.push(new Map());
        let init = '';
        if (s.init) init = s.init.k === 'local' ? this.stmt(s.init, d).trim().replace(/;$/, '') : this.assignOrExpr(s.init);
        const c = s.cond ? this.cond(s.cond) : '';
        const step = s.step ? this.assignOrExpr(s.step) : '';
        out = `${I}for (${init}; ${c}; ${step}) {\n${this.stmtBody(s.body, d + 1)}${I}}\n`;
        this.fn.scopes.pop();
        break;
      }
      case 'break': out = `${I}break;\n`; break;
      case 'continue': out = `${I}continue;\n`; break;
      case 'return': out = s.e ? `${I}return ${this.expr(s.e).c};\n` : `${I}return 0;\n`; break;
      default: this.ctx.fail(s, `internal: statement ${s.k}`);
    }
    this.releaseTemps(mark);
    return out;
  }
  stmtBody(s, d) { return s.k === 'block' ? this.stmt(s, d) : this.stmt(s, d); }
  assignOrExpr(s) {
    if (s.k === 'assign') return this.assign(s);
    if (s.k === 'expr') return this.expr(s.e, true).c;
    this.ctx.fail(s, 'unsupported for-loop clause');
  }
  cond(e) { const c = this.constOf(e); if (c !== null) return c !== 0 ? '1' : '0'; return this.expr(e).c; }

  assign(s) {
    const t = s.target;
    const value = s.op === '=' ? s.value : { k: 'bin', op: s.op.slice(0, -1), l: t, r: s.value, file: s.file, line: s.line, col: s.col };
    const v = this.expr(value);
    if (t.k === 'id') {
      const r = this.resolve(t);
      if (r.kind === 'local') return `${r.c} = ${v.c}`;
      if (r.kind === 'global') { this.usedGlobals.add(r.name); return `g_${r.name} = ${v.c}`; }
      if (r.kind === 'const' || r.kind === 'constval') this.ctx.fail(t, `cannot assign to '${t.name}' because it is a constant`);
      if (r.kind === 'array') this.ctx.fail(t, `cannot assign to the array '${t.name}'; assign to its elements: ${t.name}[i] = ...`);
      this.ctx.fail(t, `cannot assign to '${t.name}'`);
    }
    const info = this.indexInfo(t);
    if (info.table) this.ctx.fail(t, `'${t.name}' is read-only (it lives in ROM); copy it to a RAM array first`);
    const idx = this.expr(t.idx);
    // VLY evaluates the value, then the index
    if (v.impure && idx.impure) { const tv = this.temp(); return `(${tv} = ${v.c}, ${info.c}[(unsigned)(${idx.c})] = ${tv})`; }
    return `${info.c}[(unsigned)(${idx.c})] = ${v.c}`;
  }

  indexInfo(e) {
    const s = this.resolve({ name: e.name, line: e.line, col: e.col, file: e.file });
    if (s.kind === 'array') { this.usedGlobals.add(s.name); return { c: `g_${s.name}`, elem: s.node.elem, table: false }; }
    if (s.kind === 'table') { this.usedTables.add(s.name); return { c: `t_${s.name}`, elem: s.node.elem, table: true, ptr: this.tableHasStrings(s) }; }
    if (s.kind === 'asset' || s.kind === 'strings') { this.usedAssets.add(s.name); return { c: `a_${s.name}`, elem: 8, table: true, asset: s }; }
    this.ctx.fail(e, `'${e.name}' is not an array or table, so it cannot be indexed. For a pointer in a variable use peek(p + i * 2) or peek8(p + i).`);
  }
  tableHasStrings(s) { return s.node.values.some((v) => v.k === 'str' || this.ctx.constEval(v) === null); }

  // ---- expressions: { c, impure } ----
  // `impure`: evaluating it may change state (a call, a store): it needs a fixed place in the order of evaluation, which C does not give.
  expr(e, asStmt = false) {
    const c = this.constOf(e);
    if (c !== null) return { c: String(c), impure: false, simple: true, k: c };
    switch (e.k) {
      case 'str': return { c: `(int)${this.strLabel(e.v)}`, impure: false, simple: true };
      case 'id': return this.idExpr(e);
      case 'index': {
        const info = this.indexInfo(e);
        const idx = this.expr(e.idx);
        if (info.asset && info.asset.bank != null) return { c: `vm_peek8(${this.assetAddr(info.asset)} + (unsigned)(${idx.c}))`, impure: idx.impure };
        const cast = info.ptr ? '(int)(unsigned)' : '';
        return { c: `${cast}${info.c}[(unsigned)(${idx.c})]`, impure: idx.impure };
      }
      case 'un': {
        const x = this.expr(e.e);
        const op = e.op === '-' ? '-' : e.op === '~' ? '~' : '!';
        return { c: `(${op}${x.c.startsWith('-') || x.c.startsWith(op) ? ` ${x.c}` : x.c})`, impure: x.impure };
      }
      case 'bin': return this.bin(e);
      case 'cond': {
        const c0 = this.expr(e.cond), a = this.expr(e.a), b = this.expr(e.b);
        return { c: `(${c0.c} ? ${a.c} : ${b.c})`, impure: c0.impure || a.impure || b.impure };
      }
      case 'call': return this.call(e, asStmt);
    }
    this.ctx.fail(e, 'internal: expression ' + e.k);
  }

  idExpr(e) {
    const r = this.resolve(e);
    switch (r.kind) {
      case 'local': return { c: r.c, impure: false, simple: true };
      case 'global': this.usedGlobals.add(r.name); return { c: `g_${r.name}`, impure: false, simple: true };
      case 'array': this.usedGlobals.add(r.name); return { c: `(int)g_${r.name}`, impure: false, simple: true };
      case 'table': this.usedTables.add(r.name); return { c: `(int)t_${r.name}`, impure: false, simple: true };
      case 'asset': case 'tileset': case 'tilemap': this.usedAssets.add(r.name); return { c: this.assetAddr(r), impure: false, simple: true };
      case 'func': this.ctx.fail(e, `'${e.name}' is a function; call it as ${e.name}(...)`);
    }
    this.ctx.fail(e, `cannot use '${e.name}' as a value`);
  }
  assetAddr(s) { return s.bank != null && s.bank !== undefined ? `A@${s.name}@` : `(int)a_${s.name}`; }      // (banked: the address in the V window, filled in once the banks are laid out)

  bin(e) {
    const { op } = e;
    const L = this.expr(e.l), R = this.expr(e.r);
    const lc = this.constOf(e.l) !== null, rc = this.constOf(e.r) !== null;
    let l = L.c, r = R.c, pre = '';
    // order of evaluation: VLY evaluates l then r, except that a simple (variable) l is read after a non-simple r (see FnGen.genOperands)
    if (!(op === '&&' || op === '||')) {
      if (L.impure && !rc) { const t = this.temp(); pre = `${t} = ${l}`; l = t; }
      else if (R.impure && !lc) {
        if (L.simple) { const t = this.temp(); pre = `${t} = ${r}`; r = t; }
        else { const t = this.temp(); pre = `${t} = ${l}`; l = t; }
      }
    }
    const impure = L.impure || R.impure;
    let c;
    switch (op) {
      case '+': case '-': case '*': case '&': case '|': case '^':
        if (op === '*' && !lc && !rc) this.stats.mul = (this.stats.mul || 0) + 1;
        c = `(${l} ${op} ${r})`; break;
      case '<<': { const k = this.constOf(e.r); c = k !== null ? `((int)((unsigned)${l} << ${k & 15}))` : `vm_shl(${l}, ${r})`; break; }
      case '>>': { const k = this.constOf(e.r); c = k !== null ? `(${l} >> ${k & 15})` : `vm_sar(${l}, ${r})`; break; }
      case '>>>': { const k = this.constOf(e.r); c = k !== null ? `((int)((unsigned)${l} >> ${k & 15}))` : `vm_shr(${l}, ${r})`; break; }
      case '/': case '%': {
        const k = this.constOf(e.r);
        if (k !== null && k > 1 && k <= 16384 && (k & (k - 1)) === 0) {       // strength reduction: signed division/modulo by a power of two is a shift (rounding toward zero: add k-1 to negative values first)
          const sh = Math.log2(k), t = this.temp(), m = k - 1;
          c = op === '/' ? `(${t} = ${l}, (${t} + ((${t} >> 15) & ${m})) >> ${sh})` : `(${t} = ${l}, ${t} - (((${t} + ((${t} >> 15) & ${m})) >> ${sh}) << ${sh}))`;
          this.stats.strengthReduced = (this.stats.strengthReduced || 0) + 1;
        } else if (k !== null && k > 2 && k < 256) {                              // a byte constant: shift-and-subtract in assembly (vmdiv.s) on the magnitude, then the sign
          const t = this.temp();
          c = op === '/' ? `(${t} = ${l}, ${t} >= 0 ? (int)vm_udivq(${t}, ${k}) : -(int)vm_udivq((unsigned)-${t}, ${k}))` : `(${t} = ${l}, ${t} >= 0 ? (int)vm_umodq(${t}, ${k}) : -(int)vm_umodq((unsigned)-${t}, ${k}))`;
          this.stats.divk = (this.stats.divk || 0) + 1;
        } else if (k !== null && k !== 0 && k !== -1) c = `(${l} ${op} ${r})`;
        else { c = `vm_${op === '/' ? 'sdiv' : 'smod'}(${l}, ${r})`; this.stats.dynDiv = (this.stats.dynDiv || 0) + 1; }
        break;
      }
      case '&&': case '||': c = `(${l} ${op} ${r})`; break;
      case 'ult': case 'ule': case 'ugt': case 'uge': c = `((unsigned)${l} ${UNS[op]} (unsigned)${r})`; break;
      default:
        if (CMP.has(op)) { c = `(${l} ${op} ${r})`; break; }
        this.ctx.fail(e, `unsupported operator ${op}`);
    }
    return { c: pre ? `(${pre}, ${c})` : c, impure };
  }

  // ---- calls ----
  call(e, asStmt) {
    const name = e.name;
    if (name === 'asm' && !this.ctx.syms.has('asm')) this.refuse(e, 'inline asm() has no Game Boy equivalent', 'write the routine in VLY');
    const user = this.ctx.syms.get(name);
    if (this.isLocal(name)) this.ctx.fail(e, `'${name}' is a variable, not a function`);
    if (user && user.kind === 'func') {
      if (e.args.length !== user.nparams) this.ctx.fail(e, `${name}() takes ${user.nparams} argument${user.nparams === 1 ? '' : 's'}, but ${e.args.length} ${e.args.length === 1 ? 'was' : 'were'} given`);
      const low = this.o.lower && user.std ? this.o.lower(this, e, user) : null;
      if (low) return low;
      const inl = this.inlineExpr(user);
      if (inl) return this.inlineCall(e, user, inl);
      this.useFunc(name);
      this.fn.callees.add(name);
      this.stats.calls++;
      return { c: this.callC(`f_${name}`, e.args), impure: true };
    }
    if (name in this.o.intrinsics && !user) return this.intrinsic(e);
    if (user) this.ctx.fail(e, `'${name}' is not a function`);
    this.ctx.fail(e, `unknown function '${name}'.${this.ctx.suggest(name)}`);
  }
  // Small functions made of `return expr;` or `if (c) { return a; } ... return b;` are expanded in place (no call, no stack frame): min, max, abs, sign, clamp, overlap, bpos-like helpers.
  inlineExpr(sym) {
    if (sym.inl !== undefined) return sym.inl;
    sym.inl = null;
    const fn = sym.node;
    if (this.o.noInline || fn.params.length > 8 || (fn.bank != null) || (this.o.ann && this.o.ann.has(fn.name))) return null;
    const stmts = fn.body.body;
    if (!stmts.length || stmts.length > 4) return null;
    const retOf = (st) => (st.k === 'return' && st.e ? st.e : st.k === 'block' && st.body.length === 1 && st.body[0].k === 'return' && st.body[0].e ? st.body[0].e : null);
    const last = retOf(stmts[stmts.length - 1]);
    if (!last) return null;
    let expr = last;
    for (let i = stmts.length - 2; i >= 0; i--) {
      const st = stmts[i];
      if (st.k !== 'if' || st.els) return null;
      const r = retOf(st.then);
      if (!r) return null;
      expr = { k: 'cond', cond: st.cond, a: r, b: expr, file: st.file, line: st.line, col: st.col };
    }
    let selfCall = false, size = 0; sym.inlCalls = false;
    const walk = (n) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach(walk); return; } size++; if (n.k === 'call') { sym.inlCalls = true; if (n.name === fn.name) selfCall = true; } for (const k of Object.keys(n)) if (k !== 'file') walk(n[k]); };
    walk(expr);
    if (selfCall || size > 60) return null;
    sym.inl = expr;
    return expr;
  }
  inlineCall(e, sym, expr) {
    const fn = sym.node;
    this.stats.inlined = (this.stats.inlined || 0) + 1;
    const pre = []; const scope = new Map();
    const xs = e.args.map((a) => ({ a, x: this.expr(a) }));
    xs.forEach(({ a, x }, i) => {
      const c = this.constOf(a);
      if (c !== null) { scope.set(fn.params[i], `(${c})`); return; }
      if (x.simple && !x.impure && !sym.inlCalls) { scope.set(fn.params[i], x.c); return; }
      const t = this.temp(); pre.push(`${t} = ${x.c}`); scope.set(fn.params[i], t);
    });
    const saved = this.fn.scopes; this.fn.scopes = [scope];
    let body;
    try { body = this.expr(expr); } finally { this.fn.scopes = saved; }
    // callees of the inlined body are callees of this function
    const walk = (n) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach(walk); return; } if (n.k === 'call' && this.ctx.syms.get(n.name) && this.ctx.syms.get(n.name).kind === 'func') this.fn.callees.add(n.name); for (const k of Object.keys(n)) if (k !== 'file') walk(n[k]); };
    walk(expr);
    return { c: pre.length ? `(${pre.join(', ')}, ${body.c})` : body.c, impure: body.impure || xs.some((q) => q.x.impure) };
  }
  // arguments in order: if more than one is not constant and one of them has effects, each goes through a temporary
  argList(args) {
    const xs = args.map((a) => this.expr(a));
    const nonconst = args.filter((a) => this.constOf(a) === null).length;
    if (xs.some((x) => x.impure) && nonconst > 1) {
      const pre = []; const out = xs.map((x, i) => { if (this.constOf(args[i]) !== null) return x.c; const t = this.temp(); pre.push(`${t} = ${x.c}`); return t; });
      return { pre, c: out };
    }
    return { pre: [], c: xs.map((x) => x.c) };
  }
  callC(fname, args) {
    const a = this.argList(args);
    const call = `${fname}(${a.c.join(', ')})`;
    return a.pre.length ? `(${a.pre.join(', ')}, ${call})` : call;
  }

  // ---- addresses: peek / poke of the VLY-1 memory map ----
  // A sum of terms: the constant part says which hardware region it is, the rest is the offset inside it (this is how BG_MAP + (row * 32 + col) * 2 is recognised).
  splitAddr(e) {
    const terms = [];
    const walk = (x, sign) => {
      if (x.k === 'bin' && x.op === '+' && this.constOf(x) === null) { walk(x.l, sign); walk(x.r, sign); return; }
      if (x.k === 'bin' && x.op === '-' && this.constOf(x) === null && this.constOf(x.r) !== null) { walk(x.l, sign); terms.push({ k: -sign * this.constOf(x.r), e: null }); return; }
      const c = this.constOf(x);
      terms.push(c !== null ? { k: sign * c, e: null } : { k: 0, e: x });
    };
    walk(e, 1);
    const K = terms.reduce((a, t) => a + t.k, 0);
    return { K: K & 0xffff, dyn: terms.filter((t) => t.e).map((t) => t.e) };
  }
  addrExpr(e) { return this.expr(e); }
  dynSum(sp) { const xs = sp.dyn.map((d) => this.expr(d)); return { c: xs.map((x) => x.c).join(' + '), impure: xs.some((x) => x.impure) }; }

  memop(e, kind, valueNode) {      // kind: peek | peek8 | poke | poke8
    const word = kind === 'peek' || kind === 'poke';
    const isPoke = kind.startsWith('poke');
    const sp = this.splitAddr(e.args[0]);
    this.stats[isPoke ? 'pokes' : 'peeks']++;
    let reg = null;
    if (sp.dyn.length === 0) reg = this.regionOf(sp.K);
    else { const r = this.regionOf(sp.K); if (r) reg = r; }
    const dyn = sp.dyn.length ? this.dynSum(sp) : { c: '0', impure: false };
    const val = isPoke ? this.expr(e.args[1]) : null;
    let pre = '';
    if (isPoke && dyn.impure && val.impure) { const ta = this.temp(), tv = this.temp(); pre = `${ta} = ${dyn.c}, ${tv} = ${val.c}`; dyn.c = ta; val.c = tv; }
    const offC = sp.dyn.length ? `((unsigned)(${dyn.c}) + ${reg ? reg.off : sp.K}u)` : `${reg ? reg.off : sp.K}u`;
    const wrap = (call) => { const c = call.replace('@V', val ? val.c : ''); return pre ? `(${pre}, ${c})` : c; };
    const generic = () => {
      const addr = sp.dyn.length ? `(unsigned)(${dyn.c} + ${sp.K}u)` : `${sp.K}u`;
      this.notes.push({ file: e.file, line: e.line, what: `${kind} through the generic address decoder` });
      return { c: isPoke ? wrap(`vm_${kind}(${addr}, @V)`) : `vm_${kind}(${addr})`, impure: isPoke || dyn.impure };
    };
    if (!reg) return generic();
    const R = reg.name;
    let c = null;
    if (!isPoke) {
      if (R === 'REGS' && !sp.dyn.length && (reg.off === this.base('INPUT') - this.regions.REGS[0] || reg.off === this.base('PRESSED') - this.regions.REGS[0])) { this.stats.peeksLowered++; return { c: `((int)${reg.off === this.base('INPUT') - this.regions.REGS[0] ? 'btn_held' : 'btn_new'})`, impure: false }; }      // the pad: a runtime variable
      if (word && R === 'BG_MAP') c = `vm_bg_get(${offC})`;
      else if (word && R === 'WIN_MAP') c = `vm_win_get(${offC})`;
      else if (word && R === 'OAM') c = `vm_oam_w[${offC} >> 1]`;
      else if (word && R === 'BG_PAL') c = `vm_bgpal_get(${offC} >> 1)`;
      else if (word && R === 'OBJ_PAL') c = `vm_objpal_get(${offC} >> 1)`;
      if (c) { this.stats.peeksLowered++; return { c, impure: dyn.impure }; }
    } else {
      let call = null;
      if (word && R === 'BG_MAP') call = `vm_bg_set(${offC}, @V)`;
      else if (word && R === 'WIN_MAP') call = `vm_win_set(${offC}, @V)`;
      else if (word && R === 'OAM') call = `vm_oam_set(${offC} >> 1, @V)`;
      else if (word && R === 'BG_PAL') call = `vm_bgpal_set(${offC} >> 1, @V)`;
      else if (word && R === 'OBJ_PAL') call = `vm_objpal_set(${offC} >> 1, @V)`;
      if (call) { this.stats.pokesLowered++; return { c: wrap(call), impure: true }; }
    }
    return generic();
  }

  // ---- intrinsics ----
  intrinsic(e) {
    const name = e.name, a = e.args;
    if (a.length !== this.o.intrinsics[name]) this.ctx.fail(e, `${name}() takes ${this.o.intrinsics[name]} argument${this.o.intrinsics[name] === 1 ? '' : 's'}, but ${a.length} ${a.length === 1 ? 'was' : 'were'} given`);
    switch (name) {
      case 'peek': case 'peek8': return this.memop(e, name);
      case 'poke': case 'poke8': return this.memop(e, name);
      case 'copy': return { c: this.callC('vm_copy', a), impure: true };
      case 'fill': return { c: this.callC('vm_fill', a), impure: true };
      case 'rnd': return { c: 'vm_rnd()', impure: true };
      case 'srand': return { c: this.callC('vm_srand', a), impure: true };
      case 'select_bank': return { c: this.callC('vm_select_bank', a), impure: true };
      case 'halt': this.refuse(e, 'halt() cannot be expressed (it ends the whole routine from any depth)', 'use return');
      case 'fmul': return { c: this.callC('vm_fmul', a), impure: false };
      case 'udiv': case 'umod': {
        const k = this.constOf(a[1]);
        if (k !== null && k !== 0) { const x = this.expr(a[0]); return { c: `((int)((unsigned)${x.c} ${name === 'udiv' ? '/' : '%'} ${k & 0xffff}u))`, impure: x.impure }; }
        return { c: this.callC(name === 'udiv' ? 'vm_udiv' : 'vm_umod', a), impure: false };
      }
      case 'ult': case 'ule': case 'ugt': case 'uge': return this.bin({ k: 'bin', op: name, l: a[0], r: a[1], file: e.file, line: e.line, col: e.col, _u: true });
      case 'rgb': this.ctx.fail(e, 'rgb() needs three constant arguments (0-15 each), e.g. rgb(15, 8, 0)');
      case 'bankof': {
        if (a[0].k !== 'id') this.ctx.fail(a[0], 'bankof() takes the name of an asset or tileset');
        const s = this.resolve(a[0]);
        if (s.kind !== 'asset' && s.kind !== 'tileset' && s.kind !== 'tilemap') this.ctx.fail(a[0], `bankof() needs an asset, tileset or tilemap, but '${a[0].name}' is not one`);
        this.usedAssets.add(s.name);
        return { c: String(s.bank == null ? 0 : s.bank), impure: false, simple: true };
      }
    }
    this.ctx.fail(e, 'internal: intrinsic ' + name);
  }
}
