# VLY-1 stage 1B carrier board

A 97 x 100 mm, 2-layer board that replaces the breadboard in the maker build. The display plugs
straight into it, the Pico sits in sockets, and the boost and amplifier modules, the cells, the slide
switch and the eight buttons connect to it. Same circuit as the build guide's wiring tables (A, B, C, D);
nothing new is invented, it is just soldered.

**Status: ordered 6 Dec 2026 (gerbers `out/vly1-carrier-1b-gerbers.zip`), not yet received or built.** A first board can have a mistake, so keep the
breadboard route going until this one is proven. When it arrives, follow `BRINGUP.md`.

![front](out/layout-front.png)
![rear](out/layout-rear.png)

## The two faces

- **Front** (the display side): one 20-pin female socket for the display's 8-bit pin row, and four M2.5
  holes for the display's corner posts. Nothing else, so the display covers a flat board.
- **Rear**: everything else. Pico 2 in two 20-pin sockets (USB at the bottom edge, chips facing out), the boost
  module (3-pin socket), the amplifier (5-pin socket), 1 k and 0.1 uF for the audio, two optional
  100 uF capacitors, screw terminals for the cells and the slide switch, and wire pads for the buttons.
  The box above the Pico (x -34 to 34, y 11 to 46 on the picture) is kept free for the battery holder.

The through-hole parts on the rear are soldered from the front. Solder the rear parts first, then the
display socket, then plug the display in last.

## Parts (see `bom.csv`)

| Qty | Part | Notes |
|---|---|---|
| 3 | 1x20 female header, 2.54 mm | display socket (1) and Pico sockets (2); the display pins are 6 mm long, so a normal tall socket (8.5 mm) |
| 1 | 1x3 female header | boost module |
| 1 | 1x5 female header | amplifier |
| 2 | 2-position screw terminal, 5.08 mm | cells, slide switch |
| 1 | 1 k resistor, 1/4 W | audio |
| 1 | 0.1 uF disc capacitor, 5 mm pitch | audio |
| 2 | 100 uF electrolytic, 6.3 mm or smaller, 2.5 mm pitch | optional, recommended: one on the 3.3 V rail, one on the cell side |
| 3 | 1x5, 1x3, 1x3 pin headers | optional: or solder the button wires straight into the holes |
| 4 | M2.5 standoff, 11 mm, female-female | display posts |
| 8 | M2.5 x 5 mm screw | 4 through the board from the rear, 4 through the display from the front |

## Wiring to the board

| Pad group | Pads (top to bottom on the board's rear silkscreen) | Connects to |
|---|---|---|
| CELLS | + / - | the holder's red / black lead |
| SLIDE SWITCH | mid / end | switch middle pin / switch end pin (the two pads are the switch contacts; bridge them with a wire to run without the slider) |
| D-PAD | GND, UP, DOWN, LEFT, RIGHT | the four d-pad tact switches: one signal wire each, ground chained |
| A B | GND, A, B | the A and B tact switches |
| START SEL | GND, START, SELECT | the START and SELECT tact switches |
| TEST | GND, 3.3V, CELLS | meter probes (no connections needed) |

The amplifier's speaker terminal is on the amplifier itself; the speaker wires go there, as in the guide.

## Net list in one line

cells + -> CELLS "+" and the SLIDE SWITCH "mid" pad; slide switch end -> SLIDE SWITCH "end" pad, which is the switched
cell rail: boost VIN and Pico VSYS (pin 39). Boost VOUT -> 3.3 V rail: display Vin and RD, amplifier VIN.
Every GND is the pour on both layers. Pico GP2-GP9 -> the button pads; GP10-GP17 -> D0-D7; GP18 WR; GP19 C/D;
GP20 CS; GP21 RST; GP22 Lite; GP26 -> 1 k -> amplifier In+ with 0.1 uF to GND; amplifier In- and Gnd to GND;
Shutdown and the touch pins are left open. `out/vly1-carrier-1b-netlist.txt` lists every pad.

## Things to know before ordering

1. **The display socket order comes from Adafruit's fab print.** Pins from the top of the board's front
   view: D7 D6 D5 D4 D3 D2 D1 D0, four touch pins, Lite, RST, RD, WR, C/D, CS, Vin, GND. The row is
   centred on the display's width, 3.05 mm in from its short edge, as on the print. Hold the display above
   the board (or print the board outline at 100 %) and check that the pin row and the four holes line up
   before ordering. The 4 holes are 91.44 x 60.96 mm, the values you measured.
2. **The amplifier may lie either way round.** Its 5 pins go into the socket marked In+ / In- / Shutdown /
   2-5VDC / Gnd; the board body then points toward the edge or toward the Pico. There is room for both.
   Match the labels on the amplifier to the labels on the carrier.
3. **Terminal blocks** have a wire opening on one long side. Mount them so the openings face the board's
   bottom edge, where there is room for the wires.
4. **USB power.** With the USB cable in, the Pico's VSYS sits near 4.7 V and so does the switched cell rail
   (and the boost module output, the 3.3 V rail). The display breakout and the amplifier accept 5 V on
   their power pins; the Pico I/O stays at 3.3 V. This is the same as on the breadboard. Flash with the
   slide switch off and no cells in, as the guide says.
5. The single ground pour is connected to the Pico pins and the sockets with thermal reliefs. Six pads
   have one spoke instead of two; they are connected, KiCad's check just prefers two.

## Rebuild

`python3 build.py` regenerates everything in `out/`: `make_carrier.py` builds the board with KiCad's Python API,
Freerouting routes it (it retries until the design-rule check is clean), `preview.py` draws the pictures, and the
Gerber / drill zip is `out/vly1-carrier-1b-gerbers.zip`. Needs KiCad 7, Java and xvfb. Edit the constants at the top of
`make_carrier.py` to move parts.
