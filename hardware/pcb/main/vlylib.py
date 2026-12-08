"""Shared helpers for the VLY-1 board generators (KiCad 7 pcbnew Python API).

Frame: "front view, y up", the same frame as the shell files.  KiCad's own y axis points
down, so every position goes through P().  Rear-side parts are footprints that were flipped
onto B.Cu; place() works out the orientation so that `rot` means what it says: the part is
turned counter-clockwise by `rot` as seen from the FRONT of the board (for rear parts the
footprint is first mirrored left-right, which is what looking through the board does).
"""
import math
import os
import pcbnew
from pcbnew import FromMM as mm, ToMM

FP = "/usr/share/kicad/footprints/"


class Ctx:
    def __init__(self):
        self.board = pcbnew.BOARD()
        self.board.SetCopperLayerCount(int(os.environ.get("LAYERS", "4")))   # LAYERS=6: F, GND, signal, signal, 3.3 V, B
        self.nets = {}
        self.parts = {}          # ref -> dict(value, lcsc, fp, side, assemble, note)
        self.fps = {}            # ref -> footprint object

    # -------------------------------------------------- coordinates and nets
    @staticmethod
    def P(x, y):
        return pcbnew.VECTOR2I(mm(x), mm(-y))

    def net(self, name):
        if name is None:
            return None
        if name not in self.nets:
            n = pcbnew.NETINFO_ITEM(self.board, name)
            self.board.Add(n)
            self.nets[name] = n
        return self.nets[name]


C = Ctx()
board = C.board
P = C.P
net = C.net


def load(lib, name):
    f = pcbnew.FootprintLoad(FP + lib + ".pretty", name)
    if f is None:
        raise RuntimeError("footprint not found: %s/%s" % (lib, name))
    return f


# ---------------------------------------------------------------- custom footprint builders
def new_fp(name):
    f = pcbnew.FOOTPRINT(board)
    f.SetFPID(pcbnew.LIB_ID("VLY", name))
    return f


SHAPES = {"rect": pcbnew.PAD_SHAPE_RECT, "circle": pcbnew.PAD_SHAPE_CIRCLE,
          "oval": pcbnew.PAD_SHAPE_OVAL, "round": pcbnew.PAD_SHAPE_ROUNDRECT}


def add_pad(f, num, x, y, w, h=None, kind="smd", shape="rect", rot=0.0, drill=None, drill_h=None,
            rratio=0.25, mask=None, paste=True):
    """Pad of footprint f at local (x, y) (KiCad frame: y DOWN), size w x h (mm)."""
    h = w if h is None else h
    p = pcbnew.PAD(f)
    p.SetNumber(str(num))
    p.SetShape(SHAPES[shape])
    if shape == "round":
        p.SetRoundRectRadiusRatio(rratio)
    p.SetSize(pcbnew.VECTOR2I(mm(w), mm(h)))
    if kind == "smd":
        p.SetAttribute(pcbnew.PAD_ATTRIB_SMD)
        ls = p.SMDMask() if paste else pcbnew.LSET()
        if not paste:
            ls.AddLayer(pcbnew.F_Cu)
            ls.AddLayer(pcbnew.F_Mask)
        p.SetLayerSet(ls)
    elif kind == "pth":
        p.SetAttribute(pcbnew.PAD_ATTRIB_PTH)
        p.SetLayerSet(p.PTHMask())
        p.SetDrillSize(pcbnew.VECTOR2I(mm(drill), mm(drill_h or drill)))
    elif kind == "npth":
        p.SetShape(pcbnew.PAD_SHAPE_CIRCLE)
        p.SetAttribute(pcbnew.PAD_ATTRIB_NPTH)
        p.SetLayerSet(p.UnplatedHoleMask())
        p.SetDrillSize(pcbnew.VECTOR2I(mm(drill), mm(drill_h or drill)))
        p.SetSize(pcbnew.VECTOR2I(mm(drill), mm(drill_h or drill)))
    p.SetPosition(pcbnew.VECTOR2I(mm(x), mm(y)))
    p.SetPos0(pcbnew.VECTOR2I(mm(x), mm(y)))
    if rot:
        p.SetOrientationDegrees(rot)
    if mask is not None:
        p.SetLocalSolderMaskMargin(mm(mask))
    f.Add(p)
    return p


# ---------------------------------------------------------------- placement
def _offsets(f):
    c = f.GetPosition()
    return [(ToMM(p.GetPosition().x - c.x), ToMM(p.GetPosition().y - c.y)) for p in f.Pads()]


def place(ref, f, x, y, rot=0.0, side="F", nets=None, value="", lcsc="", assemble=True, note="",
          show_ref=False, ref_size=0.8):
    """Add footprint f to the board at (x, y), front-view frame, and register it."""
    f.SetReference(ref)
    f.SetPosition(P(x, y))
    board.Add(f)
    loc = _offsets(f)                        # local, KiCad y down, orientation 0
    if side == "B":
        f.Flip(f.GetPosition(), True)        # left-right flip onto B.Cu
        loc = [(-a, b) for a, b in loc]      # what looking through the board sees
    r = math.radians(rot)
    want = [(a * math.cos(r) + b * math.sin(r), -a * math.sin(r) + b * math.cos(r)) for a, b in loc]
    done = False
    for a in (rot, -rot, 180 - rot, 180 + rot, rot + 90, rot - 90, 90 - rot, 270 - rot):
        f.SetOrientationDegrees(a)
        got = _offsets(f)
        if all(abs(g[0] - w[0]) < 0.011 and abs(g[1] - w[1]) < 0.011 for g, w in zip(got, want)):
            done = True
            break
    if not done:
        raise RuntimeError("no orientation matches for " + ref)
    f.Value().SetVisible(False)
    f.Reference().SetVisible(show_ref)
    f.Reference().SetTextSize(pcbnew.VECTOR2I(mm(ref_size), mm(ref_size)))
    f.Reference().SetTextThickness(mm(0.12))
    if nets:
        set_nets(f, nets)
    C.parts[ref] = dict(value=value, lcsc=lcsc, fp=str(f.GetFPID().GetLibItemName()), side=side,
                        assemble=assemble, note=note)
    C.fps[ref] = f
    return f


def set_nets(f, mapping):
    for p in f.Pads():
        nm = mapping.get(p.GetNumber())
        if nm:
            p.SetNet(net(nm))


def pad_xy(f, num, which=0):
    k = 0
    for p in f.Pads():
        if p.GetNumber() == str(num):
            if k == which:
                c = p.GetPosition()
                return (ToMM(c.x), -ToMM(c.y))
            k += 1
    raise KeyError(num)


# ---------------------------------------------------------------- graphics
def seg(layer, x0, y0, x1, y1, w=0.1):
    s = pcbnew.PCB_SHAPE(board)
    s.SetShape(pcbnew.SHAPE_T_SEGMENT)
    s.SetLayer(layer)
    s.SetStart(P(x0, y0))
    s.SetEnd(P(x1, y1))
    s.SetWidth(mm(w))
    board.Add(s)
    return s


def arc(layer, cx, cy, r, a0, a1, w=0.1):
    """Arc about (cx, cy), from angle a0 to a1 (degrees, counter-clockwise, front view)."""
    s = pcbnew.PCB_SHAPE(board)
    s.SetShape(pcbnew.SHAPE_T_ARC)
    s.SetLayer(layer)
    pt = lambda a: P(cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a)))
    s.SetArcGeometry(pt(a0), pt((a0 + a1) / 2.0), pt(a1))
    s.SetWidth(mm(w))
    board.Add(s)
    return s


def circle(layer, cx, cy, r, w=0.15, fill=False):
    s = pcbnew.PCB_SHAPE(board)
    s.SetShape(pcbnew.SHAPE_T_CIRCLE)
    s.SetLayer(layer)
    s.SetCenter(P(cx, cy))
    s.SetEnd(P(cx + r, cy))
    s.SetWidth(mm(w))
    s.SetFilled(fill)
    board.Add(s)
    return s


def poly(layer, pts, w=0.1, fill=False):
    s = pcbnew.PCB_SHAPE(board)
    s.SetShape(pcbnew.SHAPE_T_POLY)
    s.SetLayer(layer)
    s.SetFilled(fill)
    s.SetWidth(mm(w))
    ps = pcbnew.VECTOR_VECTOR2I()
    for (x, y) in pts:
        ps.append(P(x, y))
    s.SetPolyPoints(ps)
    board.Add(s)
    return s


def rect(layer, x0, y0, x1, y1, w=0.12):
    for a, b in [((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))]:
        seg(layer, a[0], a[1], b[0], b[1], w)


def text(s, x, y, layer, size=1.0, rot=0.0, thick=0.15, justify=None, bold=False):
    t = pcbnew.PCB_TEXT(board)
    t.SetText(s)
    t.SetLayer(layer)
    t.SetTextSize(pcbnew.VECTOR2I(mm(size), mm(size)))
    t.SetTextThickness(mm(thick))
    t.SetPosition(P(x, y))
    t.SetTextAngleDegrees(rot)
    t.SetBold(bold)
    rear = layer in (pcbnew.B_SilkS, pcbnew.B_Cu, pcbnew.B_Mask)
    if rear:
        t.SetMirrored(True)
    if justify == "L":
        t.SetHorizJustify(pcbnew.GR_TEXT_H_ALIGN_RIGHT if rear else pcbnew.GR_TEXT_H_ALIGN_LEFT)
    elif justify == "R":
        t.SetHorizJustify(pcbnew.GR_TEXT_H_ALIGN_LEFT if rear else pcbnew.GR_TEXT_H_ALIGN_RIGHT)
    board.Add(t)
    return t


def via(x, y, netname, dia=0.5, drill=0.25):
    v = pcbnew.PCB_VIA(board)
    v.SetPosition(P(x, y))
    v.SetViaType(pcbnew.VIATYPE_THROUGH)
    v.SetWidth(mm(dia))
    v.SetDrill(mm(drill))
    v.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
    v.SetNet(net(netname))
    board.Add(v)
    return v


def track(layer, x0, y0, x1, y1, netname, w=0.15):
    t = pcbnew.PCB_TRACK(board)
    t.SetStart(P(x0, y0))
    t.SetEnd(P(x1, y1))
    t.SetWidth(mm(w))
    t.SetLayer(layer)
    t.SetNet(net(netname))
    board.Add(t)
    return t
