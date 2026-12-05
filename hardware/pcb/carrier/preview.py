#!/usr/bin/env python3
"""Annotated pictures of the carrier: python3 preview.py board.kicad_pcb outdir

Draws the real tracks and pads from the board file and, around them, the parts
that plug in (display, Pico, amplifier, boost module, battery holder), so the
layout can be judged by eye.  Writes layout-front.svg and layout-rear.svg;
render.cjs turns them into PNG.  Front view = looking at the front of the
console (same frame as the shell); rear view = the board turned over like a page.
"""
import sys
import pcbnew
from pcbnew import ToMM

pcb, outdir = sys.argv[1], sys.argv[2]
b = pcbnew.LoadBoard(pcb)
S = 10.0                        # px per mm
X0, X1, Y0, Y1 = -92.0, 92.0, -68.0, 68.0
W, H = (X1 - X0) * S, (Y1 - Y0) * S + 90


def tr(x, y, rear):
    return ((-x if rear else x) - X0) * S, (-y - Y0) * S + 60


def mm_(v):
    return ToMM(v)


def rect(x0, y0, x1, y1, rear, **kw):
    ax, ay = tr(x0, y0, rear)
    bx, by = tr(x1, y1, rear)
    x, y = min(ax, bx), min(ay, by)
    attrs = " ".join('%s="%s"' % (k.replace("_", "-"), v) for k, v in kw.items())
    return '<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" %s/>' % (x, y, abs(bx - ax), abs(by - ay), attrs)


def label(x, y, s, rear, size=2.4, anchor="middle", fill="#fff", weight="normal"):
    px, py = tr(x, y, rear)
    if rear and anchor in ("start", "end"):
        anchor = "end" if anchor == "start" else "start"      # the page is mirrored
    return '<text x="%.1f" y="%.1f" font-size="%.1f" text-anchor="%s" fill="%s" font-weight="%s" font-family="Helvetica,Arial,sans-serif">%s</text>' % (
        px, py, size * S, anchor, fill, weight, s)


def build(rear):
    o = []
    o.append('<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d">' % (W, H, W, H))
    o.append('<rect width="100%%" height="100%%" fill="#14181c"/>')
    title = "REAR of the carrier (turn the board over like a page)" if rear else "FRONT of the carrier (the side the display sits on)"
    o.append('<text x="%.1f" y="42" font-size="34" text-anchor="middle" fill="#e8eef4" font-weight="bold" font-family="Helvetica,Arial,sans-serif">%s</text>' % (W / 2, title))
    # shell outline (v1)
    if not rear:
        o.append(rect(-88, -64, 88, 64, rear, fill="none", stroke="#6b7785", stroke_width=1.5, stroke_dasharray="12 8", rx=40))
        o.append(label(-86, 61, "current shell outline (176 x 128)", rear, 2.2, "start", "#8a97a6"))
    # board
    pts = [(-48.3 + 2.5, -45), (48.3 - 2.5, -45), (48.3, -42.5), (48.3, 52.5), (45.8, 55), (-45.8, 55), (-48.3, 52.5), (-48.3, -42.5)]
    poly = " ".join("%.1f,%.1f" % tr(x, y, rear) for x, y in pts)
    o.append('<polygon points="%s" fill="#0f4d2e" stroke="#d9e7de" stroke-width="2"/>' % poly)
    # copper
    col = {"F.Cu": "#d45050", "B.Cu": "#4c8be0"}
    want = "B.Cu" if rear else "F.Cu"
    other = "F.Cu" if rear else "B.Cu"
    for layer, op in ((other, 0.30), (want, 0.95)):
        for t in b.GetTracks():
            if t.GetClass() == "PCB_TRACK" and b.GetLayerName(t.GetLayer()) == layer:
                x0, y0, x1, y1 = (mm_(t.GetStart().x), -mm_(t.GetStart().y), mm_(t.GetEnd().x), -mm_(t.GetEnd().y))
                ax, ay = tr(x0, y0, rear)
                bx, by = tr(x1, y1, rear)
                o.append('<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="%s" stroke-opacity="%.2f" stroke-width="%.1f" stroke-linecap="round"/>' % (
                    ax, ay, bx, by, col[layer], op, mm_(t.GetWidth()) * S))
    if not rear:
        # buttons (on the front wall of the shell, in front of the board)
        for (x, y, n) in [(-67, 24, "UP"), (-67, 4, "DOWN"), (-77, 14, "LEFT"), (-57, 14, "RIGHT"), (72, 21, "A"), (60, 9, "B"),
                          (-12, -38, "START"), (12, -38, "SELECT")]:
            px, py = tr(x, y, rear)
            o.append('<circle cx="%.1f" cy="%.1f" r="50" fill="none" stroke="#a78bfa" stroke-width="2"/>' % (px, py))
            o.append(label(x, y - 0.8, n, rear, 1.9, "middle", "#c4b5fd"))
    # parts ghosts (under the pads)
    if rear:
        # Pico 2
        o.append(rect(-10.5, -43.6, 10.5, 7.4, rear, fill="#1f7a3a", fill_opacity="0.55", stroke="#7be38f", stroke_width="2"))
        o.append(rect(-4, -45.4, 4, -43.6, rear, fill="#b8c2cc", fill_opacity="0.8", stroke="#fff", stroke_width="1.5"))
        o.append(label(0, -48.0, "USB", rear, 2.2, "middle", "#fff"))
        o.append(label(0, -12, "PICO 2", rear, 3.0, "middle", "#d6ffe0", "bold"))
        o.append(label(0, -9, "(on its sockets, chips facing you)", rear, 1.8, "middle", "#d6ffe0"))
        # boost
        o.append(rect(-28.8, -22.0, -17.4, -13.1, rear, fill="#d9a441", fill_opacity="0.35", stroke="#f2c76d", stroke_width="2"))
        # amp
        o.append(rect(29.0, -39.1, 44.0, -15.1, rear, fill="#2f6fd0", fill_opacity="0.30", stroke="#8db8ff", stroke_width="2", stroke_dasharray="10 6"))
        o.append(label(36.5, -26, "AMP", rear, 2.6, "middle", "#cfe2ff", "bold"))
        o.append(label(36.5, -23, "(may also lie the other way)", rear, 1.5, "middle", "#cfe2ff"))
        # battery bay
        o.append(rect(-34.1, 11.5, 34.1, 45.9, rear, fill="#555", fill_opacity="0.22", stroke="#b0b8c0", stroke_width="2", stroke_dasharray="14 8"))
        o.append(label(0, 30, "BATTERY HOLDER sits here (68 x 34, 19 tall)", rear, 2.4, "middle", "#d0d7de"))
        o.append(label(0, 27, "keep this box free of tall parts", rear, 1.8, "middle", "#d0d7de"))
    else:
        # display outline
        o.append(rect(-48.25, -5.95, 48.25, 49.95, rear, fill="#3566d4", fill_opacity="0.30", stroke="#9bb8ff", stroke_width="2"))
        o.append(rect(-38.0, 3.0, 36.0, 47.0, rear, fill="none", stroke="#9bb8ff", stroke_width="1", stroke_dasharray="6 6"))
        o.append(label(0, 24, "DISPLAY", rear, 4.2, "middle", "#dbe6ff", "bold"))
        o.append(label(0, 20.5, "Adafruit 3.5 in, sits 11 mm in front of this board", rear, 2.0, "middle", "#dbe6ff"))
        o.append(label(0, 17.5, "its 8-bit pin row plugs into the socket on the left", rear, 2.0, "middle", "#dbe6ff"))
    # holes and pads
    for fp in b.GetFootprints():
        for p in fp.Pads():
            c = p.GetPosition()
            x, y = mm_(c.x), -mm_(c.y)
            px, py = tr(x, y, rear)
            d = mm_(p.GetDrillSize().x)
            sz = mm_(p.GetSize().x)
            if p.GetAttribute() == pcbnew.PAD_ATTRIB_NPTH:
                o.append('<circle cx="%.1f" cy="%.1f" r="%.1f" fill="#14181c" stroke="#e8eef4" stroke-width="2"/>' % (px, py, d / 2 * S))
            else:
                onf = fp.GetLayerName() == "F.Cu"
                # pads are through-hole: draw on both views
                o.append('<circle cx="%.1f" cy="%.1f" r="%.1f" fill="#e3c35a"/>' % (px, py, sz / 2 * S))
                o.append('<circle cx="%.1f" cy="%.1f" r="%.1f" fill="#14181c"/>' % (px, py, d / 2 * S))
    # module and connector labels
    L = []
    if rear:
        L += [(-23.0, -10.8, "BOOST", "middle", "#ffe3a3"),
              (-37.0, -33.8, "CELLS", "middle", "#fff"), (-22.0, -33.8, "SLIDE SWITCH", "middle", "#fff"),
              (-41.5, -9.5, "D-PAD", "middle", "#fff"), (-41.0, -23.3, "A B", "middle", "#fff"),
              (-30.0, -23.3, "START SEL", "middle", "#fff"), (-39.0, 8.5, "TEST", "middle", "#fff"),
              (-26.0, 5.6, "100uF", "middle", "#ddd"), (13.5, -17.0, "1k", "middle", "#ddd")]
    for (x, y, s, a, c) in L:
        o.append(label(x, y, s, rear, 2.0, a, c))
    o.append("</svg>")
    return "\n".join(o)


for rear, name in ((False, "layout-front.svg"), (True, "layout-rear.svg")):
    open(outdir + "/" + name, "w").write(build(rear))
print("wrote layout-front.svg layout-rear.svg")
