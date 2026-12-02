// The project's "targets" setting in vly.json: ["vly1"] (the default) or ["vly1", "gbc"]. With "gbc" the project is GBC-aware: `vly check` and `vly test` run the portable-profile
// checks (docs porting-gbc, docs portable) and `vly test` also runs the game's tests on the ROM when the toolchain is there. Without it nothing about the Game Boy appears anywhere.
export const KNOWN_TARGETS = ['vly1', 'gbc'];

/** @returns {string[]} the targets of a parsed vly.json (default ["vly1"]); throws an Error with the fix when the setting is wrong. */
export function projectTargets(cfg) {
  if (!cfg || cfg.targets === undefined) return ['vly1'];
  if (!Array.isArray(cfg.targets) || !cfg.targets.length || cfg.targets.some((t) => !KNOWN_TARGETS.includes(t))) {
    throw new Error(`vly.json "targets" must be a list of ${KNOWN_TARGETS.map((t) => `"${t}"`).join(' and/or ')}, for example ["vly1", "gbc"] (got ${JSON.stringify(cfg.targets)})`);
  }
  return [...new Set(cfg.targets)];
}
export const targetsGbc = (cfg) => projectTargets(cfg).includes('gbc');
