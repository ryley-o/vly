"""Custom footprints for the VLY-1 main board (pad data read from the manufacturers' drawings).

All coordinates are footprint-local, KiCad frame (x right, y DOWN), millimetres.
"""
import pcbnew
from pcbnew import FromMM as mm
from vlylib import new_fp, add_pad, P, board, load


def fp_line(f, x0, y0, x1, y1, layer=pcbnew.F_SilkS, w=0.12):
    s = pcbnew.FP_SHAPE(f)
    s.SetShape(pcbnew.SHAPE_T_SEGMENT)
    s.SetLayer(layer)
    s.SetStart(pcbnew.VECTOR2I(mm(x0), mm(y0)))
    s.SetEnd(pcbnew.VECTOR2I(mm(x1), mm(y1)))
    s.SetStart0(pcbnew.VECTOR2I(mm(x0), mm(y0)))
    s.SetEnd0(pcbnew.VECTOR2I(mm(x1), mm(y1)))
    s.SetWidth(mm(w))
    f.Add(s)


def fp_rect(f, x0, y0, x1, y1, layer=pcbnew.F_SilkS, w=0.12):
    fp_line(f, x0, y0, x1, y0, layer, w)
    fp_line(f, x1, y0, x1, y1, layer, w)
    fp_line(f, x1, y1, x0, y1, layer, w)
    fp_line(f, x0, y1, x0, y0, layer, w)


# ------------------------------------------------------------------ U1  RP2350A, QFN-60 7 x 7, 0.4 pitch
def qfn60():
    """Land pattern of Raspberry Pi's RP2350A minimal design (MIT): pads 0.7 x 0.23 at +-3.45,
    exposed pad 3.4 x 3.4.  Pin 1 top-left, counter-clockwise."""
    f = new_fp("QFN-60-1EP_7x7mm_P0.4mm_EP3.4x3.4mm")
    for k in range(1, 16):
        add_pad(f, k, -3.45, -2.8 + 0.4 * (k - 1), 0.7, 0.23)
    for k in range(16, 31):
        add_pad(f, k, -2.8 + 0.4 * (k - 16), 3.45, 0.23, 0.7)
    for k in range(31, 46):
        add_pad(f, k, 3.45, 2.8 - 0.4 * (k - 31), 0.7, 0.23)
    for k in range(46, 61):
        add_pad(f, k, 2.8 - 0.4 * (k - 46), -3.45, 0.23, 0.7)
    ep = add_pad(f, 61, 0, 0, 3.4, 3.4)
    ep.SetLocalSolderPasteMarginRatio(-0.3)
    fp_rect(f, -3.6, -3.6, 3.6, 3.6)
    fp_line(f, -4.2, -3.2, -3.6, -3.2)      # pin 1 mark
    return f


# ------------------------------------------------------------------ J1  50-pin 0.5 mm FPC connector, flip lock
FPC_BODY_BACK = 0.275      # housing back edge (below the pad centre line), local y
FPC_BODY_FRONT = 5.6       # housing front (the cable opening), local y


def fpc50():
    """XUNPU-style 50-pin 0.5 mm FPC connector (LCSC C7527553, drawing LXFPC-052001).
    Pads 0.30 x 1.25 at 0.5 pitch, pin 1 at local x = -12.25; hold-down tabs 2.0 x 2.5.
    The cable enters from local +y (the opening), the solder tails are at local y = 0."""
    f = new_fp("FPC-50P-0.5mm-Bottom-Contact")
    for k in range(1, 51):
        add_pad(f, k, -12.25 + 0.5 * (k - 1), 0.0, 0.30, 1.25)
    for sx in (-1, 1):
        add_pad(f, "T", sx * 13.94, 2.575, 2.0, 2.5)
    fp_rect(f, -14.7, FPC_BODY_BACK, 14.7, FPC_BODY_FRONT)
    fp_line(f, -12.25, -1.2, -11.25, -1.2)  # pin 1 end
    return f


# ------------------------------------------------------------------ SW1-8  XKB TS-1187A tact switch, 5.1 x 5.1
def tact1187():
    """Pads 1.0 x 0.75 at (+-3.0, +-1.875) (drawing: 7.0 outer, 5.0 inner, 4.5 outer, 3.0 inner).
    Pads on the same long side are linked inside: 1+2 on one row, 3+4 on the other."""
    f = new_fp("SW_Tact_XKB_TS-1187A_5.1x5.1")
    add_pad(f, 1, -3.0, -1.875, 1.0, 0.75)
    add_pad(f, 2, 3.0, -1.875, 1.0, 0.75)
    add_pad(f, 3, -3.0, 1.875, 1.0, 0.75)
    add_pad(f, 4, 3.0, 1.875, 1.0, 0.75)
    fp_rect(f, -2.55, -2.55, 2.55, 2.55)
    return f


# ------------------------------------------------------------------ SW9, SW10  TS-1088 tact switch 5.0 x 3.0
def tact1088():
    f = new_fp("SW_Tact_TS-1088_5.0x3.0")
    add_pad(f, 1, -2.225, 0, 1.05, 2.0)
    add_pad(f, 2, 2.225, 0, 1.05, 2.0)
    fp_rect(f, -2.5, -1.5, 2.5, 1.5)
    return f


# ------------------------------------------------------------------ J3.. pogo pin pad (YTC1P-2010-01, flange diameter 2.0)
def pogo_pad():
    f = new_fp("Pogo_YTC1P-2010-01_SMD_D2.0")
    add_pad(f, 1, 0, 0, 2.0, 2.0, shape="circle", paste=True)
    return f


# ------------------------------------------------------------------ inductors
def ind(name, pad_w, pad_h, dx, body_w, body_h):
    f = new_fp(name)
    add_pad(f, 1, -dx, 0, pad_w, pad_h)
    add_pad(f, 2, dx, 0, pad_w, pad_h)
    fp_rect(f, -body_w / 2, -body_h / 2, body_w / 2, body_h / 2)
    return f


def ind_L1():          # AOTA-B201610S3R3-101-T, 2.0 x 1.6
    return ind("L_AOTA-B201610S3R3", 0.7, 1.7, 0.7, 2.0, 1.6)


def ind_L2():          # FNR4020S2R2MT, 4.0 x 4.0
    return ind("L_FNR4020", 1.1, 3.7, 1.5, 4.0, 4.0)


def ind_L3():          # FNR3015S220MT, 3.0 x 3.0
    return ind("L_FNR3015", 0.8, 2.7, 1.15, 3.0, 3.0)


# ------------------------------------------------------------------ BT1  MPD BC2AAPC two-AA holder (through hole, hand soldered)
# Drawing: the pin end is the +u end; post (hole 3.56) on the centre line, 26.16 from the pins;
# pins 13.59 apart.  In the layout view the lower pin (8.61 from the outside edge) is the + terminal.
HOLDER_PIN_DX = 26.16
HOLDER_PIN_PLUS_DY = 6.63       # + pin is this far from the post along the short axis
HOLDER_PIN_MINUS_DY = 6.96      # - pin the other way (13.59 in all)
HOLDER_L, HOLDER_W = 58.0, 30.5


def holder():
    """Footprint expressed in the FRONT view of the board (the part is on the rear): pin end toward +x,
    + pin above the post, - pin below it.  Through-hole pads exist on both faces so no flip is needed."""
    f = new_fp("BatteryHolder_MPD_BC2AAPC_2xAA")
    # KiCad local frame is y down: + pin above the post -> negative y
    add_pad(f, 1, HOLDER_PIN_DX, -HOLDER_PIN_PLUS_DY, 1.9, 1.9, kind="pth", shape="oval", drill=1.17)
    add_pad(f, 2, HOLDER_PIN_DX, HOLDER_PIN_MINUS_DY, 1.9, 1.9, kind="pth", shape="oval", drill=1.17)
    add_pad(f, "P", 0, 0, 3.56, kind="npth", drill=3.56)
    return f


def speaker_pads():
    f = new_fp("Speaker_wire_pads_2x")
    add_pad(f, 1, 0, 0, 2.2, 2.2, kind="pth", shape="circle", drill=1.2)
    add_pad(f, 2, 0, 3.0, 2.2, 2.2, kind="pth", shape="circle", drill=1.2)
    return f


def swd_pads():
    f = new_fp("SWD_pads_3x")
    for i in range(3):
        add_pad(f, i + 1, 0, i * 2.54, 1.7, 1.7, kind="pth", shape="circle", drill=1.0)
    return f


def testpoint(d=1.0):
    f = new_fp("TestPoint_D%.1f" % d)
    add_pad(f, 1, 0, 0, d, d, shape="circle", paste=False)
    return f


def mount_hole(drill=2.7):
    f = new_fp("MountingHole_%.1f" % drill)
    add_pad(f, "", 0, 0, drill, kind="npth", shape="circle", drill=drill)
    return f
