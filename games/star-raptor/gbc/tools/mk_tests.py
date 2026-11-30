#!/usr/bin/env python3
# usage: mk_tests.py   Writes ../star-raptor-gbc.test.json from the game's own ../../vly.json: the same inputs and the same variable expectations, run on the ROM with `vly test --target gbc`.
#   Differences: frames are counted by the runtime's game frame counters ("clock": true, so a late frame cannot shift the recorded bot against the game; frames() starts at 0 like the
#   VLY-1 run and seeds the random numbers), tick starts at 0, a test that loads a save file sets the variables the save holds instead (hi, cleared), and tests that only look at a picture hash or the
#   number of save requests are left out.
import json, os
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE); GAME = os.path.dirname(ROOT)
v = json.load(open(os.path.join(GAME, 'vly.json')))
START = {'tick': 0, 'fading': 2, 'fade_lvl': 4, 'fade_tgt': 0, 'fade_t': 0}      # the VLY-1 game starts on the title with the screen fading in; the ROM has been sitting on the title for a while: put it back at that point
tests = []
for t in v['tests']:
    ex = t.get('expect', {}).get('words')
    if not ex: continue
    g = {'name': t['name'], 'frames': t['frames'], 'set': dict(START), 'expect': {'words': dict(ex)}}
    if 'input' in t: g['input'] = t['input']
    if 'inputFile' in t: g['inputFile'] = '../' + t['inputFile']
    if 'save' in t: g['set'].update({'hi': 25960, 'cleared': 3})            # what tests/after-win.sav holds
    tests.append(g)
spec = {'target': 'gbc', 'gbc': {'rom': 'build/star-raptor.gbc', 'map': 'build/star-raptor.map', 'clock': True, 'boot': 260}, 'tests': tests}
out = os.path.join(ROOT, 'star-raptor-gbc.test.json')
json.dump(spec, open(out, 'w'), indent=1); open(out, 'a').write('\n')
print('wrote', out, len(tests), 'tests')
