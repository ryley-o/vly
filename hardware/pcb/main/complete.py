#!/usr/bin/env python3
"""Finish the last open connections of a routed board with a small grid router.

    python3 complete.py in.kicad_pcb out.kicad_pcb [net ...]

Freerouting leaves a handful of connections open when the board is dense.  This takes the board it produced, finds every net
that is still in more than one piece (or only the nets named on the command line), and joins the pieces with an A* search over
the two signal layers (F.Cu, B.Cu) and through vias.  Obstacles are the real copper of every other net, the board edge and the
drills, grown by the clearance and half the new track's width; the plane layers are left alone (a via only has to clear other
vias there).  Tracks and vias are added to the board; run the design-rule check afterwards (build.py does).

Grid: 0.05 mm.  Moves: 8 directions.  Track widths: 0.3 mm for the power nets, 0.2 mm for V11 / VREG_LX, 0.15 mm otherwise.
"""
import heapq
import math
import sys
import numpy as np
import pcbnew
from PIL import Image, ImageDraw
from pcbnew import FromMM as mm, ToMM

RES = 0.05                       # mm per cell
CLR = 0.10                       # copper clearance
MARGIN = 0.035                   # extra, covers grid rounding and diagonal moves
EDGE = 0.30                      # copper to board edge
HOLE_CLR = 0.20                  # drill edge to copper (JLCPCB: 0.2 for vias)
VIA_D, VIA_DRILL = 0.50, 0.25
BX, BY, BR = 72.0, 35.0, 6.0     # the board outline (half sizes and corner radius), KiCad frame centred on 0,0
WIDTH = {"V11": 0.2, "VREG_LX": 0.2}
POWER = {"VSYS", "BATP", "VBUS", "L_A", "L_B", "SW_BL", "LEDA", "SPK_P", "SPK_N"}
LAYERS = (pcbnew.F_Cu, pcbnew.B_Cu)
NETS = {}                        # net name -> NETINFO_ITEM
VIA_COST = 12.0                  # in cells; keeps vias to the places that need them
TURN_COST = 0.3


def width_for(net):
    return WIDTH.get(net, 0.3 if net in POWER else 0.15)


def inside_board(x, y, m):
    """vectorised: is (x, y) at least m inside the rounded-rectangle outline"""
    hx, hy = BX - m, BY - m
    ok = (np.abs(x) <= hx) & (np.abs(y) <= hy)
    cx, cy = BX - BR, BY - BR
    corner = (np.abs(x) > cx) & (np.abs(y) > cy)
    d = np.hypot(np.abs(x) - cx, np.abs(y) - cy)
    return ok & (~corner | (d <= BR - m))


class Grid:
    def __init__(self, x0, y0, x1, y1):
        self.x0, self.y0 = x0, y0
        self.w = int(math.ceil((x1 - x0) / RES)) + 1
        self.h = int(math.ceil((y1 - y0) / RES)) + 1

    def px(self, x, y):
        return (x - self.x0) / RES, (y - self.y0) / RES

    def xy(self, i, j):
        return self.x0 + i * RES, self.y0 + j * RES


def draw_obstacles(board, grid, net, hw, via_mode, tracks=True):
    """boolean arrays [layer][j][i]: True = a track of half width hw (or a via if via_mode) may NOT have its centre here"""
    grow = (VIA_D / 2 if via_mode else hw) + CLR + MARGIN
    imgs = [Image.new("L", (grid.w, grid.h), 0) for _ in LAYERS]
    drs = [ImageDraw.Draw(i) for i in imgs]

    def disc(dr, x, y, r):
        a, b = grid.px(x, y)
        rr = r / RES
        dr.ellipse([a - rr, b - rr, a + rr, b + rr], fill=255)

    def rect(dr, x0, y0, x1, y1, g):
        a, b = grid.px(x0 - g, y0 - g)
        c, d = grid.px(x1 + g, y1 + g)
        dr.rectangle([a, b, c, d], fill=255)

    for f in board.GetFootprints():
        for p in f.Pads():
            bb = p.GetBoundingBox()
            x0, y0, x1, y1 = ToMM(bb.GetLeft()), ToMM(bb.GetTop()), ToMM(bb.GetRight()), ToMM(bb.GetBottom())
            if x1 < grid.x0 - 2 or x0 > grid.x0 + grid.w * RES + 2 or y1 < grid.y0 - 2 or y0 > grid.y0 + grid.h * RES + 2:
                continue
            drill = p.GetDrillSize()
            has_hole = drill.x > 0
            same = p.GetNetname() == net
            for li, ly in enumerate(LAYERS):
                if p.IsOnLayer(ly) and not same:
                    rect(drs[li], x0, y0, x1, y1, grow)
                elif has_hole:                       # a hole is an obstacle on every layer, even for its own net's neighbours
                    pass
            if has_hole:
                r = max(drill.x, drill.y) / 2e6 + HOLE_CLR + (VIA_D / 2 if via_mode else hw) + MARGIN
                cx, cy = ToMM(p.GetPosition().x), ToMM(p.GetPosition().y)
                for dr in drs:
                    disc(dr, cx, cy, r)
    for t in board.GetTracks():
        if t.Type() == pcbnew.PCB_VIA_T:
            cx, cy = ToMM(t.GetPosition().x), ToMM(t.GetPosition().y)
            if cx < grid.x0 - 2 or cx > grid.x0 + grid.w * RES + 2 or cy < grid.y0 - 2 or cy > grid.y0 + grid.h * RES + 2:
                continue
            r_hole = ToMM(t.GetDrillValue()) / 2 + HOLE_CLR + (VIA_D / 2 if via_mode else hw) + MARGIN
            for dr in drs:
                disc(dr, cx, cy, r_hole)                                     # hole clearance applies to all nets
            if t.GetNetname() != net:
                r = ToMM(t.GetWidth()) / 2 + grow
                for dr in drs:
                    disc(dr, cx, cy, r)
        elif tracks and t.GetNetname() != net:
            li = 0 if t.GetLayer() == pcbnew.F_Cu else 1 if t.GetLayer() == pcbnew.B_Cu else None
            if li is None:
                continue
            a = grid.px(ToMM(t.GetStart().x), ToMM(t.GetStart().y))
            b = grid.px(ToMM(t.GetEnd().x), ToMM(t.GetEnd().y))
            wpx = (ToMM(t.GetWidth()) + 2 * grow) / RES
            drs[li].line([a, b], fill=255, width=max(1, int(round(wpx))))
            r = wpx / 2
            for q in (a, b):
                drs[li].ellipse([q[0] - r, q[1] - r, q[0] + r, q[1] + r], fill=255)
    arr = [np.array(i) > 0 for i in imgs]
    # the board edge
    jj, ii = np.mgrid[0:grid.h, 0:grid.w]
    X = grid.x0 + ii * RES
    Y = grid.y0 + jj * RES
    edge = ~inside_board(X, Y, EDGE + (VIA_D / 2 if via_mode else hw) + MARGIN)
    return [a | edge for a in arr]


def copper_of_net(board, net):
    """items of the net: ('pad', obj) ('trk', obj) ('via', obj)"""
    out = []
    for f in board.GetFootprints():
        for p in f.Pads():
            if p.GetNetname() == net:
                out.append(("pad", p))
    for t in board.GetTracks():
        if t.GetNetname() == net:
            out.append(("via" if t.Type() == pcbnew.PCB_VIA_T else "trk", t))
    return out


def seg_pt(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    L2 = dx * dx + dy * dy
    t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def seg_seg(a, b, c, d):
    best = 1e9
    n = 24
    for i in range(n + 1):
        t = i / n
        best = min(best, seg_pt(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, c[0], c[1], d[0], d[1]))
    for i in range(n + 1):
        t = i / n
        best = min(best, seg_pt(c[0] + (d[0] - c[0]) * t, c[1] + (d[1] - c[1]) * t, a[0], a[1], b[0], b[1]))
    return best


def mmxy(v):
    return ToMM(v.x), ToMM(v.y)


def touches(a, b):
    ka, oa = a
    kb, ob = b
    if ka == "pad" and kb == "pad":
        # two pads of one net whose copper overlaps are one piece (the USB-C receptacle lists A4/B9 and A9/B4 on top of each other)
        if oa.GetNetname() != ob.GetNetname():
            return False
        if not any(oa.IsOnLayer(ly) and ob.IsOnLayer(ly) for ly in LAYERS):
            return False
        ba, bb = oa.GetBoundingBox(), ob.GetBoundingBox()
        return ba.Intersects(bb)
    if kb == "pad":
        return touches(b, a)
    if ka == "pad":
        p = oa
        if kb == "via":
            return p.HitTest(ob.GetPosition(), int(ob.GetWidth() / 2))
        if not p.IsOnLayer(ob.GetLayer()):
            return False
        hw = int(ob.GetWidth() / 2)
        s, e = ob.GetStart(), ob.GetEnd()
        n = max(2, int(math.hypot(ToMM(e.x - s.x), ToMM(e.y - s.y)) / 0.05))
        for i in range(n + 1):
            q = pcbnew.VECTOR2I(int(s.x + (e.x - s.x) * i / n), int(s.y + (e.y - s.y) * i / n))
            if p.HitTest(q, hw):
                return True
        return False
    if ka == "via" and kb == "via":
        pa, pb = mmxy(oa.GetPosition()), mmxy(ob.GetPosition())
        return math.hypot(pa[0] - pb[0], pa[1] - pb[1]) <= (ToMM(oa.GetWidth()) + ToMM(ob.GetWidth())) / 2
    if ka == "via" or kb == "via":
        v, t = (oa, ob) if ka == "via" else (ob, oa)
        pv = mmxy(v.GetPosition())
        s, e = mmxy(t.GetStart()), mmxy(t.GetEnd())
        return seg_pt(pv[0], pv[1], s[0], s[1], e[0], e[1]) <= (ToMM(v.GetWidth()) + ToMM(t.GetWidth())) / 2
    if oa.GetLayer() != ob.GetLayer():
        return False
    return seg_seg(mmxy(oa.GetStart()), mmxy(oa.GetEnd()), mmxy(ob.GetStart()), mmxy(ob.GetEnd())) <= (ToMM(oa.GetWidth()) + ToMM(ob.GetWidth())) / 2


def components(items):
    n = len(items)
    parent = list(range(n))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for i in range(n):
        for j in range(i + 1, n):
            if touches(items[i], items[j]):
                parent[find(i)] = find(j)
    groups = {}
    for i in range(n):
        groups.setdefault(find(i), []).append(items[i])
    return list(groups.values())


def raster_component(comp, grid):
    """cells (per layer) covered by a component's copper: used as sources / goals"""
    imgs = [Image.new("L", (grid.w, grid.h), 0) for _ in LAYERS]
    drs = [ImageDraw.Draw(i) for i in imgs]
    for kind, o in comp:
        if kind == "pad":
            bb = o.GetBoundingBox()
            # shrunk by up to 0.1 mm: a track end that only grazes a rounded corner of the bounding box is not a connection
            sh = min(0.1, 0.3 * min(ToMM(bb.GetWidth()), ToMM(bb.GetHeight())))
            a = grid.px(ToMM(bb.GetLeft()) + sh, ToMM(bb.GetTop()) + sh)
            b = grid.px(ToMM(bb.GetRight()) - sh, ToMM(bb.GetBottom()) - sh)
            for li, ly in enumerate(LAYERS):
                if o.IsOnLayer(ly):
                    drs[li].rectangle([a, b], fill=255)
        elif kind == "via":
            cx, cy = grid.px(*mmxy(o.GetPosition()))
            r = ToMM(o.GetWidth()) / 2 / RES
            for dr in drs:
                dr.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
        else:
            li = 0 if o.GetLayer() == pcbnew.F_Cu else 1
            a = grid.px(*mmxy(o.GetStart()))
            b = grid.px(*mmxy(o.GetEnd()))
            drs[li].line([a, b], fill=255, width=max(1, int(round(ToMM(o.GetWidth()) / RES))))
    return [np.array(i) > 0 for i in imgs]


def astar(block, via_block, src, dst, grid):
    """src, dst: boolean arrays [layer][j][i]. Returns a list of (layer, i, j) from a source cell to a goal cell, or None."""
    H, W = grid.h, grid.w
    dstj, dsti = np.nonzero(dst[0] | dst[1])
    if len(dsti) == 0:
        return None
    gx0, gx1, gy0, gy1 = dsti.min(), dsti.max(), dstj.min(), dstj.max()

    def h(i, j):
        dx = max(gx0 - i, 0, i - gx1)
        dy = max(gy0 - j, 0, j - gy1)
        return math.hypot(dx, dy) + (0 if dx == dy == 0 else 0)
    dist = {}
    prev = {}
    pq = []
    for li in range(2):
        js, is_ = np.nonzero(src[li])
        for j, i in zip(js, is_):
            # a source cell is only usable as the start if a track centred there is allowed to exist, or it IS the copper
            dist[(li, i, j)] = 0.0
            heapq.heappush(pq, (h(i, j), 0.0, li, i, j, -1))
    moves = [(1, 0, 1.0), (-1, 0, 1.0), (0, 1, 1.0), (0, -1, 1.0), (1, 1, 1.4142), (1, -1, 1.4142), (-1, 1, 1.4142), (-1, -1, 1.4142)]
    expanded = 0
    while pq:
        f, g, li, i, j, d_in = heapq.heappop(pq)
        if dist.get((li, i, j), 1e18) < g - 1e-9:
            continue
        if dst[li][j, i]:
            path = [(li, i, j)]
            k = (li, i, j)
            while k in prev:
                k = prev[k]
                path.append(k)
            return path[::-1]
        expanded += 1
        if expanded > 900000:
            return None
        for di, (dx, dy, c) in enumerate(moves):
            ni, nj = i + dx, j + dy
            if not (0 <= ni < W and 0 <= nj < H):
                continue
            if block[li][nj, ni] and not (dst[li][nj, ni] or src[li][nj, ni]):
                continue
            ng = g + c + (TURN_COST if d_in >= 0 and d_in != di else 0.0)
            k = (li, ni, nj)
            if ng < dist.get(k, 1e18):
                dist[k] = ng
                prev[k] = (li, i, j)
                heapq.heappush(pq, (ng + h(ni, nj), ng, li, ni, nj, di))
        # a via here?
        oli = 1 - li
        if not via_block[li][j, i] and not via_block[oli][j, i]:
            ng = g + VIA_COST
            k = (oli, i, j)
            if ng < dist.get(k, 1e18):
                dist[k] = ng
                prev[k] = (li, i, j)
                heapq.heappush(pq, (ng + h(i, j), ng, oli, i, j, -1))
    return None


def simplify(path):
    """path of (layer, i, j) -> list of ('seg', layer, (i0, j0), (i1, j1)) and ('via', (i, j))"""
    out = []
    run = [path[0]]
    for a, b in zip(path, path[1:]):
        if a[0] != b[0]:
            out.append(("run", run))
            out.append(("via", (a[1], a[2])))
            run = [b]
        else:
            run.append(b)
    out.append(("run", run))
    res = []
    for kind, v in out:
        if kind == "via":
            res.append(("via", v))
            continue
        layer = v[0][0]
        pts = [(c[1], c[2]) for c in v]
        keep = [pts[0]]
        for k in range(1, len(pts) - 1):
            d1 = (pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1])
            d2 = (pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1])
            if d1 != d2:
                keep.append(pts[k])
        keep.append(pts[-1])
        for p0, p1 in zip(keep, keep[1:]):
            if p0 != p1:
                res.append(("seg", layer, p0, p1))
    return res


def route_pair(board, net, compA, compB, hw_net):
    items = compA + compB
    xs, ys = [], []
    for kind, o in items:
        if kind == "pad":
            bb = o.GetBoundingBox()
            xs += [ToMM(bb.GetLeft()), ToMM(bb.GetRight())]
            ys += [ToMM(bb.GetTop()), ToMM(bb.GetBottom())]
        elif kind == "via":
            p = mmxy(o.GetPosition())
            xs.append(p[0]); ys.append(p[1])
        else:
            for q in (o.GetStart(), o.GetEnd()):
                p = mmxy(q)
                xs.append(p[0]); ys.append(p[1])
    pad = 7.0
    grid = Grid(max(min(xs) - pad, -BX), max(min(ys) - pad, -BY), min(max(xs) + pad, BX), min(max(ys) + pad, BY))
    block = draw_obstacles(board, grid, net, hw_net, False)
    vblock = draw_obstacles(board, grid, net, hw_net, True)
    src = raster_component(compA, grid)
    dst = raster_component(compB, grid)
    path = astar(block, vblock, src, dst, grid)
    if not path:
        return None
    res = simplify(path)
    nid = NETS[net]
    n_t = n_v = 0
    for r in res:
        if r[0] == "via":
            x, y = grid.xy(*r[1])
            v = pcbnew.PCB_VIA(board)
            v.SetPosition(pcbnew.VECTOR2I(mm(x), mm(y)))
            v.SetViaType(pcbnew.VIATYPE_THROUGH)
            v.SetWidth(mm(VIA_D))
            v.SetDrill(mm(VIA_DRILL))
            v.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
            v.SetNet(nid)
            board.Add(v)
            n_v += 1
        else:
            _, layer, p0, p1 = r
            x0, y0 = grid.xy(*p0)
            x1, y1 = grid.xy(*p1)
            t = pcbnew.PCB_TRACK(board)
            t.SetStart(pcbnew.VECTOR2I(mm(x0), mm(y0)))
            t.SetEnd(pcbnew.VECTOR2I(mm(x1), mm(y1)))
            t.SetWidth(mm(2 * hw_net))
            t.SetLayer(LAYERS[layer])
            t.SetNet(nid)
            board.Add(t)
            n_t += 1
    return n_t, n_v, len(path) * RES


def main():
    src, dst = sys.argv[1], sys.argv[2]
    only = sys.argv[3:]
    board = pcbnew.LoadBoard(src)
    NETS.update({str(n.GetNetname()): n for n in board.GetNetInfo().NetsByNetcode().values()})
    names = only or sorted(n for n in NETS if n and n not in ("GND", "V33"))
    total = 0
    for net in names:
        items = copper_of_net(board, net)
        if len(items) < 2:
            continue
        comps = components(items)
        guard = 0
        while len(comps) > 1 and guard < 12:
            guard += 1
            # join the closest pair of components (by bounding boxes' centres: good enough to pick the order)
            def centre(c):
                xs, ys = [], []
                for kind, o in c:
                    p = mmxy(o.GetPosition()) if kind in ("pad", "via") else mmxy(o.GetStart())
                    xs.append(p[0]); ys.append(p[1])
                return sum(xs) / len(xs), sum(ys) / len(ys)
            best = None
            for i in range(len(comps)):
                for j in range(i + 1, len(comps)):
                    a, b = centre(comps[i]), centre(comps[j])
                    d = math.hypot(a[0] - b[0], a[1] - b[1])
                    if best is None or d < best[0]:
                        best = (d, i, j)
            _, i, j = best
            hw = width_for(net) / 2
            res = route_pair(board, net, comps[i], comps[j], hw)
            if res is None:
                print("  %-12s no path between pieces %d and %d (%.1f mm apart)" % (net, i, j, best[0]))
                break
            print("  %-12s joined: %d tracks, %d vias, ~%.1f mm" % (net, res[0], res[1], res[2]))
            total += 1
            comps = components(copper_of_net(board, net))
    board.Save(dst)
    print("complete: %d connections added -> %s" % (total, dst))


if __name__ == "__main__":
    main()
