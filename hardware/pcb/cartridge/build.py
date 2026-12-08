#!/usr/bin/env python3
"""Build the VLY-1 main board: generate, route, pour, check, and write the fab files.

    python3 build.py [outdir] [--reuse]      (default outdir: ./out; --reuse keeps an existing routing session)

Needs KiCad 7 (pcbnew, kicad-cli), Java and a Freerouting 1.9 jar in $FREEROUTING_JAR (default /tmp/fr/fr.jar),
plus xvfb-run because Freerouting opens a window.  The board comes from make_cartridge.py, the autorouter does
the signal copper, the two inner planes (GND, 3.3 V) are poured after routing, then the design-rule check runs.
"""
import csv
import json
import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
REUSE = "--reuse" in sys.argv
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(HERE, "out")
FR = os.environ.get("FREEROUTING_JAR", "/tmp/fr/fr.jar")
NAME = "vly1-cartridge"

os.makedirs(OUT, exist_ok=True)
W = os.path.join(OUT, "work")
os.makedirs(W, exist_ok=True)
sys.path.insert(0, HERE)


def run(cmd, **kw):
    print("+", " ".join(cmd))
    r = subprocess.run(cmd, **kw)
    if r.returncode:
        sys.exit("failed: " + " ".join(cmd))
    return r


# 1. generate the unrouted board
unrouted = os.path.join(W, "unrouted.kicad_pcb")
run([sys.executable, os.path.join(HERE, "make_cartridge.py"), unrouted], stderr=subprocess.DEVNULL)

import pcbnew  # noqa: E402

b = pcbnew.LoadBoard(unrouted)
dsn = os.path.join(W, "board.dsn")
assert pcbnew.ExportSpecctraDSN(b, dsn), "DSN export failed"

ses = os.path.join(W, "board.ses")
pcb = os.path.join(OUT, NAME + ".kicad_pcb")
rpt = os.path.join(OUT, NAME + "-drc.rpt")
BAD = ("unconnected_items", "clearance", "shorting_items", "hole_", "track_", "via_", "copper_edge", "drill",
       "annular", "tracks_crossing", "items_not_allowed")


def sexp(text):
    toks = re.findall(r'\(|\)|"[^"]*"|[^\s()]+', text)
    stack = [[]]
    for t in toks:
        if t == "(":
            stack.append([])
        elif t == ")":
            x = stack.pop()
            stack[-1].append(x)
        else:
            stack[-1].append(t.strip('"'))
    return stack[0][0]


def import_ses(board, path):
    """Put the Freerouting result on the board as tracks and vias."""
    tree = sexp(open(path).read())
    routes = [x for x in tree if isinstance(x, list) and x and x[0] == "routes"][0]
    res = [x for x in routes if isinstance(x, list) and x[0] == "resolution"][0]
    unit_nm = {"um": 1000.0, "mm": 1e6}[res[1]] / float(res[2])
    netlist = [x for x in routes if isinstance(x, list) and x[0] == "network_out"][0]
    layer_ids = {"F.Cu": pcbnew.F_Cu, "In1.Cu": pcbnew.In1_Cu, "In2.Cu": pcbnew.In2_Cu, "B.Cu": pcbnew.B_Cu}
    nets = {n.GetNetname(): n for n in board.GetNetInfo().NetsByNetcode().values()}
    nt = nv = 0
    have_v = {(v.GetPosition().x, v.GetPosition().y, v.GetNetname()) for v in board.GetTracks()
              if v.Type() == pcbnew.PCB_VIA_T}
    have_t = {(t.GetStart().x, t.GetStart().y, t.GetEnd().x, t.GetEnd().y, t.GetLayer()) for t in board.GetTracks()
              if t.Type() == pcbnew.PCB_TRACE_T}

    def close(a, b):
        return abs(a - b) <= 3000

    def pt(x, y):
        return pcbnew.VECTOR2I(int(round(float(x) * unit_nm)), int(round(-float(y) * unit_nm)))

    for net in netlist:
        if not (isinstance(net, list) and net and net[0] == "net"):
            continue
        ni = nets[net[1]]
        for item in net[2:]:
            if item[0] == "wire":
                path_ = [x for x in item if isinstance(x, list) and x[0] == "path"][0]
                layer, width = path_[1], float(path_[2]) * unit_nm
                xy = path_[3:]
                pts_ = [pt(xy[i], xy[i + 1]) for i in range(0, len(xy), 2)]
                for a_, b_ in zip(pts_, pts_[1:]):
                    if any(l_ == layer_ids[layer] and
                           ((close(a_.x, x0_) and close(a_.y, y0_) and close(b_.x, x1_) and close(b_.y, y1_)) or
                            (close(a_.x, x1_) and close(a_.y, y1_) and close(b_.x, x0_) and close(b_.y, y0_)))
                           for (x0_, y0_, x1_, y1_, l_) in have_t):
                        continue          # already on the board (a pre-placed track)
                    t = pcbnew.PCB_TRACK(board)
                    t.SetStart(a_)
                    t.SetEnd(b_)
                    t.SetWidth(int(width))
                    t.SetLayer(layer_ids[layer])
                    t.SetNet(ni)
                    board.Add(t)
                    nt += 1
            elif item[0] == "via":
                m_ = re.match(r"Via\[0-\d\]_(\d+):(\d+)_um", item[1])
                vp = pt(item[2], item[3])
                if any(n_ == net[1] and close(vp.x, x_) and close(vp.y, y_) for (x_, y_, n_) in have_v):
                    continue              # already on the board (a pre-placed via)
                v = pcbnew.PCB_VIA(board)
                v.SetPosition(vp)
                v.SetViaType(pcbnew.VIATYPE_THROUGH)
                v.SetWidth(int(m_.group(1)) * 1000)
                v.SetDrill(int(m_.group(2)) * 1000)
                v.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
                v.SetNet(ni)
                board.Add(v)
                nv += 1
    print("imported %d track segments, %d vias" % (nt, nv))


def count_bad(path):
    cats = {}
    bad = 0
    for line in open(path).read().splitlines():
        m = re.match(r"\[(\w+)\]", line)
        if m and m.group(1).startswith(BAD):
            bad += 1
            cats[m.group(1)] = cats.get(m.group(1), 0) + 1
    return bad, cats


def stitch(bd):
    """every top-side GND copper region needs a via into the rear pour (y >= 9.4 mm): track routing can cut the pour
    into islands, and an island that holds a GND pin would otherwise be an open circuit"""
    fz = [z for z in bd.Zones() if z.GetLayer() == pcbnew.F_Cu and z.GetNetname() == "GND"][0]
    for _ in range(8):
        pcbnew.ZONE_FILLER(bd).Fill(bd.Zones())
        ps = fz.GetFilledPolysList(pcbnew.F_Cu)
        gv = [(pcbnew.ToMM(v.GetPosition().x), -pcbnew.ToMM(v.GetPosition().y)) for v in bd.GetTracks()
              if v.Type() == pcbnew.PCB_VIA_T and v.GetNetname() == "GND"]
        added = 0
        for i in range(ps.OutlineCount()):
            ol = ps.Outline(i)
            if any(y >= 9.4 and ol.PointInside(pcbnew.VECTOR2I(pcbnew.FromMM(x), pcbnew.FromMM(-y))) for x, y in gv):
                continue
            bb = ol.BBox()
            x0, x1 = pcbnew.ToMM(bb.GetLeft()), pcbnew.ToMM(bb.GetRight())
            y0, y1 = -pcbnew.ToMM(bb.GetBottom()), -pcbnew.ToMM(bb.GetTop())
            best = None
            yy = max(y0, 9.4)
            while yy <= y1:
                xx = x0
                while xx <= x1:
                    ok = True
                    for dx, dy in ((0, 0), (.7, 0), (-.7, 0), (0, .7), (0, -.7), (.5, .5), (-.5, .5), (.5, -.5), (-.5, -.5)):
                        if not ol.PointInside(pcbnew.VECTOR2I(pcbnew.FromMM(xx + dx), pcbnew.FromMM(-(yy + dy)))):
                            ok = False
                            break
                    if ok:
                        d = (xx - (x0 + x1) / 2) ** 2 + (yy - (y0 + y1) / 2) ** 2
                        if best is None or d < best[0]:
                            best = (d, xx, yy)
                    xx += 0.4
                yy += 0.4
            if best is None:
                print("stitch: no room for a via in a GND region at x %.1f..%.1f y %.1f..%.1f" % (x0, x1, y0, y1))
                continue
            v = pcbnew.PCB_VIA(bd)
            v.SetPosition(pcbnew.VECTOR2I(pcbnew.FromMM(best[1]), pcbnew.FromMM(-best[2])))
            v.SetViaType(pcbnew.VIATYPE_THROUGH)
            v.SetWidth(pcbnew.FromMM(0.6))
            v.SetDrill(pcbnew.FromMM(0.3))
            v.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
            v.SetNet(fz.GetNet())
            bd.Add(v)
            added += 1
            print("stitch via at %.2f, %.2f" % (best[1], best[2]))
        if not added:
            break


def finish(session):
    bd = pcbnew.LoadBoard(unrouted)
    import_ses(bd, session)
    stitch(bd)
    pcbnew.ZONE_FILLER(bd).Fill(bd.Zones())
    bd.Save(pcb)
    b2 = pcbnew.LoadBoard(pcb)
    pcbnew.WriteDRCReport(b2, rpt, pcbnew.EDA_UNITS_MILLIMETRES, True)
    return count_bad(rpt)


def attempt(n):
    if os.path.exists(ses):
        os.remove(ses)
    run(["xvfb-run", "-a", "java", "-jar", FR, "-de", dsn, "-do", ses, "-mp", "30"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    assert os.path.exists(ses), "Freerouting wrote no session file"
    shutil.copy(ses, os.path.join(W, "board-%d.ses" % n))
    return finish(ses)


if REUSE and os.path.exists(ses):
    bad, cats = finish(ses)
    print("reused session: %d real errors %s" % (bad, cats))
else:
    best = None
    for n in range(1, int(os.environ.get("FR_ATTEMPTS", "1")) + 1):
        bad, cats = attempt(n)
        print("routing attempt %d: %d real errors %s" % (n, bad, cats))
        if best is None or bad < best[0]:
            best = (bad, n)
        if bad == 0:
            break
    else:
        print("no clean routing in the allowed attempts; best was attempt %d with %d errors" % (best[1], best[0]))
        finish(os.path.join(W, "board-%d.ses" % best[1]))
print("saved", pcb)
for line in open(rpt).read().splitlines():
    if line.startswith("** Found"):
        print(line)
if "--nofab" in sys.argv:
    sys.exit(0)

# 3. fab files
gb = os.path.join(OUT, "gerbers")
shutil.rmtree(gb, ignore_errors=True)
os.makedirs(gb)
layers = "F.Cu,B.Cu,F.Silkscreen,B.Silkscreen,F.Mask,B.Mask,F.Paste,B.Paste,Edge.Cuts"
run(["kicad-cli", "pcb", "export", "gerbers", "--output", gb + "/", "--layers", layers,
     "--no-x2", "--subtract-soldermask", pcb])
run(["kicad-cli", "pcb", "export", "drill", "--output", gb + "/", "--format", "excellon",
     "--drill-origin", "absolute", "--excellon-units", "mm", "--excellon-separate-th",
     "--generate-map", "--map-format", "pdf", pcb])
zipf = os.path.join(OUT, NAME + "-gerbers.zip")
if os.path.exists(zipf):
    os.remove(zipf)
shutil.make_archive(zipf[:-4], "zip", gb)
print("wrote", zipf)

# 4. BOM and pick-and-place for the factory (surface-mount parts only)
parts = json.load(open(unrouted.replace(".kicad_pcb", "-parts.json")))
pos = os.path.join(W, "pos.csv")
run(["kicad-cli", "pcb", "export", "pos", "--format", "csv", "--units", "mm", "--side", "both", "-o", pos, pcb])
rows = list(csv.DictReader(open(pos)))
rot_fix = json.load(open(os.path.join(HERE, "jlc_rotations.json"))) if os.path.exists(
    os.path.join(HERE, "jlc_rotations.json")) else {}
with open(os.path.join(OUT, NAME + "-cpl.csv"), "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["Designator", "Mid X", "Mid Y", "Layer", "Rotation"])
    for r in rows:
        ref = r["Ref"]
        p = parts.get(ref)
        if not p or not p["assemble"] or not p["lcsc"]:
            continue
        rot = (float(r["Rot"]) + float(rot_fix.get(p["fp"], 0))) % 360
        w.writerow([ref, "%.4fmm" % float(r["PosX"]), "%.4fmm" % float(r["PosY"]),
                    "Top" if r["Side"] == "top" else "Bottom", "%.0f" % rot])
groups = {}
for ref, p in parts.items():
    if p["assemble"] and p["lcsc"]:
        groups.setdefault((p["value"], p["fp"], p["lcsc"]), []).append(ref)


def refkey(s):
    m_ = re.match(r"([A-Za-z]+)(\d+)", s)
    return (m_.group(1), int(m_.group(2))) if m_ else (s, 0)


with open(os.path.join(OUT, NAME + "-bom.csv"), "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["Comment", "Designator", "Footprint", "LCSC Part #"])
    for (val, fp, lc), refs in sorted(groups.items(), key=lambda kv: refkey(sorted(kv[1], key=refkey)[0])):
        w.writerow([val, ",".join(sorted(refs, key=refkey)), fp, lc])
print("wrote BOM (%d lines) and CPL" % len(groups))

# 5. netlist table and previews
b3 = pcbnew.LoadBoard(pcb)
with open(os.path.join(OUT, NAME + "-netlist.txt"), "w") as fh:
    for fp in sorted(b3.GetFootprints(), key=lambda f: refkey(f.GetReference())):
        fh.write("%s  %s  (%s)\n" % (fp.GetReference(), fp.GetFPID().GetLibItemName(), fp.GetLayerName()))
        for p in fp.Pads():
            fh.write("   pad %-3s %s\n" % (p.GetNumber(), p.GetNetname() or "-"))
for side, lay in (("front", "F.Cu,F.Silkscreen,F.Mask,Edge.Cuts"), ("rear", "B.Cu,B.Silkscreen,B.Mask,Edge.Cuts")):
    svg = os.path.join(OUT, "layout-%s.svg" % side)
    cmd = ["kicad-cli", "pcb", "export", "svg", "--layers", lay, "--page-size-mode", "2", "--exclude-drawing-sheet",
           "-o", svg, pcb]
    if side == "rear":
        cmd.insert(-3, "--mirror")
    run(cmd, stdout=subprocess.DEVNULL)
    run(["node", os.path.join(HERE, "render.cjs"), svg, os.path.join(OUT, "layout-%s.png" % side), "1800"])
