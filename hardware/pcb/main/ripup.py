#!/usr/bin/env python3
"""Rip-up and re-route for the last open connections of a Freerouting result.

    python3 ripup.py routed.kicad_pcb unrouted.kicad_pcb out.kicad_pcb [net ...]

complete.py can only join pieces through free space; on a dense board the free space is exactly what is missing.  This
script does what a router does in its later passes, but on the real board with real clearances:

  1. find the nets that are still in more than one piece (or take the nets named on the command line);
  2. for such a net, search a path that is allowed to cross other nets' *tracks* at a high price (pads, vias, drills and the
     board edge stay forbidden) and note which nets it crosses;
  3. rip those nets up (everything Freerouting laid for them), lay the new path, then re-route the ripped nets with the
     ordinary hard-obstacle search; one that does not fit is ripped through its own blockers in turn.

Items that already exist in the unrouted board (pad stubs, plane fan-out stubs and vias) are never ripped.  The price of
crossing a net grows each time that net is ripped, so the search settles instead of swapping the same two nets back and forth.
"""
import math
import sys
import numpy as np
import pcbnew
from PIL import Image, ImageDraw
from pcbnew import FromMM as mm, ToMM

import complete as C
from complete import RES, LAYERS, Grid, mmxy

PLANE_NETS = ("GND", "V33")
CROSS_COST = 60.0            # cells: price of one cell of track under another net's track (a 0.05 mm step)
HISTORY_COST = 40.0          # extra per earlier rip of the same net
MAX_OPS = 80


def sig(t):
    """geometry key of a track or via, independent of the order of its end points"""
    if t.Type() == pcbnew.PCB_VIA_T:
        p = t.GetPosition()
        return ("V", t.GetNetname(), round(ToMM(p.x), 3), round(ToMM(p.y), 3))
    a = (round(ToMM(t.GetStart().x), 3), round(ToMM(t.GetStart().y), 3))
    b = (round(ToMM(t.GetEnd().x), 3), round(ToMM(t.GetEnd().y), 3))
    return ("T", t.GetNetname(), t.GetLayer(), min(a, b), max(a, b))


def draw_obstacles_ids(board, grid, net, hw, via_mode, netids):
    """like complete.draw_obstacles, but tracks of other nets are not obstacles: they are returned as an integer
    array [layer][j][i] holding the id of the net whose (grown) track covers the cell, 0 for none"""
    grow = (C.VIA_D / 2 if via_mode else hw) + C.CLR + C.MARGIN
    imgs = [Image.new("I", (grid.w, grid.h), 0) for _ in LAYERS]
    drs = [ImageDraw.Draw(i) for i in imgs]
    for t in board.GetTracks():
        if t.Type() == pcbnew.PCB_VIA_T or t.GetNetname() == net:
            continue
        li = 0 if t.GetLayer() == pcbnew.F_Cu else 1 if t.GetLayer() == pcbnew.B_Cu else None
        if li is None:
            continue
        a = grid.px(ToMM(t.GetStart().x), ToMM(t.GetStart().y))
        b = grid.px(ToMM(t.GetEnd().x), ToMM(t.GetEnd().y))
        wpx = (ToMM(t.GetWidth()) + 2 * grow) / RES
        nid = netids[t.GetNetname()]
        drs[li].line([a, b], fill=nid, width=max(1, int(round(wpx))))
        r = wpx / 2
        for q in (a, b):
            drs[li].ellipse([q[0] - r, q[1] - r, q[0] + r, q[1] + r], fill=nid)
    return [np.array(i) for i in imgs]


def astar_soft(block, via_block, cost, src, dst, grid):
    """A* like complete.astar; `cost[layer][j][i]` is added for entering a cell (the price of crossing a track)"""
    import heapq
    H, W = grid.h, grid.w
    dstj, dsti = np.nonzero(dst[0] | dst[1])
    if len(dsti) == 0:
        return None
    gx0, gx1, gy0, gy1 = dsti.min(), dsti.max(), dstj.min(), dstj.max()

    def h(i, j):
        return math.hypot(max(gx0 - i, 0, i - gx1), max(gy0 - j, 0, j - gy1))
    dist, prev, pq = {}, {}, []
    for li in range(2):
        js, is_ = np.nonzero(src[li])
        for j, i in zip(js, is_):
            dist[(li, i, j)] = 0.0
            heapq.heappush(pq, (h(i, j), 0.0, li, i, j, -1))
    moves = [(1, 0, 1.0), (-1, 0, 1.0), (0, 1, 1.0), (0, -1, 1.0), (1, 1, 1.4142), (1, -1, 1.4142), (-1, 1, 1.4142),
             (-1, -1, 1.4142)]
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
        if expanded > 1500000:
            return None
        for di, (dx, dy, c) in enumerate(moves):
            ni, nj = i + dx, j + dy
            if not (0 <= ni < W and 0 <= nj < H):
                continue
            if block[li][nj, ni] and not (dst[li][nj, ni] or src[li][nj, ni]):
                continue
            ng = g + c + cost[li][nj, ni] + (C.TURN_COST if d_in >= 0 and d_in != di else 0.0)
            k = (li, ni, nj)
            if ng < dist.get(k, 1e18):
                dist[k] = ng
                prev[k] = (li, i, j)
                heapq.heappush(pq, (ng + h(ni, nj), ng, li, ni, nj, di))
        oli = 1 - li
        if not via_block[li][j, i] and not via_block[oli][j, i] and cost[li][j, i] == 0 and cost[oli][j, i] == 0:
            ng = g + C.VIA_COST
            k = (oli, i, j)
            if ng < dist.get(k, 1e18):
                dist[k] = ng
                prev[k] = (li, i, j)
                heapq.heappush(pq, (ng + h(i, j), ng, oli, i, j, -1))
    return None


def write_path(board, net, grid, path, hw):
    nid = C.NETS[net]
    for r in C.simplify(path):
        if r[0] == "via":
            x, y = map(float, grid.xy(*r[1]))
            v = pcbnew.PCB_VIA(board)
            v.SetPosition(pcbnew.VECTOR2I(mm(x), mm(y)))
            v.SetViaType(pcbnew.VIATYPE_THROUGH)
            v.SetWidth(mm(C.VIA_D))
            v.SetDrill(mm(C.VIA_DRILL))
            v.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
            v.SetNet(nid)
            board.Add(v)
        else:
            _, layer, p0, p1 = r
            x0, y0 = map(float, grid.xy(*p0))
            x1, y1 = map(float, grid.xy(*p1))
            t = pcbnew.PCB_TRACK(board)
            t.SetStart(pcbnew.VECTOR2I(mm(x0), mm(y0)))
            t.SetEnd(pcbnew.VECTOR2I(mm(x1), mm(y1)))
            t.SetWidth(mm(2 * hw))
            t.SetLayer(LAYERS[layer])
            t.SetNet(nid)
            board.Add(t)


def window(items, pad=8.0):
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
    return Grid(max(min(xs) - pad, -C.BX), max(min(ys) - pad, -C.BY), min(max(xs) + pad, C.BX), min(max(ys) + pad, C.BY))


class Ripper:
    def __init__(self, board, fixed):
        self.board = board
        self.fixed = fixed
        self.history = {}
        self.removed = []
        self.extra = None
        self.scope = None
        names = sorted(str(n.GetNetname()) for n in board.GetNetInfo().NetsByNetcode().values())
        self.netids = {n: i + 1 for i, n in enumerate(names)}
        self.byid = {i: n for n, i in self.netids.items()}

    def pieces(self, net):
        items = C.copper_of_net(self.board, net)
        if self.scope:                                  # only the pads of these parts count (preroute: the USB-C corner)
            items = [it for it in items
                     if it[0] != "pad" or pcbnew.Cast_to_FOOTPRINT(it[1].GetParentFootprint()).GetReference() in self.scope]
        return C.components(items) if len(items) > 1 else [items]

    def closest_pair(self, comps):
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
        return best

    def rip(self, net):
        n = 0
        for t in list(self.board.GetTracks()):
            if t.GetNetname() == net and sig(t) not in self.fixed:
                self.board.Remove(t)
                self.removed.append(t)             # keep the wrappers alive: pcbnew crashes if they are collected
                n += 1
        self.history[net] = self.history.get(net, 0) + 1
        return n

    def hard(self, net, A, B):
        hw = C.width_for(net) / 2
        grid = window(A + B)
        block = C.draw_obstacles(self.board, grid, net, hw, False)
        vblock = C.draw_obstacles(self.board, grid, net, hw, True)
        if self.extra is not None:                      # optional extra keep-outs (preroute: the escape lanes of the big IC)
            eb, ev = self.extra(grid, net, hw)
            block = [a | b for a, b in zip(block, eb)]
            vblock = [a | b for a, b in zip(vblock, ev)]
        path = C.astar(block, vblock, C.raster_component(A, grid), C.raster_component(B, grid), grid)
        if not path or len(path) < 3:
            return False
        write_path(self.board, net, grid, path, hw)
        return True

    def soft(self, net, A, B):
        """path through other nets' tracks; returns the set of nets it crosses, or None"""
        hw = C.width_for(net) / 2
        grid = window(A + B, 10.0)
        block = C.draw_obstacles(self.board, grid, net, hw, False, tracks=False)
        vblock = C.draw_obstacles(self.board, grid, net, hw, True, tracks=False)
        ids = draw_obstacles_ids(self.board, grid, net, hw, False, self.netids)
        cost = []
        for li in range(2):
            c = np.zeros(ids[li].shape, dtype=np.float32)
            nz = ids[li] > 0
            c[nz] = CROSS_COST
            for nid in np.unique(ids[li][nz]):
                c[ids[li] == nid] += HISTORY_COST * self.history.get(self.byid[int(nid)], 0)
                if self.byid[int(nid)] in PLANE_NETS:
                    c[ids[li] == nid] += 1e6
            cost.append(c)
        path = astar_soft(block, vblock, cost, C.raster_component(A, grid), C.raster_component(B, grid), grid)
        if not path or len(path) < 3:
            return None
        crossed = set()
        for (li, i, j) in path:
            v = int(ids[li][j, i])
            if v:
                crossed.add(self.byid[v])
        return crossed, grid, path, hw

    def connect(self, net, log):
        """make `net` one piece; returns True when done"""
        guard = 0
        while guard < 20:
            guard += 1
            comps = self.pieces(net)
            if len(comps) <= 1:
                return True
            _, i, j = self.closest_pair(comps)
            if self.hard(net, comps[i], comps[j]):
                continue
            return False
        return False


def main():
    routed, unrouted, out = sys.argv[1:4]
    only = sys.argv[4:]
    board = pcbnew.LoadBoard(routed)
    C.NETS.update({str(n.GetNetname()): n for n in board.GetNetInfo().NetsByNetcode().values()})
    base = pcbnew.LoadBoard(unrouted)
    fixed = {sig(t) for t in base.GetTracks()}
    R = Ripper(board, fixed)
    names = only or sorted(n for n in C.NETS if n and n not in PLANE_NETS)
    todo = [n for n in names if len(R.pieces(n)) > 1]
    print("open nets: %s" % (", ".join(todo) or "none"))
    ops = 0
    tries = {}
    while todo and ops < MAX_OPS:
        net = todo.pop(0)
        if R.connect(net, print):
            print("  %-12s connected" % net)
            continue
        tries[net] = tries.get(net, 0) + 1
        if tries[net] > 4:
            print("  %-12s given up after 4 rip-up rounds" % net)
            continue
        comps = R.pieces(net)
        _, i, j = R.closest_pair(comps)
        res = R.soft(net, comps[i], comps[j])
        ops += 1
        if res is None:
            print("  %-12s no path even through other tracks" % net)
            continue
        crossed, grid, path, hw = res
        print("  %-12s crosses %s -> ripping them" % (net, ", ".join(sorted(crossed)) or "nothing"))
        for c in crossed:
            R.rip(c)
        write_path(board, net, grid, path, hw)
        todo = [c for c in sorted(crossed) if c not in todo] + [net] + todo     # the ripped nets first, then finish this one
    left = [n for n in names if len(R.pieces(n)) > 1]
    board.Save(out)
    print("ripup: %d nets still open (%s) -> %s" % (len(left), ", ".join(left), out))


if __name__ == "__main__":
    main()
