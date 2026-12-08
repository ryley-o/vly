#!/usr/bin/env python3
"""Pre-route the nets that Freerouting keeps failing on, before it starts.

    python3 preroute.py board.kicad_pcb [net ...]          (the board is rewritten in place)

On the unrouted board there is room: only the plane fan-out copper exists.  The hard nets (the south row of the RP2350, the
USB-C breakout) are laid first with the grid router of complete.py, in the order given (default: PRE_ORDER below), and
build.py hands them to Freerouting as fixed wires.  The router then only has the easy majority of the nets left to do.
"""
import sys
import pcbnew
import complete as C
import ripup as R
from pcbnew import ToMM

# nets named explicitly; nets on pins 31..45 of U1 (its south row) are added automatically
USB = ["VBUS", "CC1", "CC2", "USB_DP", "USB_DM", "USB_DP_U", "USB_DM_U"]


def auto_nets(board):
    """every signal net with a pad on U1's south row, plus the USB breakout nets that exist"""
    names = set()
    for f in board.GetFootprints():
        if f.GetReference() != "U1":
            continue
        for p in f.Pads():
            n = p.GetNumber()
            if n.isdigit() and 31 <= int(n) <= 45 and p.GetNetname() not in ("", "GND", "V33", "V11"):
                names.add(p.GetNetname())
    have = {str(n.GetNetname()) for n in board.GetNetInfo().NetsByNetcode().values()}
    return names, [u for u in USB if u in have]


def net_span(board, name):
    xs, ys = [], []
    for f in board.GetFootprints():
        for p in f.Pads():
            if p.GetNetname() == name:
                xs.append(ToMM(p.GetPosition().x))
                ys.append(ToMM(p.GetPosition().y))
    return (max(xs) - min(xs)) + (max(ys) - min(ys)) if xs else 0.0


def main():
    path = sys.argv[1]
    only = sys.argv[2:]
    board = pcbnew.LoadBoard(path)
    C.NETS.update({str(n.GetNetname()): n for n in board.GetNetInfo().NetsByNetcode().values()})
    if only:
        order = only
    else:
        south, usb = auto_nets(board)
        order = usb + sorted(south - set(usb), key=lambda n: net_span(board, n))        # short ones first
    R.MAX_OPS = 0
    r = R.Ripper(board, set())
    done, failed = [], []
    for net in order:
        ok = r.connect(net, print)
        (done if ok else failed).append(net)
        print("  preroute %-12s %s" % (net, "ok" if ok else "FAILED"))
    board.Save(path)
    print("preroute: %d nets laid, %d failed (%s)" % (len(done), len(failed), ", ".join(failed) or "none"))
    with open(path + ".pre", "w") as fh:
        fh.write("\n".join(done))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
