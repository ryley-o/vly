# VLY-1 main board: how it is made

This replaces the stage 2 brief. The decisions and the reasons are in [`../../FINAL-DESIGN.md`](../../FINAL-DESIGN.md); this file is about
the generator and how to rebuild the board.

The board is **generated, not drawn**: 144 x 70 mm, rounded corners (R6), four layers (F.Cu signals, In1 GND plane, In2 3.3 V plane,
B.Cu signals), 1.6 mm. Edit a number in the script and re-run; nothing in `out/` is edited by hand.

| File | What |
|---|---|
| `make_main.py` | the generator: footprints, nets, placement, a courtyard `relax()` pass that pushes the passives apart, plane fan-out vias, design rules. Writes a KiCad 7 board |
| `fps.py`, `vlylib.py` | custom footprints and the placement helpers (front-view frame, y up; `place()` handles the rear side) |
| `build.py` | the whole pipeline: generate, export a Specctra DSN, route with Freerouting, import the session, fill the zones, run the DRC, export the factory files |
| `reach.py` | escape check: can every signal pin of a big IC get a track out? Run it after any placement change |
| `complete.py`, `ripup.py`, `preroute.py` | fallback routers (see below) |
| `render.cjs` | draws the previews |
| `BRINGUP.md` | what to do with the first board |

```sh
# needs KiCad 7 (python3 with pcbnew, kicad-cli), Java and xvfb for Freerouting 1.9 (a jar in /tmp/fr/fr.jar)
cd hardware/pcb/main
python3 make_main.py /tmp/board.kicad_pcb          # generate and look at it (about 10 s); prints the relax and fan-out results
FR_PASSES=30 python3 build.py out --nofab          # route (about 18 minutes) and check, without the factory export
FR_PASSES=30 python3 build.py out                  # the full run: gerbers, drill files, BOM, pick-and-place, previews, DRC report
```

How the routing is set up, because it is not the default:

- The two inner layers are marked `power` in the DSN, so Freerouting never puts a signal on a plane. That keeps GND and 3.3 V solid
  but also means the router will not fan a power pad down to its plane. `make_main.py` therefore places every surface-mount GND and
  3.3 V pad's short stub and via itself (`fanout_planes()`): 0.5 / 0.25 mm vias, or 0.45 / 0.2 where there is no room, ICs first.
- **The fan-out must not wall in the signals.** This is what held the routing up for a long time: with vias placed at the first free
  spot, 14 of the RP2350's 45 signal pins sat in pockets of a few square millimetres that no router can get a track out of, and a
  different handful of nets stayed open in every run. Now every fine-pitch signal pad of a U or J part keeps a straight escape lane
  free of other nets' stubs and vias, plane pins of big ICs put their via in the ring between the pads and the exposed pad (inward
  first), an IC pin next to an already connected same-net pad is bridged to it, and the rear decoupling caps sit 4.0 mm from the chip
  centre (`CAP_DY`) with the USB ESD chip pulled towards the connector (`U8_Y`). `reach.py` is the check:
  `python3 reach.py board.kicad_pcb` flood-fills the free copper around each signal pad and must say `0 pads walled in`.
- The rules are the factory's published limits: signal track 0.127 mm (5 mil), core-supply nets V11 / VREG_LX 0.2, power nets 0.3,
  clearance 0.1, via 0.5 / 0.25, copper to edge 0.3, hole clearance 0.2 (JLCPCB 4-layer minimum is 0.09 / 0.09). The build counts the
  DRC categories that would stop a factory (unconnected, clearance, short, hole, track, via, edge, drill, annular).
- `build.py` can try several routing attempts (`FR_ATTEMPTS`); the same input gives the same attempt, so more attempts only help
  after a change. Knobs for experiments are environment variables: `SIG_W`, `SIG_CLR`, `PWR_W`, `PWR_CLR`, `MID_NETS`, `MID_W` (rule
  numbers in um), `SPARE_TP` (the three spare-GPIO test pads), `RELAX_MARGIN`, `CAP_DY`, `U8_Y` (layout), `LAYERS=6` (a six-layer
  stackup with two signal layers, never needed in the end).
- Fallback tools, kept because the next layout change may need them: `complete.py` (grid router that joins the last open pieces of a
  routed board), `ripup.py` (rip-up and re-route of the nets in the way), `preroute.py` (lays chosen nets before Freerouting). On the
  final layout none of them is used: Freerouting finishes the board alone.

The cartridge board is generated the same way in [`../cartridge`](../cartridge).
