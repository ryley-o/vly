#!/usr/bin/env python3
"""Build the carrier: generate, route, pour, check, and write the fab files.

    python3 build.py [outdir]        (default: ./out)

Needs KiCad 7 (pcbnew, kicad-cli), Java and a Freerouting 1.9 jar in $FREEROUTING_JAR
(default /tmp/fr/fr.jar), plus xvfb-run because Freerouting opens a window.
Everything is deterministic enough to re-run: the board comes from make_carrier.py,
the autorouter does the copper, and the ground pours are added after routing.
"""
import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(HERE, "out")
FR = os.environ.get("FREEROUTING_JAR", "/tmp/fr/fr.jar")
POWER = ["VSW", "BATP"]          # 0.6 mm; V33 gets 0.4 mm so one track fits between two socket pads
NAME = "vly1-carrier-1b"

os.makedirs(OUT, exist_ok=True)
W = os.path.join(OUT, "work")
os.makedirs(W, exist_ok=True)


def run(cmd, **kw):
    print("+", " ".join(cmd))
    r = subprocess.run(cmd, **kw)
    if r.returncode:
        sys.exit("failed: " + " ".join(cmd))
    return r


# 1. board without zones, to route
unrouted = os.path.join(W, "unrouted.kicad_pcb")
run([sys.executable, os.path.join(HERE, "make_carrier.py"), unrouted])   # with the GND planes: they go to the router as planes

# 2. Specctra export, add the Power class, route
import pcbnew  # noqa: E402

b = pcbnew.LoadBoard(unrouted)
dsn = os.path.join(W, "board.dsn")
assert pcbnew.ExportSpecctraDSN(b, dsn), "DSN export failed (duplicate references?)"
s = open(dsn).read()
m = re.search(r'\(class kicad_default "" (.*?)\n      \(circuit', s, re.S)
names = [n for n in m.group(1).split() if n not in POWER + ["V33"]]
s = s.replace(m.group(0), m.group(0).replace(m.group(1), " ".join(names)))
v33 = ('    (class V33 "" V33\n      (circuit\n        (use_via Via[0-1]_600:300_um)\n      )\n'
       '      (rule\n        (width 400)\n        (clearance 200.1)\n      )\n    )\n')
power = ('    (class Power "" %s\n      (circuit\n        (use_via Via[0-1]_600:300_um)\n      )\n'
         '      (rule\n        (width 600)\n        (clearance 200.1)\n      )\n    )\n') % " ".join(POWER)
i = s.index("  (wiring")
j = s.rindex("  )\n", 0, i)
s = s[:j] + power + v33 + s[j:]
open(dsn, "w").write(s)

ses = os.path.join(W, "board.ses")
pcb = os.path.join(OUT, NAME + ".kicad_pcb")
rpt = os.path.join(OUT, NAME + "-drc.rpt")
BAD = ("unconnected_items", "clearance", "shorting_items", "hole_", "track_", "via_", "copper_edge", "drill", "annular")


def sexp(text):
    """Tiny s-expression reader: lists of strings."""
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
    """Put the Freerouting result on the board as tracks and vias.  (The pcbnew
    Python module cannot import a session file outside the editor.)"""
    tree = sexp(open(path).read())
    routes = [x for x in tree if isinstance(x, list) and x and x[0] == "routes"][0]
    res = [x for x in routes if isinstance(x, list) and x[0] == "resolution"][0]
    unit_nm = {"um": 1000.0, "mm": 1e6}[res[1]] / float(res[2])      # nm per session unit
    netlist = [x for x in routes if isinstance(x, list) and x[0] == "network_out"][0]
    layer_ids = {"F.Cu": pcbnew.F_Cu, "B.Cu": pcbnew.B_Cu}
    nets = {n.GetNetname(): n for n in board.GetNetInfo().NetsByNetcode().values()}
    nt = nv = 0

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
                    t = pcbnew.PCB_TRACK(board)
                    t.SetStart(a_)
                    t.SetEnd(b_)
                    t.SetWidth(int(width))
                    t.SetLayer(layer_ids[layer])
                    t.SetNet(ni)
                    board.Add(t)
                    nt += 1
            elif item[0] == "via":
                m_ = re.match(r"Via\[0-1\]_(\d+):(\d+)_um", item[1])
                v = pcbnew.PCB_VIA(board)
                v.SetPosition(pt(item[2], item[3]))
                v.SetViaType(pcbnew.VIATYPE_THROUGH)
                v.SetWidth(int(m_.group(1)) * 1000)
                v.SetDrill(int(m_.group(2)) * 1000)
                v.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
                v.SetNet(ni)
                board.Add(v)
                nv += 1
    print("imported %d track segments, %d vias" % (nt, nv))


def attempt():
    """One routing run: Freerouting, import, pour, save, DRC.  Returns the number of real errors."""
    if os.path.exists(ses):
        os.remove(ses)
    run(["xvfb-run", "-a", "java", "-jar", FR, "-de", dsn, "-do", ses, "-mp", "60"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    assert os.path.exists(ses), "Freerouting wrote no session file"
    bd = pcbnew.LoadBoard(unrouted)
    import_ses(bd, ses)
    pcbnew.ZONE_FILLER(bd).Fill(bd.Zones())
    bd.Save(pcb)
    b2 = pcbnew.LoadBoard(pcb)
    pcbnew.WriteDRCReport(b2, rpt, pcbnew.EDA_UNITS_MILLIMETRES, True)
    bad = 0
    for line in open(rpt).read().splitlines():
        m = re.match(r"\[(\w+)\]", line)
        if m and m.group(1).startswith(BAD):
            bad += 1
    return bad


for n in range(1, 13):
    bad = attempt()
    print("routing attempt %d: %d real errors" % (n, bad))
    if bad == 0:
        break
else:
    sys.exit("no clean routing in 12 attempts")
print("saved", pcb)
for line in open(rpt).read().splitlines():
    if line.startswith("** Found"):
        print(line)

# 5. fab files
gb = os.path.join(OUT, "gerbers")
shutil.rmtree(gb, ignore_errors=True)
os.makedirs(gb)
layers = "F.Cu,B.Cu,F.Silkscreen,B.Silkscreen,F.Mask,B.Mask,Edge.Cuts"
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

# 6. netlist table and annotated pictures
b3 = pcbnew.LoadBoard(pcb)
with open(os.path.join(OUT, NAME + "-netlist.txt"), "w") as fh:
    for fp in sorted(b3.GetFootprints(), key=lambda f: f.GetReference()):
        if fp.GetReference().startswith("H"):
            continue
        fh.write("%s  %s  (%s)\n" % (fp.GetReference(), fp.GetFPID().GetLibItemName(), fp.GetLayerName()))
        for p in sorted(fp.Pads(), key=lambda p: int(p.GetNumber())):
            fh.write("   pad %-3s %s\n" % (p.GetNumber(), p.GetNetname() or "-"))
run([sys.executable, os.path.join(HERE, "preview.py"), pcb, OUT])
for n in ("layout-front", "layout-rear"):
    run(["node", os.path.join(HERE, "render.cjs"), os.path.join(OUT, n + ".svg"), os.path.join(OUT, n + ".png"), "1500"])
