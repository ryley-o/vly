#!/usr/bin/env python3
"""Escape check: can every signal pin of the big ICs get out of its pocket?

    python3 reach.py board.kicad_pcb [REF ...]          (default U1)

For each signal pad of the named parts it flood-fills the free copper on the pad's layer, using the same obstacle model as
the grid router (real clearances, 0.05 mm cells), and prints the area it can reach.  A pad whose free area is a few square
millimetres is walled in by its neighbours' plane vias and stubs: no router will get a track out of it.  Exit status 1 if a
pad can reach less than MIN_MM2.
"""
import collections
import sys
import numpy as np
import pcbnew
import complete as C

MIN_MM2 = 12.0


def main():
    path = sys.argv[1]
    refs = sys.argv[2:] or ["U1"]
    b = pcbnew.LoadBoard(path)
    bad = 0
    for ref in refs:
        f = [x for x in b.GetFootprints() if x.GetReference() == ref][0]
        for p in sorted(f.Pads(), key=lambda p: int(p.GetNumber()) if p.GetNumber().isdigit() else 999):
            nm = p.GetNetname()
            if nm in ("GND", "V33", "") or not p.GetNumber().isdigit():
                continue
            cx, cy = p.GetPosition().x / 1e6, p.GetPosition().y / 1e6
            g = C.Grid(cx - 8, cy - 8, cx + 8, cy + 8)
            hw = C.width_for(nm) / 2
            blk = C.draw_obstacles(b, g, nm, hw, False)
            li = 0 if p.IsOnLayer(pcbnew.F_Cu) else 1
            i0, j0 = int((cx - g.x0) / C.RES), int((cy - g.y0) / C.RES)
            seen = np.zeros_like(blk[li])
            q = collections.deque([(i0, j0)])
            seen[j0, i0] = 1
            n = 0
            while q and n < 40000:
                i, j = q.popleft()
                n += 1
                for di, dj in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    a, c = i + di, j + dj
                    if 0 <= a < g.w and 0 <= c < g.h and not seen[c, a] and not blk[li][c, a]:
                        seen[c, a] = 1
                        q.append((a, c))
            area = n * C.RES ** 2
            flag = "  <-- walled in" if area < MIN_MM2 else ""
            bad += area < MIN_MM2
            print("%s pin %-3s %-12s reach %6.1f mm2%s" % (ref, p.GetNumber(), nm, area, flag))
    print("reach: %d pads walled in" % bad)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
