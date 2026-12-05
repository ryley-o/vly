# VLY-1 main board (stage 2): design brief

Status: **brief only, 5 Dec 2026. No schematic or layout yet.** This is the board that replaces the Pico, the breakouts and
the carrier with one factory-assembled board. It is drawn after the stage 1B carrier works, because the carrier
proves the circuit, the display and the firmware first. Nothing below is built.

## What it replaces

| Stage 1B carrier | Stage 2 main board |
|---|---|
| Pico 2 module in sockets | RP2350A chip, boot flash and crystal on the board |
| Pololu boost module | a 3.3 V boost IC on the board |
| PAM8302 breakout | the PAM8302A chip (or similar) on the board |
| Adafruit 2050 breakout on a header | a bare 3.5 in panel on a connector |
| screw terminals, wire pads | battery contacts and button pads on the board |
| soldered by hand | placed and soldered by the board factory |

## Decisions I need (my default in bold)

1. **USB.** The first decision (Nov) was no USB, factory-programmed through test pads. The 2 Dec decision (games free, the
   console is a maker's build) reopened it. **Default: a USB-C port.** A maker flashes games by dragging a file onto the
   console. A port costs about $0.30 and one board edge cutout.
2. **Cartridges.** **Default: no cartridge connector on rev A.** Games live in the board's flash (2 MB; 16 MB flash is
   about $0.30 more and holds many games). A footprint for the cartridge connector can come on a later revision if you
   still want cartridges. It stays an add-on, not the main way.
3. **Display.** **Default: a generic 3.5 in 480 x 320 panel with an 8-bit parallel interface (ILI9488 or ST7796 class),
   on a flat-cable connector.** The firmware already supports two chips. The exact panel is **unverified**: I need to find
   one that is sold in volume with a documented connector and its datasheet, then check the connector, the pin order, the
   thickness and the viewing angle. Until the stage 1 display works, we only know the Adafruit 2050 (HX8357D) works on
   paper.

## Block diagram

```
2 AA cells -> slide switch -> 3.3 V boost -> 3.3 V rail -> RP2350A, flash, display, amp
                                         \-> backlight driver (LED current from the rail, GPIO dims)
USB-C 5 V -> (diode, only for flashing and charging nothing) -> same rail through a power-path diode
RP2350A: QSPI flash (2 MB or 16 MB), 12 MHz crystal, 8 buttons on GPIO, 8-bit parallel display on PIO,
         PWM audio -> amp -> 40 mm speaker, USB data to the connector (boot button on a pad)
```

## Pin map

Keep the carrier's pin map so firmware does not change: buttons GP2-GP9, display D0-D7 GP10-GP17, WR GP18, C/D GP19,
CS GP20, RST GP21, backlight GP22, audio GP26. The RP2350A has enough pins; the cartridge SPI would take others later.

## Hardware requirements that need the datasheets (to verify before drawing, not from memory)

- The RP2350A's minimal circuit from Raspberry Pi's "Hardware design with RP2350": the core regulator needs its inductor
  and capacitors, the analogue supply needs its filter, the crystal needs its load capacitors and series resistor, the USB
  lines need their series resistors, QSPI flash wiring and the boot button.
- Boost IC: input range must cover two alkaline cells down to about 1.8 V (the cells fall to 0.9 V each); output 3.3 V at
  roughly 500 mA peak (display, backlight, Pico-class load, amp at volume). Pick a part with an inductor and caps listed in its datasheet.
- Power-path: when the cells are in and USB is plugged in, the two sources must not fight. A diode or an ideal-diode part.
- Backlight: a constant-current driver or a resistor and a transistor, depending on the panel's LED rating.
- Amplifier: the PAM8302A circuit from its datasheet (it is what the breakout uses).
- Battery contacts: spring contacts for two AA cells, with the polarity marked, reverse protection with a diode or a MOSFET.
- Test points: every rail, the SWD pins (for factory programming and debugging), boot button.

## Mechanical

The board's outline follows the shell. For rev A the shell is the printed maker shell v2 (a cousin of the carrier's), so
the main board keeps the carrier's display hole pattern and the button pads at the same places, and shrinks everything else.
It is a 2-layer board if the routing allows (the carrier is two layers). A 4-layer board costs more but is easier for
the chip, the crystal and the USB pair. Decide when the schematic is routed.

## Order of work

1. You confirm the three decisions above.
2. I verify the datasheet items and write the schematic as a KiCad netlist (the same Python generator route as the carrier).
3. Layout and routing, DRC, 3D check against the shell, then fabrication files and a bill of materials with part numbers
   that the factory stocks (checked against its parts library).
4. A review by you, then **a first order of five assembled boards**, not before the carrier is proven and the display works.

## Cost (indicative, from `bom.csv`)

At five assembled boards the price is dominated by setup and parts minimums: probably tens of dollars per board plus
shipping. The $15-16 per console figure is the 1,000-unit price. Real quotes come from the factory when the bill of materials exists.
