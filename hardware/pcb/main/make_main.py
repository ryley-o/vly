#!/usr/bin/env python3
"""VLY-1 final main board generator.

Builds main.kicad_pcb with KiCad's pcbnew Python API: a 4-layer board (F.Cu, GND plane, 3.3 V plane,
B.Cu), every part placed, nets assigned, outline, silkscreen.  Routing (Freerouting), zone fill, DRC,
fab files and previews are done by build.py, which calls this script first.

Frame: front view, origin at the body centre, x right, y up (same as the enclosure files).
The display, the eight tact switches and all the ICs are on the FRONT face (under the glass); the
battery holder, cartridge contacts, USB-C, slide switch, speaker amplifier, BOOT/RESET and the
test pads are on the REAR face.

Usage: make_main.py out.kicad_pcb
"""
import os
import sys
import math
import json
import pcbnew
from pcbnew import FromMM as mm, ToMM

from vlylib import (C, board, P, net, load, place, set_nets, pad_xy, seg, arc, poly, rect, text, via,
                    circle, new_fp, add_pad)
import fps

F_SILK, B_SILK = pcbnew.F_SilkS, pcbnew.B_SilkS
F_CU, B_CU = pcbnew.F_Cu, pcbnew.B_Cu

# ================================================================== board and mechanical numbers
BX, BY, BR = 72.0, 35.0, 6.0            # half size and corner radius
GLASS = (-2.35, 2.0)                    # glass centre (front view)
GLASS_W, GLASS_H = 84.07, 54.34
FPC_Y = 2.0                             # the cable is centred on the glass centre line
FPC_X0 = -44.385 + 32.0 + 0.75          # footprint origin x: cable tip (32.0 from the glass edge) + the stop depth
HOLES = [(67, 30), (67, -30), (-67, -30), (-34, 31.5), (-24, -31), (24, -31)]
HOLDER_C = (0.0, 4.0)                   # post of the two-AA holder (the holder centre)
CART_X = -55.5                          # cartridge centre line
POGO_PITCH = 3.2
POGO_Y = 1.5

# buttons (front view): name -> (x, y)
BUTTONS = {"UP": (-59.5, 10.0), "DOWN": (-59.5, -6.0), "LEFT": (-67.5, 2.0), "RIGHT": (-51.5, 2.0),
           "A": (65.5, 8.0), "B": (55.5, -2.0), "START": (50.5, -28.0), "SELECT": (-50.5, -28.0)}

# ================================================================== LCSC parts
L = dict(R1k="C11702", R10k="C25744", R100k="C25741", R27="C25100", R33="C25105", R5k1="C25905",
         R0="C17168", R100="C25076", R10="C25077", R1M="C26083",
         C100n="C1525", C15p="C1548", C4u7="C23733", C1u="C52923", C10u="C19702", C1u50="C28323",
         C10u25="C15850")
CNT = {}


def rn(prefix):
    CNT[prefix] = CNT.get(prefix, 0) + 1
    return "%s%d" % (prefix, CNT[prefix])


RL = {"1k": L["R1k"], "10k": L["R10k"], "100k": L["R100k"], "27": L["R27"], "33": L["R33"], "5.1k": L["R5k1"],
      "0": L["R0"], "100": L["R100"], "10": L["R10"], "1M": L["R1M"]}


def R(val, x, y, a, b, rot=0, side="F", ref=None):
    ref = ref or rn("R")
    return place(ref, load("Resistor_SMD", "R_0402_1005Metric"), x, y, rot, side, {"1": a, "2": b},
                 value=val, lcsc=RL[val])


def Cp(val, x, y, a, b, rot=0, side="F", size="0402", ref=None):
    key = {"0402": "C_0402_1005Metric", "0603": "C_0603_1608Metric", "0805": "C_0805_2012Metric"}[size]
    lc = {"100n": L["C100n"], "15p": L["C15p"], "4.7u": L["C4u7"], "1u": L["C1u"], "10u": L["C10u"],
          "1u/50V": L["C1u50"], "10u/25V": L["C10u25"]}[val]
    ref = ref or rn("C")
    return place(ref, load("Capacitor_SMD", key), x, y, rot, side, {"1": a, "2": b}, value=val, lcsc=lc)


def tp(name, x, y, netname, side="B", d=1.0, label=True, lx=0.0, ly=-1.6):
    f = place("TP_" + name, fps.testpoint(d), x, y, 0, side, {"1": netname}, value="", assemble=False,
              note="test pad")
    if label:
        (rear_text if side == "B" else front_text)(name, x + lx, y + ly, 1.0)
    return f


def rear_text(s, x, y, size=0.9, rot=0.0, thick=0.15, justify=None):
    return text(s, x, y, B_SILK, size, rot, thick, justify)


def front_text(s, x, y, size=0.9, rot=0.0, thick=0.15, justify=None):
    return text(s, x, y, F_SILK, size, rot, thick, justify)


# ================================================================== outline
def outline_pts(inset=0.0, n=10):
    r = BR - inset
    cx, cy = BX - BR, BY - BR
    pts = []
    for (sx, sy, a0) in [(1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)]:
        for i in range(n + 1):
            a = math.radians(a0 + 90.0 * i / n)
            pts.append((sx * 0 + (cx if sx > 0 else -cx) + r * math.cos(a),
                        (cy if sy > 0 else -cy) + r * math.sin(a)))
    return pts


def edge_cuts():
    cx, cy = BX - BR, BY - BR
    seg(pcbnew.Edge_Cuts, -cx, BY, cx, BY)
    seg(pcbnew.Edge_Cuts, BX, cy, BX, -cy)
    seg(pcbnew.Edge_Cuts, cx, -BY, -cx, -BY)
    seg(pcbnew.Edge_Cuts, -BX, -cy, -BX, cy)
    arc(pcbnew.Edge_Cuts, cx, cy, BR, 0, 90)
    arc(pcbnew.Edge_Cuts, -cx, cy, BR, 90, 180)
    arc(pcbnew.Edge_Cuts, -cx, -cy, BR, 180, 270)
    arc(pcbnew.Edge_Cuts, cx, -cy, BR, 270, 360)


edge_cuts()

# ================================================================== mounting holes
for i, (x, y) in enumerate(HOLES):
    place("H%d" % (i + 1), fps.mount_hole(2.7), x, y, 0, "F", assemble=False, note="M2.5 screw")

# ================================================================== U1  RP2350A
MC = (-2.0, -18.5)
U1 = place("U1", fps.qfn60(), MC[0], MC[1], rot=-90, side="F", show_ref=False, value="RP2350A",
           lcsc="C42411118", nets={
    "1": "V33", "2": "CS1", "3": "GP1", "4": "DB7", "5": "DB6", "6": "V11", "7": "DB5", "8": "DB4",
    "9": "DB3", "10": "DB2", "11": "V33", "12": "DB1", "13": "DB0", "14": "LCD_WR", "15": "LCD_RS",
    "16": "LCD_CS", "17": "LCD_RST", "18": "LCD_TE", "19": "BL_PWM", "20": "V33", "21": "XIN",
    "22": "XOUT", "23": "V11", "24": "SWCLK", "25": "SWD", "26": "RUN", "27": "UP", "28": "DOWN",
    "29": "LEFT", "30": "V33", "31": "RIGHT", "32": "SELECT", "33": "A", "34": "B", "35": "START",
    "36": "AMP_SD", "37": "GP25", "38": "V33", "39": "V11", "40": "AUDIO", "41": "BATT_SENSE",
    "42": "VBUS_SENSE", "43": "GP29", "44": "V33", "45": "V33", "46": "VREG_AVDD", "47": "GND",
    "48": "VREG_LX", "49": "V33", "50": "V11", "51": "USB_DM_U", "52": "USB_DP_U", "53": "V33",
    "54": "V33", "55": "SD3", "56": "SCLK", "57": "SD0", "58": "SD2", "59": "SD1", "60": "QSPI_SS",
    "61": "GND"})
for dx in (-1.2, 0, 1.2):
    for dy in (-1.2, 0, 1.2):
        via(MC[0] + dx, MC[1] + dy, "GND")


def U1p(k):
    return pad_xy(U1, k)


def out_dir(k):
    """outward unit vector of U1 pad k"""
    x, y = U1p(k)
    dx, dy = x - MC[0], y - MC[1]
    return (1, 0) if abs(dx) > abs(dy) and dx > 0 else (-1, 0) if abs(dx) > abs(dy) else (0, 1) if dy > 0 else (0, -1)


def around(k, d, t=0.0):
    """point d mm outward from U1 pad k, t mm along the side"""
    x, y = U1p(k)
    ox, oy = out_dir(k)
    tx, ty = -oy, ox
    return (x + ox * d + tx * t, y + oy * d + ty * t)


# ---- crystal (pins 21, 22 on the west side) and reset / boot
Y1 = place("Y1", load("Crystal", "Crystal_SMD_3225-4Pin_3.2x2.5mm"), MC[0] - 9.0, MC[1] + 0.9, rot=0,
           nets={"1": "XIN", "3": "XOUT_R", "2": "GND", "4": "GND"}, value="12MHz 10pF",
           lcsc="C20625731", show_ref=False)
R("1k", MC[0] - 5.4, MC[1] + 0.4, "XOUT_R", "XOUT", ref="R2")
Cp("15p", MC[0] - 9.0, MC[1] + 3.6, "XIN", "GND", rot=0, ref="C3")
Cp("15p", MC[0] - 5.6, MC[1] + 3.0, "XOUT_R", "GND", rot=0, ref="C4")

# ---- VREG: inductor, supply filter, decoupling of the 1.1 V rail
L1 = place("L1", fps.ind_L1(), MC[0] + 6.4, MC[1] - 3.4, rot=90, nets={"1": "V11", "2": "VREG_LX"},
           value="3.3uH", lcsc="C42411119")
R("33", MC[0] + 6.4, MC[1] - 6.6, "V33", "VREG_AVDD", rot=0, ref="R3")
Cp("4.7u", MC[0] + 8.0, MC[1] - 6.6, "VREG_AVDD", "GND", rot=0, ref="C9")
Cp("4.7u", MC[0] + 8.0, MC[1] - 8.0, "V11", "GND", rot=0, ref="C7")
Cp("100n", MC[0] + 9.9, MC[1] - 8.0, "V11", "GND", rot=0, ref="C8")
Cp("100n", MC[0] + 11.8, MC[1] - 8.0, "V11", "GND", rot=0, ref="C10")
Cp("100n", MC[0] + 13.7, MC[1] - 8.0, "V11", "GND", rot=0, ref="C11")
Cp("4.7u", MC[0] + 10.6, MC[1] - 6.6, "V33", "GND", rot=0, ref="C6")

# ---- 3.3 V decoupling under the chip on the rear face (planes carry the current)
CAP_DY = float(os.environ.get("CAP_DY", "4.0"))
for i, (dx, dy) in enumerate([(-3.2, -CAP_DY), (-1.2, -CAP_DY), (0.8, -CAP_DY), (3.9, -CAP_DY), (-3.2, CAP_DY),
                              (-1.2, CAP_DY), (0.8, CAP_DY)]):
    Cp("100n", MC[0] + dx, MC[1] + dy, "V33", "GND", rot=90, side="B", ref="C%d" % (12 + i))
Cp("10u", MC[0] + 3.4, MC[1] + CAP_DY, "V33", "GND", rot=90, side="B", size="0603", ref="C5")

# ---- USB series resistors and the boot / run buttons
R("27", MC[0] + 5.6, MC[1] - 0.4, "USB_DM_U", "USB_DM", rot=0, ref="R7")
R("27", MC[0] + 5.6, MC[1] + 0.8, "USB_DP_U", "USB_DP", rot=0, ref="R8")

# ---- boot flash
U2 = place("U2", load("Package_SO", "SOIC-8_5.275x5.275mm_P1.27mm"), MC[0] + 15.0, MC[1] + 1.5, rot=0,
           value="W25Q128JVSIQ", lcsc="C97521", show_ref=False,
           nets={"1": "FLASH_SS", "2": "SD1", "3": "SD2", "4": "GND", "5": "SD0", "6": "SCLK", "7": "SD3",
                 "8": "V33"})
Cp("100n", MC[0] + 15.0, MC[1] + 5.6, "V33", "GND", rot=0, ref="C2")
R("0", MC[0] + 11.4, MC[1] + 5.6, "QSPI_SS", "FLASH_SS", rot=0, ref="R10")
R("10k", MC[0] + 12.8, MC[1] + 5.6, "V33", "FLASH_SS", rot=0, ref="R1")
R("10k", MC[0] - 2.0, MC[1] + 6.0, "V33", "CS1", rot=0, ref="R11")

# ---- cartridge: series resistors at the branch point
for i, (a, b) in enumerate([("SCLK", "C_SCLK"), ("SD0", "C_SD0"), ("SD1", "C_SD1"), ("SD2", "C_SD2"),
                            ("SD3", "C_SD3"), ("CS1", "C_CS1")]):
    R("33", MC[0] + 21.0, MC[1] - 3.0 + 1.3 * i, a, b, rot=0, ref="R%d" % (20 + i))

# ================================================================== J1 display connector
J1 = place("J1", fps.fpc50(), FPC_X0, FPC_Y, rot=-90, value="FPC 50P 0.5mm", lcsc="C7527553", show_ref=False,
           nets=dict({"T": "GND", "1": "LEDK", "2": "LEDA", "3": "LEDA", "4": "LEDA", "5": "LEDA",
                      "6": "V33", "7": "V33", "8": "GND", "10": "LCD_RST", "35": "V33", "36": "LCD_WR",
                      "37": "LCD_RS", "38": "LCD_CS", "39": "LCD_TE", "40": "V33", "41": "V33", "42": "V33",
                      "43": "GND", "48": "GND", "49": "GND", "50": "GND"},
                     **{str(25 + i): "DB%d" % (7 - i) for i in range(8)}))

# ================================================================== U3 TPS63001 buck-boost 3.3 V
PX, PY = 26.0, -16.5
U3 = place("U3", load("Package_DFN_QFN", "DFN-10-1EP_3x3mm_P0.5mm_EP1.65x2.38mm"), PX, PY, rot=0,
           value="TPS63001DRCR", lcsc="C28060", show_ref=False,
           nets={"1": "V33", "2": "L_B", "3": "GND", "4": "L_A", "5": "VSYS", "6": "PWR_EN", "7": "VSYS",
                 "8": "VINA", "9": "GND", "10": "V33", "11": "GND"})
for dy in (-0.7, 0.0, 0.7):
    via(PX, PY + dy, "GND", 0.5, 0.25)
# Pad 1 (the +y pad after the 90 deg turn) takes L_A: it faces U3 pin 4 (L_A), and pad 2 faces pin 2 (L_B), so the two
# inductor nets run straight across to U3 without crossing. The inductor is not polarised.
L2 = place("L2", fps.ind_L2(), PX - 6.2, PY, rot=90, nets={"1": "L_A", "2": "L_B"}, value="2.2uH",
           lcsc="C167825")
Cp("10u", PX - 3.4, PY - 3.6, "VSYS", "GND", rot=0, size="0603", ref="C20")
Cp("10u", PX - 3.4, PY + 3.6, "V33", "GND", rot=0, size="0603", ref="C21")
Cp("10u", PX - 1.4, PY + 3.6, "V33", "GND", rot=0, size="0603", ref="C22")
Cp("10u", PX + 0.6, PY + 3.6, "V33", "GND", rot=0, size="0603", ref="C23")
R("100", PX + 3.2, PY - 3.2, "VSYS", "VINA", rot=0, ref="R30")
Cp("100n", PX + 3.2, PY - 4.6, "VINA", "GND", rot=0, ref="C24")
R("100k", PX + 4.6, PY - 1.6, "PWR_EN", "GND", rot=0, ref="R31")

# ---- power path: ideal diode from the cells, Schottky from USB, and the auto-on diode
Q1 = place("Q1", load("Package_TO_SOT_SMD", "SOT-23"), PX + 8.0, PY + 4.0, rot=0, value="AO3401A",
           lcsc="C15127", nets={"1": "VBUS", "2": "VSYS", "3": "BATP"}, show_ref=False)
D1 = place("D1", load("Diode_SMD", "D_SOD-123"), PX + 8.0, PY - 2.0, rot=0, value="B5819W", lcsc="C8598",
           nets={"1": "VSYS", "2": "VBUS"}, show_ref=False)
D3 = place("D3", load("Diode_SMD", "D_SOD-123"), PX + 8.0, PY - 5.0, rot=0, value="B5819W", lcsc="C8598",
           nets={"1": "EN_D", "2": "VBUS"}, show_ref=False)
R("10k", PX + 4.6, PY - 3.6, "EN_D", "PWR_EN", rot=0, ref="R32")
Cp("10u", PX + 11.4, PY - 2.0, "VSYS", "GND", rot=0, size="0603", ref="C25")
Cp("4.7u", PX + 11.4, PY - 4.0, "VBUS", "GND", rot=0, ref="C26")
R("100k", PX + 11.4, PY + 4.0, "VBUS", "VBUS_SENSE", rot=0, ref="R33a")
R("100k", PX + 13.0, PY + 4.0, "VBUS_SENSE", "GND", rot=0, ref="R34")
R("1M", PX + 11.4, PY + 5.6, "BATP", "BATT_SENSE", rot=0, ref="R35")
R("1M", PX + 13.0, PY + 5.6, "BATT_SENSE", "GND", rot=0, ref="R36")
Cp("100n", PX + 14.6, PY + 5.6, "BATT_SENSE", "GND", rot=0, ref="C27")

# ================================================================== U4 TPS61165 backlight boost
BLX, BLY = -24.0, 22.5
U4 = place("U4", load("Package_TO_SOT_SMD", "SOT-23-6"), BLX, BLY, rot=0, value="TPS61165DBVR", lcsc="C58756",
           show_ref=False, nets={"1": "V33", "2": "BL_PWM", "3": "SW_BL", "4": "GND", "5": "BL_COMP",
                                 "6": "LEDK"})
L3 = place("L3", fps.ind_L3(), BLX + 5.4, BLY + 0.0, rot=0, nets={"1": "V33", "2": "SW_BL"}, value="22uH",
           lcsc="C167761")
D2 = place("D2", load("Diode_SMD", "D_SOD-123"), BLX + 10.6, BLY + 1.4, rot=0, value="B5819W", lcsc="C8598",
           nets={"1": "LEDA", "2": "SW_BL"}, show_ref=False)
Cp("1u/50V", BLX + 14.0, BLY + 1.4, "LEDA", "GND", rot=90, size="0805", ref="C30")
Cp("10u/25V", BLX - 3.4, BLY + 2.6, "V33", "GND", rot=0, size="0805", ref="C31")
Cp("100n", BLX - 0.6, BLY + 3.4, "BL_COMP", "GND", rot=0, ref="C32")
Cp("100n", BLX + 0.9, BLY + 3.4, "BL_COMP", "GND", rot=0, ref="C33")
R("10", BLX + 2.4, BLY - 3.0, "LEDK", "GND", rot=0, ref="R40")

# ================================================================== buttons (front)
for i, (nm, (x, y)) in enumerate(BUTTONS.items()):
    place("SW%d" % (i + 1), fps.tact1187(), x, y, rot=0, value="TS-1187A-B-A-B", lcsc="C318884",
          nets={"1": nm, "2": nm, "3": "GND", "4": "GND"}, show_ref=False)

# ================================================================== rear: USB-C, BOOT, RESET, power switch
J2 = place("J2", load("Connector_USB", "USB_C_Receptacle_HRO_TYPE-C-31-M-12"), 0.0, -BY + 4.55, rot=0, side="B",
           value="USB-C 16P", lcsc="C165948", show_ref=False,
           nets={"A1": "GND", "B12": "GND", "A12": "GND", "B1": "GND", "S1": "GND", "A4": "VBUS", "B9": "VBUS",
                 "A9": "VBUS", "B4": "VBUS", "A5": "CC1", "B5": "CC2", "A6": "USB_DP", "B6": "USB_DP",
                 "A7": "USB_DM", "B7": "USB_DM"})
U8_X, U8_Y = float(os.environ.get("U8_X", "0.0")), float(os.environ.get("U8_Y", "12.0"))   # layout knobs (escape check, reach.py)
U8 = place("U8", load("Package_TO_SOT_SMD", "SOT-23-6"), U8_X, -BY + U8_Y, rot=0, side="B", value="USBLC6-2SC6",
           lcsc="C7519", show_ref=False,
           nets={"1": "USB_DP", "6": "USB_DP", "3": "USB_DM", "4": "USB_DM", "2": "GND", "5": "VBUS"})
# CC1 (pad A5, right of the data pads) gets its resistor on the right, CC2 (pad B5, left of them) on the left: with both on
# the left, CC1 had to cross the D+ / D- tracks and Freerouting often left it open
R("5.1k", 5.2, -BY + 13.0, "CC1", "GND", rot=90, side="B", ref="R50")
R("5.1k", -5.2, -BY + 13.0, "CC2", "GND", rot=90, side="B", ref="R51")
SWB = place("SW9", fps.tact1088(), -13.0, -BY + 5.5, rot=0, side="B", value="TS-1088 BOOT", lcsc="C720477",
            nets={"1": "N_BOOT", "2": "GND"}, show_ref=False)
SWR = place("SW10", fps.tact1088(), 13.0, -BY + 5.5, rot=0, side="B", value="TS-1088 RESET", lcsc="C720477",
            nets={"1": "RUN", "2": "N_RUN"}, show_ref=False)
R("1k", -13.0, -BY + 9.4, "QSPI_SS", "N_BOOT", rot=0, side="B", ref="R6")
R("1k", 13.0, -BY + 9.4, "N_RUN", "GND", rot=0, side="B", ref="R4")

PW = place("SW11", load("Button_Switch_SMD", "SW_SPDT_PCM12"), 22.0, 28.5, rot=180, side="B", value="PCM12SMTR",
           lcsc="C221841", nets={"1": "PWR_EN", "2": "VSYS"}, show_ref=False)

# ================================================================== rear: battery holder, speaker amp, cartridge contacts
BT1 = place("BT1", fps.holder(), HOLDER_C[0], HOLDER_C[1], rot=0, side="F", value="MPD BC2AAPC", lcsc="C5595509",
            assemble=False, note="through-hole, you solder 2 pins", nets={"1": "BATP", "2": "GND"})

# amplifier
U5 = place("U5", load("Package_SO", "MSOP-8_3x3mm_P0.65mm"), 40.0, 28.5, rot=0, side="B", value="PAM8302AASCR",
           lcsc="C113367", show_ref=False,
           nets={"1": "AMP_SD", "3": "AMP_INP", "4": "AMP_INN", "5": "SPK_P", "6": "V33", "7": "GND",
                 "8": "SPK_N"})
Cp("10u", 44.0, 31.4, "V33", "GND", rot=0, side="B", size="0603", ref="C40")
Cp("100n", 44.0, 29.4, "V33", "GND", rot=0, side="B", ref="C41")
Cp("100n", 36.2, 31.4, "N_AUD", "AMP_INP", rot=0, side="B", ref="C42")
Cp("100n", 36.2, 29.4, "AMP_INN", "GND", rot=0, side="B", ref="C43")
Cp("100n", 36.2, 27.4, "N_AUD", "GND", rot=0, side="B", ref="C44")
R("1k", 33.8, 29.4, "AUDIO", "N_AUD", rot=0, side="B", ref="R60")
R("100k", 40.0, 25.6, "AMP_SD", "GND", rot=0, side="B", ref="R61")
SPK = place("LS1", fps.speaker_pads(), 49.0, 27.0, rot=0, side="F", value="speaker wires", assemble=False,
            note="you solder 2 wires", nets={"1": "SPK_P", "2": "SPK_N"})

# cartridge contacts
POGO_NETS = ["GND", "C_SCLK", "C_SD0", "C_SD1", "V33", "C_SD2", "C_SD3", "C_CS1", "GND"]
for i, nm in enumerate(POGO_NETS):
    place("J%d" % (3 + i), fps.pogo_pad(), CART_X + (i - 4) * POGO_PITCH, POGO_Y, rot=0, side="B",
          nets={"1": nm}, value="YTC1P-2010-01", lcsc="C5221287", show_ref=False)
U6 = place("U6", load("Package_TO_SOT_SMD", "SOT-23-6"), CART_X - 6.0, -6.5, rot=0, side="B",
           value="USBLC6-4SC6", lcsc="C111212", show_ref=False,
           nets={"1": "C_SD0", "3": "C_SD1", "4": "C_SD2", "6": "C_SD3", "2": "GND", "5": "V33"})
U7 = place("U7", load("Package_TO_SOT_SMD", "SOT-23-6"), CART_X + 6.0, -6.5, rot=0, side="B",
           value="USBLC6-4SC6", lcsc="C111212", show_ref=False,
           nets={"1": "C_SCLK", "3": "C_CS1", "2": "GND", "5": "V33"})
Cp("100n", CART_X, -6.5, "V33", "GND", rot=0, side="B", ref="C50")

# ================================================================== test points and debug pads (rear)
# labels are 1.0 mm text (the factory minimum) and wider than the 3 mm pad pitch, so every other one sits above the pad
for i, (nm_, x_, net_) in enumerate([("V33", 33.0, "V33"), ("GND", 36.0, "GND"), ("VSYS", 39.0, "VSYS"),
                                     ("VBUS", 42.0, "VBUS"), ("BAT", 45.0, "BATP"), ("LED+", 48.0, "LEDA")]):
    tp(nm_, x_, -27.0, net_, ly=-1.6 if i % 2 == 0 else 1.6)
if os.environ.get("SPARE_TP", "1") == "1":     # SPARE_TP=0 leaves the three spare GPIOs unconnected (a lot less copper in the busiest corridor)
    tp("GP1", 52.0, -27.0, "GP1", ly=-1.6)
    tp("GP25", 55.0, -27.0, "GP25", ly=1.6)
    tp("GP29", 58.0, -27.0, "GP29", ly=-1.6)
SWD = place("J12", fps.swd_pads(), -19.0, -28.0, rot=0, side="F", value="SWD pads", assemble=False,
            note="not fitted (debug)", nets={"1": "SWCLK", "2": "SWD", "3": "GND"})

# ================================================================== placement relaxation
def relax(margin=0.0, iters=600):
    """Push small passives (R*, C*) apart until no courtyards (plus margin) overlap. ICs, connectors, inductors,
    diodes, switches and holes never move, so the hand placement above only needs to be roughly right."""
    items = []
    for f in board.GetFootprints():
        ref = f.GetReference()
        both = bool(f.GetAttributes() & pcbnew.FP_THROUGH_HOLE) or ref.startswith("H")
        f.BuildCourtyardCaches()
        lay = pcbnew.B_CrtYd if f.GetLayer() == pcbnew.B_Cu else pcbnew.F_CrtYd
        cy = f.GetCourtyard(lay)
        if cy.OutlineCount() == 0:
            bb = f.GetBoundingBox(False, False)
        else:
            bb = cy.BBox()
        movable = (ref[0] in "RC") and not ref.startswith("RV")
        items.append(dict(f=f, ref=ref, side=f.GetLayer() == pcbnew.B_Cu, both=both, mov=movable,
                          x0=ToMM(bb.GetLeft()), x1=ToMM(bb.GetRight()), y0=ToMM(bb.GetTop()), y1=ToMM(bb.GetBottom()),
                          dx=0.0, dy=0.0))

    def bx(it):
        return (it["x0"] + it["dx"] - margin, it["x1"] + it["dx"] + margin,
                it["y0"] + it["dy"] - margin, it["y1"] + it["dy"] + margin)

    for n in range(iters):
        moved = False
        for i, a in enumerate(items):
            for b in items[i + 1:]:
                if not (a["mov"] or b["mov"]):
                    continue
                if a["side"] != b["side"] and not (a["both"] or b["both"]):
                    continue
                ax0, ax1, ay0, ay1 = bx(a)
                bx0, bx1, by0, by1 = bx(b)
                ox = min(ax1, bx1) - max(ax0, bx0)
                oy = min(ay1, by1) - max(ay0, by0)
                if ox <= 0 or oy <= 0:
                    continue
                acx, acy = (ax0 + ax1) / 2, (ay0 + ay1) / 2
                bcx, bcy = (bx0 + bx1) / 2, (by0 + by1) / 2
                if ox <= oy:
                    sx, sy, amt = (1 if acx >= bcx else -1), 0, ox
                else:
                    sx, sy, amt = 0, (1 if acy >= bcy else -1), oy
                if a["mov"] and b["mov"]:
                    ka, kb = 0.5, 0.5
                elif a["mov"]:
                    ka, kb = 1.0, 0.0
                else:
                    ka, kb = 0.0, 1.0
                a["dx"] += sx * amt * ka + sx * 0.001
                a["dy"] += sy * amt * ka + sy * 0.001
                b["dx"] -= sx * amt * kb + sx * 0.001 * (kb > 0)
                b["dy"] -= sy * amt * kb + sy * 0.001 * (kb > 0)
                moved = True
        if not moved:
            break
    worst = 0.0
    for it in items:
        if abs(it["dx"]) > 1e-6 or abs(it["dy"]) > 1e-6:
            f = it["f"]
            pos = f.GetPosition()
            f.SetPosition(pcbnew.VECTOR2I(pos.x + mm(it["dx"]), pos.y + mm(it["dy"])))
            worst = max(worst, math.hypot(it["dx"], it["dy"]))
    left = 0
    for i, a in enumerate(items):
        for b in items[i + 1:]:
            if a["side"] != b["side"] and not (a["both"] or b["both"]):
                continue
            ax0, ax1, ay0, ay1 = bx(a)
            bx0, bx1, by0, by1 = bx(b)
            if min(ax1, bx1) - max(ax0, bx0) > 0 and min(ay1, by1) - max(ay0, by0) > 0:
                if a["mov"] or b["mov"] or True:
                    left += 1
                    print("  overlap left: %s / %s" % (a["ref"], b["ref"]))
    print("relax: %d passes, %d parts moved, max move %.2f mm, %d overlaps left" %
          (n + 1, sum(1 for it in items if abs(it["dx"]) > 1e-6 or abs(it["dy"]) > 1e-6), worst, left))


relax(margin=float(os.environ.get("RELAX_MARGIN", "0.0")))


# ================================================================== plane fan-out
def fanout_planes(nets=("GND", "V33")):
    """Every surface-mount GND / 3.3 V pad gets a short stub and a via straight down to the plane, placed in the first free
    spot around the pad (checked against every other pad, via and the board edge). Pads with no room of their own are
    joined to the nearest already-connected pad or via of the same net. The router then only routes signals, and the inner
    layers stay solid planes."""
    def key(f, p):                            # pad wrappers are recreated on every call, so identify a pad by value
        return (f.GetReference(), p.GetNumber(), p.GetPosition().x, p.GetPosition().y)

    ob = []                                   # other copper: (x0, y0, x1, y1, pad key, net)  KiCad frame (y down), mm
    vias = []                                 # every via: (x, y)
    conn = []                                 # connected same-net targets: (x, y, net, layer or None for a via)
    stubs = []                                # stubs we placed: (x0, y0, x1, y1, net, layer)
    for f in board.GetFootprints():
        for p in f.Pads():
            bb = p.GetBoundingBox()
            extra = 0.15 if p.GetAttribute() == pcbnew.PAD_ATTRIB_NPTH else 0.0
            ob.append((ToMM(bb.GetLeft()) - extra, ToMM(bb.GetTop()) - extra, ToMM(bb.GetRight()) + extra,
                       ToMM(bb.GetBottom()) + extra, key(f, p), p.GetNetname(),
                       (p.IsOnLayer(pcbnew.F_Cu), p.IsOnLayer(pcbnew.B_Cu))))
    for t in board.GetTracks():
        if t.Type() == pcbnew.PCB_VIA_T:
            vias.append((ToMM(t.GetPosition().x), ToMM(t.GetPosition().y)))
            if t.GetNetname() in nets:
                conn.append((ToMM(t.GetPosition().x), ToMM(t.GetPosition().y), t.GetNetname(), None))

    rect_of = {r[4]: r for r in ob}
    connected = set()                         # keys of pads that already have a connection to their plane

    # Escape lanes: every fine-pitch IC / connector pad that carries a signal needs a straight lane out of the pad on its own
    # layer. Plane vias and stubs of the neighbouring pads must not wall it in: before this, six of the RP2350's pads sat in
    # pockets of a few square millimetres that no router can get a track out of (reach.py checks it). Wide power pads get a
    # wider lane (0.5 mm pitch: a 0.5 mm via beside a 0.3 mm track and two 0.1 mm clearances leaves no margin).
    WIDE = {"VSYS": 0.3, "BATP": 0.3, "VBUS": 0.3, "L_A": 0.3, "L_B": 0.3, "SW_BL": 0.3, "LEDA": 0.3, "SPK_P": 0.3,
            "SPK_N": 0.3, "V11": 0.2, "VREG_LX": 0.2}
    LANE_LEN = 1.2
    lanes = []                                # (x0, y0, x1, y1, half width, pad key, net, layer)
    for f in board.GetFootprints():
        if f.GetReference()[0] not in "UJ":
            continue
        fc = f.GetPosition()
        for p in f.Pads():
            nm = p.GetNetname()
            if nm in nets or nm == "" or p.GetAttribute() != pcbnew.PAD_ATTRIB_SMD:
                continue
            bb = p.GetBoundingBox()
            w, h = ToMM(bb.GetWidth()), ToMM(bb.GetHeight())
            if min(w, h) > 0.6 or max(w, h) < 1.3 * min(w, h):
                continue
            cx, cy = ToMM(p.GetPosition().x), ToMM(p.GetPosition().y)
            if w > h:
                d, L = (1 if cx >= ToMM(fc.x) else -1, 0), w / 2 + LANE_LEN
            else:
                d, L = (0, 1 if cy >= ToMM(fc.y) else -1), h / 2 + LANE_LEN
            lanes.append((cx, cy, cx + d[0] * L, cy + d[1] * L, WIDE.get(nm, 0.15) / 2, key(f, p), nm,
                          pcbnew.F_Cu if p.IsOnLayer(pcbnew.F_Cu) else pcbnew.B_Cu))
    use_lanes = [True]

    def rdist(x, y, r):
        return math.hypot(max(r[0] - x, 0.0, x - r[2]), max(r[1] - y, 0.0, y - r[3]))

    def inside_board(x, y, m):
        hx, hy = BX - m, BY - m
        if abs(x) > hx or abs(y) > hy:
            return False
        cx, cy = BX - BR, BY - BR
        if abs(x) > cx and abs(y) > cy:
            return math.hypot(abs(x) - cx, abs(y) - cy) <= BR - m
        return True

    def via_ok(x, y, own, nm, small=False):
        if not inside_board(x, y, 0.7):
            return False
        for r in ob:
            if r[4] == own:
                continue
            if rdist(x, y, r) < (0.35 if small else 0.39):
                return False
        for (vx, vy) in vias:
            if math.hypot(x - vx, y - vy) < (0.58 if small else 0.66):
                return False
        for (a0, b0, a1, b1, snm, sl) in stubs:        # a via goes through every layer: keep clear of other nets' stubs
            if snm != nm and pt_seg(x, y, a0, b0, a1, b1) < (0.42 if small else 0.45):
                return False
        if use_lanes[0]:
            for (a0, b0, a1, b1, half, lk, lnm, lly) in lanes:
                if lk != own and lnm != nm and pt_seg(x, y, a0, b0, a1, b1) < half + (0.225 if small else 0.25) + 0.13:
                    return False
        return True

    def pt_seg(px, py, a0, b0, a1, b1):
        dx, dy = a1 - a0, b1 - b0
        L2 = dx * dx + dy * dy
        t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((px - a0) * dx + (py - b0) * dy) / L2))
        return math.hypot(px - (a0 + t * dx), py - (b0 + t * dy))

    def seg_dist(a, b, c, d):
        best = 1e9
        n = 14
        for i in range(n + 1):
            px, py = a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n
            dx, dy = d[0] - c[0], d[1] - c[1]
            L2 = dx * dx + dy * dy
            t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((px - c[0]) * dx + (py - c[1]) * dy) / L2))
            best = min(best, math.hypot(px - (c[0] + t * dx), py - (c[1] + t * dy)))
        return best

    def stub_ok(x0, y0, x1, y1, own, own_r, nm, layer, end_via=True):
        if use_lanes[0]:
            for (a0, b0, a1, b1, half, lk, lnm, lly) in lanes:
                if lk != own and lnm != nm and lly == layer and seg_dist((x0, y0), (x1, y1), (a0, b0), (a1, b1)) < half + 0.075 + 0.13:
                    return False
        for (a0, b0, a1, b1, snm, sl) in stubs:
            if sl == layer and snm != nm and seg_dist((x0, y0), (x1, y1), (a0, b0), (a1, b1)) < 0.30:
                return False
        n = max(2, int(math.hypot(x1 - x0, y1 - y0) / 0.05))
        for i in range(n + 1):
            x, y = x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n
            if rdist(x, y, own_r) == 0.0:
                continue
            for r in ob:
                if r[4] == own or r[5] == nm or not r[6][0 if layer == pcbnew.F_Cu else 1]:
                    continue
                if rdist(x, y, r) < 0.215:
                    return False
            for (vx, vy) in vias:
                if math.hypot(x - vx, y - vy) < 0.44 and math.hypot(x1 - vx, y1 - vy) > 0.01:
                    # only a problem for vias of another net
                    if not any(abs(c[0] - vx) < 1e-6 and abs(c[1] - vy) < 1e-6 and c[2] == nm for c in conn):
                        return False
        return True

    def add_stub(cx, cy, vx, vy, nm, layer):
        stubs.append((cx, cy, vx, vy, nm, layer))
        t = pcbnew.PCB_TRACK(board)
        t.SetStart(pcbnew.VECTOR2I(mm(cx), mm(cy)))
        t.SetEnd(pcbnew.VECTOR2I(mm(vx), mm(vy)))
        t.SetWidth(mm(0.15))
        t.SetLayer(layer)
        t.SetNet(net(nm))
        board.Add(t)

    def add_via(vx, vy, nm, small=False):
        v = pcbnew.PCB_VIA(board)
        v.SetPosition(pcbnew.VECTOR2I(mm(vx), mm(vy)))
        v.SetViaType(pcbnew.VIATYPE_THROUGH)
        v.SetWidth(mm(0.45 if small else 0.5))
        v.SetDrill(mm(0.2 if small else 0.25))
        v.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
        v.SetNet(net(nm))
        board.Add(v)
        vias.append((vx, vy))
        conn.append((vx, vy, nm, None))

    placed = joined = failed = small_n = 0
    dirs = [(math.cos(a * math.pi / 8), math.sin(a * math.pi / 8)) for a in range(16)]

    def candidates(f, cx, cy, es):
        """(distance, direction) in the order to try them. For a pad of a big IC the directions that point at the middle of the
        package come first, at every distance: the via goes into the ring between the pads and the exposed pad, and the
        outside of the package stays free for the signals that have to leave it."""
        fc = f.GetPosition()
        if f.GetReference()[0] == "U" and len(f.Pads()) >= 16:
            vx, vy = ToMM(fc.x) - cx, ToMM(fc.y) - cy
            n = math.hypot(vx, vy) or 1.0
            vx, vy = vx / n, vy / n
            inward = sorted((d for d in dirs if d[0] * vx + d[1] * vy >= 0.5), key=lambda d: -(d[0] * vx + d[1] * vy))
            groups = [inward, [d for d in dirs if d not in inward]]
        else:
            groups = [dirs]
        for g in groups:
            for e in es:
                for d in g:
                    yield e, d
    pads = []
    for f in sorted(board.GetFootprints(), key=lambda f: f.GetReference()):
        for p in f.Pads():
            if p.GetNetname() in nets and p.GetAttribute() == pcbnew.PAD_ATTRIB_SMD:
                pads.append((f, p))
    todo = []
    fl = []                                    # pads still without a connection after the first pass
    for (f, p) in pads:
        bb = p.GetBoundingBox()
        r = (ToMM(bb.GetLeft()), ToMM(bb.GetTop()), ToMM(bb.GetRight()), ToMM(bb.GetBottom()))
        layer = pcbnew.F_Cu if p.IsOnLayer(pcbnew.F_Cu) else pcbnew.B_Cu
        cx, cy = ToMM(p.GetPosition().x), ToMM(p.GetPosition().y)
        if any(r[0] <= vx <= r[2] and r[1] <= vy <= r[3] for (vx, vy) in vias):
            conn.append((cx, cy, p.GetNetname(), layer))
            connected.add(key(f, p))
            continue                           # a pad that already has a via inside it (thermal pads)
        todo.append((f, p, r, layer, cx, cy))
    todo.sort(key=lambda t: (0 if t[0].GetReference()[0] in "UJY" else 1, t[0].GetReference()))   # ICs and connectors have the fewest options: first
    for (f, p, r, layer, cx, cy) in todo:
        nm = p.GetNetname()
        hw, hh = (r[2] - r[0]) / 2, (r[3] - r[1]) / 2
        done = False
        if f.GetReference()[0] == "U":
            # an IC pin right next to a same-net pad that is already tied to the plane (the exposed pad of a DFN, say)
            # is bridged to it by a short stub instead of taking a via of its own
            best = None
            for r2 in ob:
                if r2[4] in connected and r2[5] == nm and r2[4] != key(f, p) and r2[6][0 if layer == pcbnew.F_Cu else 1]:
                    gap = math.hypot(max(r2[0] - r[2], 0.0, r[0] - r2[2]), max(r2[1] - r[3], 0.0, r[1] - r2[3]))
                    if gap <= 0.45 and (best is None or gap < best[0]):
                        best = (gap, r2)
            if best is not None:
                r2 = best[1]
                tx = min(max(cx, r2[0] + 0.1), r2[2] - 0.1)
                ty = min(max(cy, r2[1] + 0.1), r2[3] - 0.1)
                if stub_ok(cx, cy, tx, ty, key(f, p), r, nm, layer):
                    add_stub(cx, cy, tx, ty, nm, layer)
                    conn.append((cx, cy, nm, layer))
                    connected.add(key(f, p))
                    joined += 1
                    continue
        for lanes_on in (True, False):         # keep the escape lanes free if there is any way to
            use_lanes[0] = lanes_on
            for e, (dx, dy) in candidates(f, cx, cy, (0.46, 0.60, 0.78, 1.0, 1.3, 1.7, 2.2, 2.8, 3.5)):
                ext = hw * abs(dx) + hh * abs(dy)
                vx, vy = cx + dx * (ext + e), cy + dy * (ext + e)
                if via_ok(vx, vy, key(f, p), nm) and stub_ok(cx, cy, vx, vy, key(f, p), r, nm, layer):
                    add_stub(cx, cy, vx, vy, nm, layer)
                    add_via(vx, vy, nm)
                    conn.append((cx, cy, nm, layer))
                    placed += 1
                    done = True
                    break
            if not done:
                # tight spot: the smallest via the rules allow (0.45 / 0.2), closer to the pad
                for e, (dx, dy) in candidates(f, cx, cy, (0.40, 0.50, 0.62, 0.78, 1.0, 1.3, 1.7, 2.2, 2.8, 3.5)):
                    ext = hw * abs(dx) + hh * abs(dy)
                    vx, vy = cx + dx * (ext + e), cy + dy * (ext + e)
                    if via_ok(vx, vy, key(f, p), nm, True) and stub_ok(cx, cy, vx, vy, key(f, p), r, nm, layer):
                        add_stub(cx, cy, vx, vy, nm, layer)
                        add_via(vx, vy, nm, True)
                        conn.append((cx, cy, nm, layer))
                        placed += 1
                        small_n += 1
                        done = True
                        break
            if done:
                break
        use_lanes[0] = True
        if done:
            connected.add(key(f, p))
        else:
            fl.append((f, p, r, layer, cx, cy))

    # second pass: join a pad with no room of its own to the nearest already-connected same-net pad or via
    progress = True
    while fl and progress:
        progress = False
        for item in list(fl):
            (f, p, r, layer, cx, cy) = item
            nm = p.GetNetname()
            cands = sorted((c for c in conn if c[2] == nm and (c[3] is None or c[3] == layer) and (c[0], c[1]) != (cx, cy)),
                           key=lambda c: math.hypot(c[0] - cx, c[1] - cy))
            for c in cands:
                if math.hypot(c[0] - cx, c[1] - cy) > 6.0:
                    break
                if stub_ok(cx, cy, c[0], c[1], key(f, p), r, nm, layer):
                    add_stub(cx, cy, c[0], c[1], nm, layer)
                    conn.append((cx, cy, nm, layer))
                    fl.remove(item)
                    joined += 1
                    progress = True
                    break
    for (f, p, r, layer, cx, cy) in fl:
        print("  fanout: no room for %s pad %s (%s)" % (f.GetReference(), p.GetNumber(), p.GetNetname()))
    print("fanout: %d plane vias placed (%d of them 0.45/0.2), %d pads joined to a neighbour, %d pads without room" % (placed, small_n, joined, len(fl)))


fanout_planes()

# ================================================================== design rules
ds = board.GetDesignSettings()
ds.m_TrackMinWidth = mm(0.1)
ds.m_ViasMinSize = mm(0.45)
ds.m_MinThroughDrill = mm(0.2)
ds.m_CopperEdgeClearance = mm(0.3)
ds.m_HoleToHoleMin = mm(0.3)
ds.m_HoleClearance = mm(0.2)          # JLCPCB: via hole to track 0.2 mm
ds.m_MinClearance = mm(0.1)
ns = ds.m_NetSettings
d = ns.m_DefaultNetClass
d.SetClearance(mm(0.1))
d.SetTrackWidth(mm(0.15))
d.SetViaDiameter(mm(0.5))
d.SetViaDrill(mm(0.25))

# ================================================================== planes: In1.Cu = GND, In2.Cu = 3.3 V
def plane(layer, netname, inset=0.35):
    z = pcbnew.ZONE(board)
    z.SetLayer(layer)
    z.SetNet(net(netname))
    z.SetMinThickness(mm(0.15))
    z.SetLocalClearance(mm(0.2))
    z.SetPadConnection(pcbnew.ZONE_CONNECTION_THERMAL)
    z.SetThermalReliefGap(mm(0.2))
    z.SetThermalReliefSpokeWidth(mm(0.3))
    o = z.Outline()
    o.NewOutline()
    for (x, y) in outline_pts(inset):
        o.Append(mm(x), mm(-y))
    board.Add(z)
    return z


plane(pcbnew.In1_Cu, "GND")
if int(os.environ.get("LAYERS", "4")) == 6:
    plane(pcbnew.In4_Cu, "V33")           # In2 and In3 carry signals
else:
    plane(pcbnew.In2_Cu, "V33")

if __name__ == "__main__":
    out = sys.argv[1]
    board.Save(out)
    json.dump(C.parts, open(out.replace(".kicad_pcb", "-parts.json"), "w"), indent=1)
    print("saved", out, "parts:", len(C.parts), "nets:", len(C.nets))
