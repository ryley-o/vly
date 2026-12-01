#!/usr/bin/env python3
# usage: calibrate.py <features.json> <lines.txt> [other-features.json other-lines-summary "mean,p50,p99,late%"]
#   Fits cycles = base + moved * perSprite + pal * perPalette per frame (least squares) of the VLY-1 features (features.mjs) against the ROM's measured lines (measure.py with
#   LINES_OUT=lines.txt: "frame lines state", -1 lines = a screen-change frame). Prints the coefficients for GBC_COST in vly/src/tools/check.js and the prediction errors.
#   With a second features file and the measured "mean,p50,p99,late%" of that game's ROM it also predicts that game (the out-of-sample test: ECHO was predicted this way).
import sys, json
import numpy as np
rows = json.load(open(sys.argv[1]))
meas = {}
for l in open(sys.argv[2]):
    k, v, s = map(int, l.split()); meas[k] = v
X, y = [], []
for k, r in enumerate(rows):
    if k < 10 or meas.get(k, -1) < 0: continue
    X.append([1, r['moved'], r['pal']]); y.append(meas[k] * 456)
X = np.array(X, float); y = np.array(y, float)
c = np.linalg.lstsq(X, y, rcond=None)[0]; p = X @ c; L = 70224
q = lambda a, f: np.percentile(a, f) / 456
print('GBC_COST: base %.0f, perSprite %.0f, perPalette %.0f   (cycles)' % tuple(c))
print('fit over %d frames: correlation %.3f, mean absolute error %.1f lines (%.0f%% of the mean)' % (len(y), np.corrcoef(p, y)[0, 1], np.abs(p - y).mean() / 456, 100 * np.abs(p - y).mean() / y.mean()))
print('measured  mean %.1f p50 %.1f p95 %.1f p99 %.1f lines, %.1f%% over a frame' % (y.mean() / 456, q(y, 50), q(y, 95), q(y, 99), 100 * (y > L).mean()))
print('predicted mean %.1f p50 %.1f p95 %.1f p99 %.1f lines, %.1f%% over a frame; frames classified late / not late correctly: %.1f%%' % (p.mean() / 456, q(p, 50), q(p, 95), q(p, 99), 100 * (p > L).mean(), 100 * ((p > L) == (y > L)).mean()))
h = len(y) // 2; ch = np.linalg.lstsq(X[:h], y[:h], rcond=None)[0]; ph = X[h:] @ ch
print('fitted on the first half, tested on the second: mean error %+.1f%%, correlation %.3f' % (100 * (ph.mean() - y[h:].mean()) / y[h:].mean(), np.corrcoef(ph, y[h:])[0, 1]))
if len(sys.argv) > 4:
    o = json.load(open(sys.argv[3])); mm = [float(v) for v in sys.argv[4].split(',')]
    Xo = np.array([[1, r['moved'], r['pal']] for k, r in enumerate(o) if k >= 10], float); po = Xo @ c
    print('other game: predicted mean %.1f p50 %.1f p99 %.1f lines, %.1f%% over a frame; measured mean %.1f p50 %.1f p99 %.1f, %.1f%%' % (po.mean() / 456, q(po, 50), q(po, 99), 100 * (po > L).mean(), *mm))
