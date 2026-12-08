#!/usr/bin/env python3
"""VLY-1 game cartridge board (2 layers, 1.0 mm, ENIG).

    make_cartridge.py out.kicad_pcb

One W25Q16JV flash (2 MB) and a decoupling capacitor, both on the TOP face (F.Cu) so the factory assembles one
side only.  Nine gold contact pads on the BOTTOM face (B.Cu) meet the console's nine spring pins.  The pads are
long (5 mm) so the pins wipe them as the cartridge slides in.

Frame: "front view, y up" looking at the TOP (chip) face; the leading edge (the one that goes into the console
first) is at y = 0.  The pad face is seen from behind, so the pad order is mirrored left-right in this frame.
Console pad order seen from the pad face, left to right: GND SCLK SD0 SD1 3V3 SD2 SD3 CS1 GND.
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "main"))
import json

import pcbnew
from pcbnew import FromMM as mm

import vlylib
from vlylib import (C, P, add_pad, board, load, net, new_fp, place, poly, rect, seg, arc, text, track, via)

board.SetCopperLayerCount(2)

CW = 29.6                 # board width (x)
CL = 32.0                 # board length (y), leading edge at y = 0
R = 1.0                   # corner radius
KEY = 2.0                 # keyed corner: 45 degree cut on the leading edge, +x side (top view)
PITCH = 3.2
PAD_W, PAD_L = 2.4, 5.0
PAD_Y0 = 1.4              # first copper this far from the leading edge
PADS = ["GND", "C_SCLK", "C_SD0", "C_SD1", "V33", "C_SD2", "C_SD3", "C_CS1", "GND"]   # as seen from the pad face
CHIP = (0.0, 19.0)
NOTCH_R = 1.1             # half-round notches in the long sides, the shell's pins sit in them
NOTCHES = []              # none: the shell holds the board by its edges


def outline():
    """Closed outline, counter-clockwise from the bottom left; the key corner is cut."""
    hw = CW / 2
    pts = []

    def corner(cx, cy, a0, n=8):
        for i in range(n + 1):
            a = math.radians(a0 + 90.0 * i / n)
            pts.append((cx + R * math.cos(a), cy + R * math.sin(a)))

    pts.append((-hw + R, 0.0)); pts.append((hw - KEY, 0.0))       # leading edge, to the key
    pts.append((hw, KEY))                                           # key cut
    corner(hw - R, CL - R, 0)                                       # top right
    corner(-hw + R, CL - R, 90)                                     # top left
    corner(-hw + R, R, 180)                                         # bottom left
    return pts


# the long sides are straight lines in the outline; cut the notches by splitting them
def edge_cuts_with_notches():
    hw = CW / 2
    pts = outline()
    out = []
    for a, b in zip(pts, pts[1:] + [pts[0]]):
        out.append((a, b))
    for a, b in out:
        sides = [n for n in NOTCHES if abs(a[0] - n[0]) < 1e-6 and abs(b[0] - n[0]) < 1e-6]
        if not sides:
            if abs(a[0] - b[0]) + abs(a[1] - b[1]) > 1e-6:
                seg(pcbnew.Edge_Cuts, a[0], a[1], b[0], b[1], 0.1)
            continue
        lo, hi = sorted([a[1], b[1]])
        ys = sorted(n[1] for n in sides)
        cur = lo
        x = a[0]
        for y in ys:
            if y - NOTCH_R > cur:
                seg(pcbnew.Edge_Cuts, x, cur, x, y - NOTCH_R, 0.1)
            # notch: an arc bulging into the board
            s = 1 if x > 0 else -1
            a0, a1 = (90, 270) if s > 0 else (-90, 90)
            arc(pcbnew.Edge_Cuts, x, y, NOTCH_R, a0, a1, 0.1)
            cur = y + NOTCH_R
        if hi > cur:
            seg(pcbnew.Edge_Cuts, x, cur, x, hi, 0.1)


edge_cuts_with_notches()

# ------------------------------------------------------------ design rules (JLC 2-layer, ENIG)
ds = board.GetDesignSettings()
ds.m_TrackMinWidth = mm(0.15)
ds.m_ViasMinSize = mm(0.5)
ds.m_MinThroughDrill = mm(0.3)
ds.m_CopperEdgeClearance = mm(0.3)
ds.m_MinClearance = mm(0.15)
d = ds.m_NetSettings.m_DefaultNetClass
d.SetClearance(mm(0.15))
d.SetTrackWidth(mm(0.2))
d.SetViaDiameter(mm(0.6))
d.SetViaDrill(mm(0.3))

# ------------------------------------------------------------ contact pads on the bottom face
def contact():
    f = new_fp("Cart_Contact_2.4x5.0")
    add_pad(f, 1, 0, 0, PAD_W, PAD_L, shape="round", rratio=0.3, paste=False)
    return f


for i, nm in enumerate(PADS):
    xf = (i - 4) * PITCH              # position seen from the pad face
    x = -xf                           # mirrored in the top view
    f = contact()
    place("P%d" % (i + 1), f, x, PAD_Y0 + PAD_L / 2, 0, "B", {"1": nm}, value=nm, assemble=False,
          note="contact pad")
    # a short tail from the pad end to a via, then the top face
    track(pcbnew.B_Cu, x, PAD_Y0 + PAD_L, x, PAD_Y0 + PAD_L + 1.4, nm, 0.2)
    via(x, PAD_Y0 + PAD_L + 1.4, nm, 0.6, 0.3)

# ------------------------------------------------------------ flash and capacitor
U = place("U1", load("Package_SO", "SOIC-8_3.9x4.9mm_P1.27mm"), CHIP[0], CHIP[1], 0, "F",
          {"1": "C_CS1", "2": "C_SD1", "3": "C_SD2", "4": "GND", "5": "C_SD0", "6": "C_SCLK", "7": "C_SD3",
           "8": "V33"}, value="W25Q16JVSNIQ", lcsc="C2456211", show_ref=False)
place("C1", load("Capacitor_SMD", "C_0402_1005Metric"), CHIP[0] + 4.4, CHIP[1] + 4.2, 90, "F",
      {"1": "V33", "2": "GND"}, value="100n", lcsc="C1525")
# pin 1 mark on the top silkscreen
text("1", CHIP[0] - 3.9, CHIP[1] + 2.6, pcbnew.F_SilkS, 0.8)

# ------------------------------------------------------------ silkscreen
for i, (nm, lab) in enumerate(zip(PADS, ["G", "CK", "D0", "D1", "3V", "D2", "D3", "CS", "G"])):
    xf = (i - 4) * PITCH
    text(lab, -xf, PAD_Y0 + PAD_L + 2.6, pcbnew.B_SilkS, 0.8, thick=0.12)
text("VLY-1", 0.0, 29.0, pcbnew.F_SilkS, 1.6, thick=0.25, bold=True)
text("CARTRIDGE  2 MB  REV A", 0.0, 26.8, pcbnew.F_SilkS, 0.8, thick=0.12)
text("VLY-1", 0.0, 28.6, pcbnew.B_SilkS, 1.0, thick=0.15)

# ------------------------------------------------------------ top ground pour (the pad face stays clear)
z = pcbnew.ZONE(board)
z.SetLayer(pcbnew.F_Cu)
z.SetNet(net("GND"))
z.SetMinThickness(mm(0.15))
z.SetLocalClearance(mm(0.2))
z.SetPadConnection(pcbnew.ZONE_CONNECTION_THERMAL)
z.SetThermalReliefGap(mm(0.2))
z.SetThermalReliefSpokeWidth(mm(0.3))
o = z.Outline()
o.NewOutline()
for (x, y) in [(-14.4, 7.0), (14.4, 7.0), (14.4, CL - 0.5), (-14.4, CL - 0.5)]:
    o.Append(mm(x), mm(-y))
board.Add(z)

# ------------------------------------------------------------ rear ground pour, only BEHIND the pad area
# The pogo pins only ever travel from the leading edge to the seated pads (y <= PAD_Y0 + PAD_L + tails), so rear copper
# from y = 8.6 up is never touched by a pin (a pour in the pad lanes would short 3V3 to ground while the cartridge slides in).
# build.py stitches every top-side ground island to it with a via.
zb = pcbnew.ZONE(board)
zb.SetLayer(pcbnew.B_Cu)
zb.SetNet(net("GND"))
zb.SetMinThickness(mm(0.15))
zb.SetLocalClearance(mm(0.2))
zb.SetPadConnection(pcbnew.ZONE_CONNECTION_THERMAL)
zb.SetThermalReliefGap(mm(0.2))
zb.SetThermalReliefSpokeWidth(mm(0.3))
o = zb.Outline()
o.NewOutline()
for (x, y) in [(-14.4, 8.6), (14.4, 8.6), (14.4, CL - 0.5), (-14.4, CL - 0.5)]:
    o.Append(mm(x), mm(-y))
board.Add(zb)

if __name__ == "__main__":
    out = sys.argv[1]
    board.Save(out)
    json.dump(C.parts, open(out.replace(".kicad_pcb", "-parts.json"), "w"), indent=1)
    print("saved", out, "parts:", len(C.parts), "nets:", len(C.nets))
