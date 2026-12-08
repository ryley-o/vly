#!/usr/bin/env python3
"""Build the VLY-1 main board: generate, route, pour, check, and write the fab files.

    python3 build.py [outdir] [--reuse]      (default outdir: ./out; --reuse keeps an existing routing session)
    FR_RESUME=routed.kicad_pcb python3 build.py ...     (continue from a partly routed board instead of from nothing)

Needs KiCad 7 (pcbnew, kicad-cli), Java and a Freerouting 1.9 jar in $FREEROUTING_JAR (default /tmp/fr/fr.jar),
plus xvfb-run because Freerouting opens a window.  The board comes from make_main.py, the autorouter does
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
POWER = ["VSYS", "BATP", "VBUS", "V11", "L_A", "L_B", "SW_BL", "LEDA", "SPK_P", "SPK_N", "VREG_LX"]
NAME = "vly1-main"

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
run([sys.executable, os.path.join(HERE, "make_main.py"), unrouted], stderr=subprocess.DEVNULL)

import pcbnew  # noqa: E402

b = pcbnew.LoadBoard(unrouted)
dsn = os.path.join(W, "board.dsn")
# FR_RESUME=<routed .kicad_pcb>: hand the router a board that is already partly routed, so it keeps that copper and only has to
# finish the rest (the result is still imported onto the freshly generated board below, so nothing is duplicated)
RESUME = os.environ.get("FR_RESUME")
assert pcbnew.ExportSpecctraDSN(pcbnew.LoadBoard(RESUME) if RESUME else b, dsn), "DSN export failed"

# 2. add the Power net class, remove it from the default class
s = open(dsn).read()
# the inner layers are the GND and 3.3 V planes: tell the router they are power layers, so signals stay on F.Cu and B.Cu
# (otherwise tracks on them cut the planes into islands)
NL = int(os.environ.get("LAYERS", "4"))                    # 4: F, GND, 3.3 V, B   6: F, GND, signal, signal, 3.3 V, B
PLANES = ("In1.Cu", "In2.Cu") if NL == 4 else ("In1.Cu", "In4.Cu")
VIA = "Via[0-%d]" % (NL - 1)
for ly in PLANES:
    s = s.replace("(layer %s\n      (type signal)" % ly, "(layer %s\n      (type power)" % ly)
assert s.count("(type power)") == 2
m = re.search(r'\(class kicad_default "" (.*?)\n      \(circuit', s, re.S)
names = [n for n in m.group(1).split() if n not in POWER]
s = s.replace(m.group(0), m.group(0).replace(m.group(1), " ".join(names)))
# Net classes come from the project file next to the board (unrouted.kicad_pcb has one). A board loaded without it (FR_RESUME) would
# export KiCad's defaults (0.2 mm track and clearance, 0.6 / 0.3 via), so write the intended numbers into the DSN either way:
# 0.127 mm (5 mil) track, 0.1 mm clearance, 0.5 / 0.25 via (JLCPCB's 4-layer limits are 0.09 / 0.09). SIG_W and SIG_CLR (um) are knobs.
SIG_W = os.environ.get("SIG_W", "127")
SIG_CLR = os.environ.get("SIG_CLR", "100.1")
dflt = re.search(r'\(class kicad_default "" .*?\n    \)\n', s, re.S)
assert dflt, "default class not found"
blk = dflt.group(0)
blk2 = blk.replace("Via[0-%d]_600:300_um" % (NL - 1), VIA + "_500:250_um")
blk2 = re.sub(r"\(width \d+\)", "(width %s)" % SIG_W, blk2)
blk2 = re.sub(r"\(clearance [\d.]+\)", "(clearance %s)" % SIG_CLR, blk2)
s = s.replace(blk, blk2)
s = re.sub(r"(\n    \(rule\n      \(width )\d+(\)\n      \(clearance )[\d.]+(\)\n      \(clearance )[\d.]+( \(type default_smd\)\))",
           lambda m_: m_.group(1) + SIG_W + m_.group(2) + SIG_CLR + m_.group(3) + SIG_CLR + m_.group(4), s)
# Net classes. The default class (0.15 track, 0.1 clearance) takes every signal. Power nets are wider; the two core-supply nets
# (V11 and VREG_LX carry the RP2350's own regulator current, a few hundred mA at most) can be narrower.
# Knobs for routing experiments: PWR_W, PWR_CLR (um), MID_NETS (comma list), MID_W (um).
PWR_W = os.environ.get("PWR_W", "300")
PWR_CLR = os.environ.get("PWR_CLR", "100.1")
MID = [n for n in os.environ.get("MID_NETS", "V11,VREG_LX").split(",") if n]
MID_W = os.environ.get("MID_W", "200")
POWER_ONLY = [n for n in POWER if n not in MID]
power = ('    (class Power "" %s\n      (circuit\n        (use_via %s_500:250_um)\n      )\n'
         '      (rule\n        (width %s)\n        (clearance %s)\n      )\n    )\n') % (" ".join(POWER_ONLY), VIA, PWR_W, PWR_CLR)
if MID:
    power += ('    (class Mid "" %s\n      (circuit\n        (use_via %s_500:250_um)\n      )\n'
              '      (rule\n        (width %s)\n        (clearance %s)\n      )\n    )\n') % (" ".join(MID), VIA, MID_W, PWR_CLR)
i = s.index("  (wiring")
j = s.rindex("  )\n", 0, i)
s = s[:j] + power + s[j:]
open(dsn, "w").write(s)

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
    layer_ids = {"F.Cu": pcbnew.F_Cu, "In1.Cu": pcbnew.In1_Cu, "In2.Cu": pcbnew.In2_Cu, "In3.Cu": pcbnew.In3_Cu,
                 "In4.Cu": pcbnew.In4_Cu, "B.Cu": pcbnew.B_Cu}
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


def finish(session):
    bd = pcbnew.LoadBoard(unrouted)
    import_ses(bd, session)
    pcbnew.ZONE_FILLER(bd).Fill(bd.Zones())
    bd.Save(pcb)
    b2 = pcbnew.LoadBoard(pcb)
    pcbnew.WriteDRCReport(b2, rpt, pcbnew.EDA_UNITS_MILLIMETRES, True)
    return count_bad(rpt)


def attempt(n):
    if os.path.exists(ses):
        os.remove(ses)
    run(["xvfb-run", "-a", "java", "-jar", FR, "-de", dsn, "-do", ses, "-mp", os.environ.get("FR_PASSES", "30")],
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
layers = ("F.Cu,In1.Cu,In2.Cu,B.Cu" if NL == 4 else "F.Cu,In1.Cu,In2.Cu,In3.Cu,In4.Cu,B.Cu") + ",F.Silkscreen,B.Silkscreen,F.Mask,B.Mask,F.Paste,B.Paste,Edge.Cuts"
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
