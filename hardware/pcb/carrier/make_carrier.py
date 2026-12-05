#!/usr/bin/env python3
"""VLY-1 stage 1B carrier board generator.

Builds carrier.kicad_pcb with KiCad's pcbnew Python API: parts, nets, outline,
silkscreen and mounting holes.  Routing (Freerouting) and outputs (Gerber, drill,
DRC, pictures) are done by build.sh, which calls this script first.

Coordinates in this file are "front view, y up", the same frame as the shell
(vly1-maker-shell.scad, one global mirror aside).  KiCad's own y axis points
down, so every position goes through P().  The display plugs into the FRONT
face; the Pico, the boost and amplifier modules, the terminals and the wire
pads are all on the REAR face (B.Cu), so the display covers nothing but its
own socket.

Usage: make_carrier.py out.kicad_pcb
"""
import sys
import pcbnew
from pcbnew import FromMM as mm, ToMM

FP = "/usr/share/kicad/footprints/"
PITCH = 2.54

# ---------------------------------------------------------------- board
BX0, BX1 = -48.3, 48.3          # board outline, front view
BY0, BY1 = -45.0, 55.0
CH = 2.5                        # corner chamfer
DISP_C = (0.0, 22.0)            # display PCB centre
HOLE_DX, HOLE_DY = 45.72, 30.48 # display mounting holes (91.44 x 60.96, M2.5)
EXTRA_HOLES = [(-44.5, -41.0), (44.5, -41.0)]   # lower corners: shell posts, USB strain relief

# Pico 2 (rear face, USB down).  Front view: pin 1 bottom left, pin 20 top left,
# pin 21 top right, pin 40 bottom right.
PICO_X = 0.0
PICO_Y0 = -42.2                 # y of pins 1 and 40 (first row), 2.6 mm above the USB face
PICO_COL = 8.89                 # 17.78 mm between the two rows

# Display header (front face), pins top to bottom
DISP_X = -45.2
DISP_Y0 = 46.13
DISP_PINS = ["D7", "D6", "D5", "D4", "D3", "D2", "D1", "D0",
             None, None, None, None,               # touch: not used
             "LITE", "RST", "V33", "WR", "CD", "CS", "V33", "GND"]
DISP_LABEL = ["D7", "D6", "D5", "D4", "D3", "D2", "D1", "D0",
              "", "", "", "", "Lite", "RST", "RD", "WR", "C/D", "CS", "Vin", "GND"]

# Pico pin number -> net (None = not connected)
PICO = {1: None, 2: None, 3: "GND", 4: "UP", 5: "DOWN", 6: "LEFT", 7: "RIGHT", 8: "GND",
        9: "A", 10: "B", 11: "START", 12: "SELECT", 13: "GND",
        14: "D0", 15: "D1", 16: "D2", 17: "D3", 18: "GND", 19: "D4", 20: "D5",
        21: "D6", 22: "D7", 23: "GND", 24: "WR", 25: "CD", 26: "CS", 27: "RST", 28: "GND",
        29: "LITE", 30: None, 31: "AUDRAW", 32: None, 33: "GND", 34: None, 35: None,
        36: None, 37: None, 38: "GND", 39: "VSW", 40: None}
PICO_NAME = {1: "GP0", 2: "GP1", 3: "GND", 4: "GP2", 5: "GP3", 6: "GP4", 7: "GP5", 8: "GND",
             9: "GP6", 10: "GP7", 11: "GP8", 12: "GP9", 13: "GND", 14: "GP10", 15: "GP11",
             16: "GP12", 17: "GP13", 18: "GND", 19: "GP14", 20: "GP15", 21: "GP16", 22: "GP17",
             23: "GND", 24: "GP18", 25: "GP19", 26: "GP20", 27: "GP21", 28: "GND", 29: "GP22",
             30: "RUN", 31: "GP26", 32: "GP27", 33: "AGND", 34: "GP28", 35: "VREF", 36: "3V3",
             37: "3V3EN", 38: "GND", 39: "VSYS", 40: "VBUS"}

NETS = ["GND", "V33", "VSW", "BATP", "AUDRAW", "AUDIN", "D0", "D1", "D2", "D3", "D4", "D5", "D6",
        "D7", "WR", "CD", "CS", "RST", "LITE", "UP", "DOWN", "LEFT", "RIGHT", "A", "B", "START",
        "SELECT"]

board = pcbnew.BOARD()
nets = {}


def P(x, y):
    return pcbnew.VECTOR2I(mm(x), mm(-y))


def net(name):
    if name is None:
        return None
    if name not in nets:
        n = pcbnew.NETINFO_ITEM(board, name)
        board.Add(n)
        nets[name] = n
    return nets[name]


for n in NETS:
    net(n)


def load(lib, name):
    return pcbnew.FootprintLoad(FP + lib + ".pretty", name)


def place(lib, name, ref, x, y, rot=0.0, rear=True, hide_ref=False):
    """Place a footprint with its origin (pad 1) at (x, y) (front view, y up).
    The pad pattern is rotated by rot (counter-clockwise, seen from the FRONT of
    the board), the same on both faces.  A flipped footprint reports its own angle
    in a mirrored sense, so the angle is searched until the pad 1 -> pad 2 vector
    is the one wanted."""
    import math
    f = load(lib, name)
    f.SetReference(ref)
    f.SetPosition(P(x, y))
    board.Add(f)                            # Flip needs the footprint to be on a board
    pads = list(f.Pads())
    loc = None
    if len(pads) >= 2:
        loc = (ToMM(pads[1].GetPosition().x - pads[0].GetPosition().x),
               ToMM(pads[1].GetPosition().y - pads[0].GetPosition().y))   # local, KiCad y down
    if rear:
        f.Flip(f.GetPosition(), True)       # onto B.Cu
    if loc is not None:
        r = math.radians(rot)
        want = (loc[0] * math.cos(r) + loc[1] * math.sin(r), -loc[0] * math.sin(r) + loc[1] * math.cos(r))
        for a in (rot, rot + 180, rot + 90, rot + 270):
            f.SetOrientationDegrees(a)
            q = list(f.Pads())
            got = (ToMM(q[1].GetPosition().x - q[0].GetPosition().x), ToMM(q[1].GetPosition().y - q[0].GetPosition().y))
            if abs(got[0] - want[0]) < 0.01 and abs(got[1] - want[1]) < 0.01:
                break
        else:
            raise RuntimeError("no orientation matches for " + ref)
    f.Value().SetVisible(False)
    f.Reference().SetVisible(not hide_ref)
    f.Reference().SetTextSize(pcbnew.VECTOR2I(mm(0.9), mm(0.9)))
    f.Reference().SetTextThickness(mm(0.15))
    return f


def pad_xy(f, num):
    for p in f.Pads():
        if p.GetNumber() == str(num):
            c = p.GetPosition()
            return (ToMM(c.x), -ToMM(c.y))
    raise KeyError(num)


def set_nets(f, mapping):
    for p in f.Pads():
        nm = mapping.get(p.GetNumber())
        if nm:
            p.SetNet(net(nm))


def approx(a, b, tol=0.02):
    return abs(a[0] - b[0]) < tol and abs(a[1] - b[1]) < tol


# ---------------------------------------------------------------- outline
def line(layer, x0, y0, x1, y1, w=0.1):
    s = pcbnew.PCB_SHAPE(board)
    s.SetShape(pcbnew.SHAPE_T_SEGMENT)
    s.SetLayer(layer)
    s.SetStart(P(x0, y0))
    s.SetEnd(P(x1, y1))
    s.SetWidth(mm(w))
    board.Add(s)


def rect_silk(layer, x0, y0, x1, y1, w=0.15):
    for a, b in [((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))]:
        line(layer, a[0], a[1], b[0], b[1], w)


pts = [(BX0 + CH, BY0), (BX1 - CH, BY0), (BX1, BY0 + CH), (BX1, BY1 - CH), (BX1 - CH, BY1),
       (BX0 + CH, BY1), (BX0, BY1 - CH), (BX0, BY0 + CH)]
for i in range(len(pts)):
    a, b = pts[i], pts[(i + 1) % len(pts)]
    line(pcbnew.Edge_Cuts, a[0], a[1], b[0], b[1], 0.1)


def text(s, x, y, layer, size=1.0, rot=0.0, thick=0.15, justify=None):
    t = pcbnew.PCB_TEXT(board)
    t.SetText(s)
    t.SetLayer(layer)
    t.SetTextSize(pcbnew.VECTOR2I(mm(size), mm(size)))
    t.SetTextThickness(mm(thick))
    t.SetPosition(P(x, y))
    t.SetTextAngleDegrees(rot)
    if layer == pcbnew.B_SilkS:
        t.SetMirrored(True)
    if justify == "L":
        t.SetHorizJustify(pcbnew.GR_TEXT_H_ALIGN_LEFT if layer == pcbnew.F_SilkS else pcbnew.GR_TEXT_H_ALIGN_RIGHT)
    elif justify == "R":
        t.SetHorizJustify(pcbnew.GR_TEXT_H_ALIGN_RIGHT if layer == pcbnew.F_SilkS else pcbnew.GR_TEXT_H_ALIGN_LEFT)
    board.Add(t)
    return t


def rear_text(s, x, y, size=1.0, rot=0.0, thick=0.15, justify=None):
    return text(s, x, y, pcbnew.B_SilkS, size, rot, thick, justify)


def front_text(s, x, y, size=1.0, rot=0.0, thick=0.15, justify=None):
    return text(s, x, y, pcbnew.F_SilkS, size, rot, thick, justify)


# ---------------------------------------------------------------- mounting holes
NH = [0]


def npth(x, y, drill=2.7):
    f = pcbnew.FootprintLoad(FP + "MountingHole.pretty", "MountingHole_2.7mm_M2.5")
    f.SetPosition(P(x, y))
    NH[0] += 1
    f.SetReference("H%d" % NH[0])
    f.Reference().SetVisible(False)
    f.Value().SetVisible(False)
    board.Add(f)
    return f


for sx in (-1, 1):
    for sy in (-1, 1):
        npth(DISP_C[0] + sx * HOLE_DX, DISP_C[1] + sy * HOLE_DY)
for (x, y) in EXTRA_HOLES:
    npth(x, y)

# ---------------------------------------------------------------- display socket (front face)
J_DISP = place("Connector_PinSocket_2.54mm", "PinSocket_1x20_P2.54mm_Vertical", "J1", DISP_X, DISP_Y0,
               rot=0, rear=False, hide_ref=True)
set_nets(J_DISP, {str(i + 1): n for i, n in enumerate(DISP_PINS) if n})
for i in range(20):
    assert approx(pad_xy(J_DISP, i + 1), (DISP_X, DISP_Y0 - i * PITCH)), ("display pad", i + 1, pad_xy(J_DISP, i + 1))
front_text("DISPLAY SOCKET", DISP_X + 7.0, DISP_Y0 + 3.4, 0.9, 0, justify="L")
for i, lab in enumerate(DISP_LABEL):
    if lab:
        front_text(lab, DISP_X + 2.2, DISP_Y0 - i * PITCH, 0.8, 0, justify="L")

# ---------------------------------------------------------------- Pico 2 sockets (rear face)
# left column: pins 1..20 bottom to top  -> footprint rotated 180 so pad 1 is at the bottom
PL = place("Connector_PinSocket_2.54mm", "PinSocket_1x20_P2.54mm_Vertical", "J2", PICO_X - PICO_COL, PICO_Y0,
           rot=180, rear=True, hide_ref=True)
# right column: pins 21..40 top to bottom (pad 1 = Pico pin 21 at the top)
PR = place("Connector_PinSocket_2.54mm", "PinSocket_1x20_P2.54mm_Vertical", "J3", PICO_X + PICO_COL,
           PICO_Y0 + 19 * PITCH, rot=0, rear=True, hide_ref=True)
set_nets(PL, {str(k): PICO[k] for k in range(1, 21)})
set_nets(PR, {str(k - 20): PICO[k] for k in range(21, 41)})
for k in range(1, 21):
    assert approx(pad_xy(PL, k), (PICO_X - PICO_COL, PICO_Y0 + (k - 1) * PITCH)), ("pico L", k, pad_xy(PL, k))
for k in range(21, 41):
    assert approx(pad_xy(PR, k - 20), (PICO_X + PICO_COL, PICO_Y0 + 19 * PITCH - (k - 21) * PITCH)), ("pico R", k)

# pico outline on the rear silkscreen: 21 x 51, USB end down; top view with the USB at the bottom
pico_top = PICO_Y0 - 1.4 + 51.0     # board edge opposite the USB
pico_bot = PICO_Y0 - 1.4            # PCB edge at the USB end
rect_silk(pcbnew.B_SilkS, PICO_X - 10.5, pico_bot, PICO_X + 10.5, pico_top, 0.2)
rect_silk(pcbnew.B_SilkS, PICO_X - 4.0, pico_bot - 1.2, PICO_X + 4.0, pico_bot + 0.3, 0.2)
rear_text("USB", PICO_X, pico_bot - 2.4, 1.0, 0)
rear_text("PICO 2 (components up, USB down)", PICO_X, pico_top - 3.0, 0.9, 90)
for k in range(1, 41):
    x, y = (pad_xy(PL, k) if k <= 20 else pad_xy(PR, k - 20))
    lab = PICO_NAME[k]
    if k <= 20:
        rear_text(f"{lab} {k}", x - 3.0, y, 0.8, 0, justify="R")
    else:
        rear_text(f"{k} {lab}", x + 3.0, y, 0.8, 0, justify="L")

# ---------------------------------------------------------------- battery and switch terminals (rear)
TB = "TerminalBlock"
TBN = "TerminalBlock_bornier-2_P5.08mm"
J_BAT = place(TB, TBN, "J4", -37.0, -37.0, rot=0, rear=True)
J_SW = place(TB, TBN, "J5", -22.0, -37.0, rot=0, rear=True)
set_nets(J_BAT, {"1": "BATP", "2": "GND"})
set_nets(J_SW, {"1": "BATP", "2": "VSW"})
rear_text("CELLS", -34.5, -28.6, 0.9)
rear_text("+      -", -34.5, -30.0, 0.8)
rear_text("SLIDE SWITCH", -19.5, -28.6, 0.9)
rear_text("mid   end", -19.5, -30.0, 0.8)

# ---------------------------------------------------------------- boost module socket (rear)
BX, BYT = -28.0, -15.0
J_BOOST = place("Connector_PinSocket_2.54mm", "PinSocket_1x03_P2.54mm_Vertical", "J6", BX, BYT, 0, True, True)
set_nets(J_BOOST, {"1": "VSW", "2": "GND", "3": "V33"})
for i, lab in enumerate(["VIN (dot)", "GND", "VOUT"]):
    rear_text(lab, BX - 2.0, BYT - i * PITCH, 0.8, 0, justify="L")
rear_text("BOOST U1V10F3", BX - 2.0, BYT + 3.0, 0.9, 0, justify="L")

# ---------------------------------------------------------------- amplifier socket (rear)
AX, AYT = 30.0, -22.0
J_AMP = place("Connector_PinSocket_2.54mm", "PinSocket_1x05_P2.54mm_Vertical", "J7", AX, AYT, 0, True, True)
set_nets(J_AMP, {"1": "AUDIN", "2": "GND", "4": "V33", "5": "GND"})
for i, lab in enumerate(["In+", "In-", "Shutdown (empty)", "2-5VDC", "Gnd"]):
    rear_text(lab, AX + 2.0, AYT - i * PITCH, 0.8, 0, justify="R")
rear_text("AMP PAM8302", AX + 2.0, AYT + 3.0, 0.9, 0, justify="R")

# ---------------------------------------------------------------- audio resistor, capacitor
R1 = place("Resistor_THT", "R_Axial_DIN0207_L6.3mm_D2.5mm_P7.62mm_Horizontal", "R1", 13.5, -19.34, 0, True)
C1 = place("Capacitor_THT", "C_Disc_D5.0mm_W2.5mm_P5.00mm", "C1", 20.5, -26.0, 0, True)
# pad 1 of R1 -> GP26 net, pad 2 -> amp In+
set_nets(R1, {"1": "AUDRAW", "2": "AUDIN"})
set_nets(C1, {"1": "AUDIN", "2": "GND"})
rear_text("1k", 17.3, -17.2, 0.8)
rear_text("0.1uF", 23.0, -28.2, 0.8)

# ---------------------------------------------------------------- bulk capacitors (optional, recommended)
C2 = place("Capacitor_THT", "CP_Radial_D6.3mm_P2.50mm", "C2", -30.0, 2.0, 0, True)
C3 = place("Capacitor_THT", "CP_Radial_D6.3mm_P2.50mm", "C3", -22.0, 2.0, 0, True)
set_nets(C2, {"1": "V33", "2": "GND"})
set_nets(C3, {"1": "VSW", "2": "GND"})
rear_text("100uF 3.3V rail (+ side marked)", -26.0, 7.0, 0.8)
rear_text("100uF cell side", -20.0, -3.2, 0.8)

# ---------------------------------------------------------------- button wire pads (rear)
def hdr(ref, x, y_top, names, nets_, title, title_dx=0.0):
    n = len(names)
    f = place("Connector_PinHeader_2.54mm", f"PinHeader_1x0{n}_P2.54mm_Vertical", ref, x, y_top, 0, True, True)
    set_nets(f, {str(i + 1): nets_[i] for i in range(n)})
    for i, lab in enumerate(names):
        rear_text(lab, x + 2.0, y_top - i * PITCH, 0.8, 0, justify="R")
    rear_text(title, x + 2.0, y_top + 3.0, 0.9, 0, justify="R")
    return f


J_DPAD = hdr("J8", -39.0, -12.0, ["GND", "UP", "DOWN", "LEFT", "RIGHT"],
             ["GND", "UP", "DOWN", "LEFT", "RIGHT"], "D-PAD")
J_AB = hdr("J9", -38.0, -26.0, ["GND", "A", "B"], ["GND", "A", "B"], "A B")
J_SS = hdr("J10", -32.0, -26.0, ["GND", "START", "SELECT"], ["GND", "START", "SELECT"], "START SEL")
# test points
J_TP = hdr("J11", -39.0, 6.0, ["GND", "3.3V", "CELLS"], ["GND", "V33", "VSW"], "TEST")

# ---------------------------------------------------------------- board text
rear_text("VLY-1 carrier 1B  rev A", 0.0, 50.0, 1.4, 0, 0.2)
rear_text("battery bay: keep tall parts out of the box above the Pico", 0.0, 44.0, 0.8, 0)
front_text("VLY-1 carrier 1B  rev A (front: display side)", 0.0, -42.5, 0.9, 0)

# ---------------------------------------------------------------- design rules and net classes
ds = board.GetDesignSettings()
ds.m_TrackMinWidth = mm(0.2)
ds.m_ViasMinSize = mm(0.5)
ds.m_MinThroughDrill = mm(0.3)
ds.m_CopperEdgeClearance = mm(0.3)
ds.m_HoleToHoleMin = mm(0.25)
ns = ds.m_NetSettings
dflt = ns.m_DefaultNetClass
dflt.SetClearance(mm(0.2))
dflt.SetTrackWidth(mm(0.25))
dflt.SetViaDiameter(mm(0.6))
dflt.SetViaDrill(mm(0.3))
# the Power class (wider tracks for V33, VSW, BATP) is applied in build.py, on the Specctra file

# ground fill on both layers
def gnd_zone(layer):
    z = pcbnew.ZONE(board)
    z.SetLayer(layer)
    z.SetNet(nets["GND"])
    z.SetMinThickness(mm(0.25))
    z.SetLocalClearance(mm(0.3))
    z.SetPadConnection(pcbnew.ZONE_CONNECTION_THERMAL)
    z.SetThermalReliefGap(mm(0.3))
    z.SetThermalReliefSpokeWidth(mm(0.4))
    o = z.Outline()
    o.NewOutline()
    for (x, y) in [(BX0 + 0.5, BY0 + 0.5), (BX1 - 0.5, BY0 + 0.5), (BX1 - 0.5, BY1 - 0.5), (BX0 + 0.5, BY1 - 0.5)]:
        o.Append(mm(x), mm(-y))
    board.Add(z)
    return z


import os
ZONES = [] if os.environ.get("NOZONE") else [gnd_zone(pcbnew.F_Cu), gnd_zone(pcbnew.B_Cu)]

out = sys.argv[1]
board.Save(out)
print("saved", out)
