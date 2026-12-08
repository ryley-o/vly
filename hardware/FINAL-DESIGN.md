# VLY-1 final handheld: design record

Status: **design frozen 8 Dec 2026; main board routed (0 unconnected nets, no real design-rule errors) and the factory files exported; nothing has been ordered or powered yet.** This is the one
document that says what the final VLY-1 is, why each choice was made, and which numbers are verified and which are still guesses.
Everything under `hardware/pcb/main/`, `hardware/pcb/cartridge/` and `hardware/enclosure/vly1-final.scad` is generated from the
numbers in the scripts next to it; this file is the explanation. Where something is not verified it says so, and "Before you order"
lists what you check.

## 1. What you asked for, and how the design meets it

| You asked for | The design | Evidence / status |
|---|---|---|
| A handheld, perfect-sized screen with a backlight | The 3.5 in, 320 x 480 HX8357D panel from the Adafruit 2050 breakout (84.07 x 54.34 glass, 73.44 x 48.96 active area) on a 50-pin 0.5 mm flat cable. The game image is 160 x 144 at 2x = 320 x 288 px = 48.96 x 44.06 mm, centred in the active area. A TPS61165 boost runs the 6-LED backlight (19.2 V, 20 mA), brightness by PWM from the RP2350 (GP15) | Panel numbers from the panel drawing. Pinout from the drawing and the Adafruit schematic. The display and its 8-bit parallel firmware ran on the breadboard |
| Easily changeable two AA batteries | A rear door the size of the battery hump. Slide the door, drop two AA cells into an open two-cell holder (MPD BC2AAPC, 58.0 x 30.5 x 15.0 mm, spring contacts built into the holder). No tools, no cover to slide off inside the case | Holder dimensions and footprint from the manufacturer drawing. The shell and door clash-test as contact-only (section 4) |
| Production-quality buttons | Eight SMD tact switches (XKB TS-1187A-B-A-B: 5.1 x 5.1, 1.5 high, 0.25 mm travel, 160 gf, 100k cycles) placed by the board factory, under printed caps that use the button stack you proved on 8 Dec (same principle, re-derived for this switch) | Switch drawing read. The stack has to be re-proved on the first boards (risk 6) |
| Complete cartridge system | A slide-in cartridge: a 1.0 mm PCB with nine gold pads and a W25Q16JV flash (2 MB) in a printed shell. The console reads it in place (QMI chip select 1) and the same chip holds the game's save. **You write a cartridge with a UF2 drag-and-drop, no programmer** (section 6). Nine spring pins (pogo) on the main board contact the pads | Cartridge board routed and DRC-clean. Firmware written and compiles against the real Pico SDK, **never run on a board** |
| 3D printer, screw things into the board, minimal soldering | Everything is placed and soldered by the factory except **four joints you make once: two battery pins and two speaker wires**. The shell is printed in parts and the board screws onto printed posts with M2.5 screws (pilot holes with the lead-in you already proved) | JLC assembly is a decision for the order page: see "Before you order" |
| Compact, big beautiful screen, a design that shows off the care | 150 x 76 mm body, 17.6 mm thick, a 26.6 mm battery hump on the back. Glass sits 1.6 mm behind the front plate (a shallow bezel). Symmetric thumb layout. Front is one plate with the caps flush, with an engraved wordmark and legends on the front and a large engraved wordmark on the rear | Dimensions from the stack-up in section 4, checked with intersection tests. How it looks is judged on the render, then on the print |

## 2. Architecture

```
2 AA cells -> slide switch (SW11) -> P-FET ideal diode (gate on VBUS) -> VSYS ---> TPS63001 buck-boost -> 3.3 V rail
USB-C VBUS ------------------------> Schottky ----------------------------^            |
                                                                                        +-> RP2350A, boot flash (16 MB), cartridge pad
                                                                                        +-> display logic (IOVCC and VCI)
                                                                                        +-> PAM8302A audio amp (shutdown = GP24)
VSYS -> TPS61165 boost (CTRL = GP15 PWM) -> 19.2 V -> backlight LEDA ... LEDK sink
RP2350A: 12 MHz crystal, QSPI flash, 8 buttons, 8-bit parallel display (PIO), PWM audio, USB, cartridge on QSPI CS1
```

The 3.3 V rail comes from a buck-boost chip, so the batteries can sag to 1.8 V (the chip's minimum input) and a USB cable can supply
5 V. With the cells in and USB plugged in, the P-FET switches the cells off (its gate sits on VBUS) and the Schottky feeds the board.
Reverse-polarity protection comes free: with the cells backwards the P-FET's body diode blocks.

## 3. Pin map (RP2350A, 30 GPIO) and what the firmware calls it

`rp2040/config.h` (`VLY_BOARD_FINAL`) is the source of truth; the table is the same.

| GPIO | Signal | Notes |
|---|---|---|
| 0 | CART_CS1 | QMI chip select 1, to the cartridge through a 33 ohm resistor. Pulled up in the chip |
| 1 | spare | test pad |
| 2-9 | LCD DB7 ... DB0 | 8-bit bus on PIO. The bus is wired **reversed** (GP2 = DB7) because that is what routes cleanly; the firmware fixes it with a 256-entry lookup (`bus_tab`) |
| 10 | LCD WR | |
| 11 | LCD RS (C/D) | |
| 12 | LCD CS | |
| 13 | LCD RESET | |
| 14 | LCD TE | tearing-effect output (optional; the firmware may ignore it) |
| 15 | BL_PWM | to the TPS61165's CTRL pin |
| 16-19 | UP, DOWN, LEFT, RIGHT | switch to ground, chip pull-ups |
| 20 | SELECT | |
| 21 | A | |
| 22 | B | |
| 23 | START | |
| 24 | AMP_SD | PAM8302A shutdown (high = on) |
| 25 | spare | test pad |
| 26 | AUDIO | PWM to the amp |
| 27 | BATT_SENSE | 1 M / 1 M divider from the battery (high values: it draws almost nothing), 100 nF filter |
| 28 | VBUS_SENSE | 100 k / 100 k divider from VBUS |
| 29 | spare | test pad |
| QSPI | SCLK, SD0..SD3, SS | boot flash. SCLK and SD0..SD3 also go to the cartridge through 33 ohm resistors |
| USB | D+, D- | USB-C, 27 ohm series resistors, ESD part |

The display's RD pin is tied to the 3.3 V rail (the firmware never reads the panel). IM0 and IM1 are tied high and IM2 low (8-bit mode,
datasheet table). The panel's touch and RGB-interface pins are left open, as Adafruit does.

## 4. Mechanics

Front view, origin at the body centre, x to the right, y up (the same frame as the other shells). z is the depth from the front face
inward. All numbers in mm.

### Plan

| Item | Position |
|---|---|
| Body | 150 x 76, corner radius 8. Board 144 x 70, corner radius 6 |
| Active area | centred at (0, +2) |
| Glass | 84.07 x 54.34, centre at (-2.35, +2): the active area sits 2.35 mm toward the end away from the flat cable. **The flat cable leaves the left end** |
| D-pad | centre (-59.5, +2), four switches 8.0 from the centre: UP (-59.5, 10), DOWN (-59.5, -6), LEFT (-67.5, 2), RIGHT (-51.5, 2) |
| B, A | (+55.5, -2.0) and (+65.5, +8.0), 14.1 apart |
| SELECT, START | (-50.5, -28) and (+50.5, -28): one under each thumb, symmetric |
| Battery hump | the holder sits on the rear, centred at (0, +4), long side along x (58.0 x 30.5) |
| Speaker | 40 mm round, rear-firing, centre (+52, +2) |
| Power slide switch | PCM12 SMD on the rear, actuator out of the top edge at (22, 28.5) |
| Cartridge slot | in the top edge at the left rear, centre line x = -55.5: the cartridge slides in toward -y; its pads face the board. Contact row at y = +1.5 |
| USB-C | bottom edge, centre x = 0 |
| Mounting | six M2.5 posts at (67, 30), (67, -30), (-67, -30), (-34, 31.5), (-24, -31), (24, -31) |

### Depth (z from the front face)

| Layer | z |
|---|---|
| Front plate (the bezel and button wall) | 0 to 1.6 |
| Glass, 3.3 thick | 1.6 to 4.9 |
| Flat cable connector top (2.0 above the board) | 5.5 |
| **Board front face** | **7.5** |
| Tact switch actuator tip (1.5 above the board) | 6.0 |
| Button nub tip at rest | 5.95 (0.05 short of the actuator: the same 0.05 relation as the proven stack) |
| Board, 1.6 thick | 7.5 to 9.1 |
| Pogo contact plane (cartridge pad face), pogo compressed 0.7 | 11.4 |
| Cartridge: PCB 29.6 x 32 x 1.0 in a shell 31.6 wide, z | 10.8 to 15.8 |
| Rear wall | 16.1 to 17.6 |
| Battery holder (15.0 tall, on the board's rear) | 9.1 to 24.1; door to 26.1; hump top 26.6 |

The front plate is only 1.6 thick, so the flat cable connector fits between the glass and the board. **The board's front face at
z = 7.5 is the number that decides whether the buttons feel right**: it is a named parameter, `bz`, in the shell file, and the printed
post top is that plane. **Print the front shell face-down**, so text on the front is engraved (not raised) and any bridge over an
engraving is one or two layers deep.

Shell parts (`make -C hardware/enclosure final`): `front`, `rear`, `door`, `cap` (round, flush), `pill` (START/SELECT), `dpad`, `slider`
(the power switch actuator), `cart` (cartridge shell) and `plug` (a blank for the empty slot). The clash tests (intersection STLs)
show contact-only between the board model, the cartridge, the slider and the shells; previews are `enclosure/preview-final-*.png`.

## 5. Parts (LCSC numbers)

Generated from `pcb/main/make_main.py`: 118 parts, 79 nets. `id` = the title of the LCSC datasheet page matches the part (checked
8 Dec). Stock and "basic or extended" class are shown only in the factory's own BOM tool, so they are **not verified**.

| Ref | Part | LCSC | Notes |
|---|---|---|---|
| U1 | RP2350A QFN-60 | C42411118 | id |
| U2 | W25Q128JVSIQ boot flash, 16 MB | C97521 | id |
| Y1 | ABM8-272-T3 12 MHz, 10 pF (the crystal Raspberry Pi requires) | C20625731 | from search, datasheet not opened |
| L1 | 3.3 uH 2016, AOTA-B201610S3R3-101-T (the reference inductor) | C42411119 | id |
| U3 | TPS63001DRCR buck-boost 3.3 V | C28060 | id |
| L2 | 2.2 uH FNR4020 | C167825 | from search |
| U4 | TPS61165DBVR backlight boost | C58756 | id |
| L3 | 22 uH FNR3015 | C167761 | from search |
| D1-D3 | B5819W SL Schottky (backlight rectifier, VBUS diode) | C8598 | id |
| Q1 | AO3401A P-FET, ideal diode | C15127 | id |
| U5 | PAM8302AASCR audio amp, MSOP-8 | C113367 | id |
| U6, U7 | USBLC6-4SC6 ESD on the cartridge lines | C111212 | from search |
| U8 | USBLC6-2SC6 ESD on USB | C7519 | id |
| J1 | 50-pin 0.5 mm flat cable connector, flip lock, bottom contact | C7527553 | id. **Contact side to be confirmed on your panel (risk 1)** |
| J2 | USB-C 16-pin TYPE-C-31-M-12 | C165948 | id |
| J3-J11 | nine spring pins YTC1P-2010-01 (3.0 tall, 2.3 working), SMD | C5221287 | id |
| SW1-SW8 | TS-1187A-B-A-B tact switch | C318884 | id |
| SW9, SW10 | TS-1088 (BOOT, RESET) | C720477 | |
| SW11 | PCM12SMTR slide switch, SMD, side actuator | C221841 | id |
| BT1 | MPD BC2AAPC two-AA holder | C5595509 | id. **You solder 2 pins** |
| LS1 | Adafruit 1891 speaker (40 mm) | yours | **You solder 2 wires** |
| C, R | 0402 and 0603 capacitors and resistors from LCSC basic parts; 0805 for the 10 uF / 25 V and 1 uF / 50 V | see BOM | id (resistors, 100 nF, 15 pF) |
| H1-H6, TP_*, J12 | mounting holes, test points, an unpopulated SWD pad row | | not assembled |

Cartridge board (`pcb/cartridge/`): W25Q16JVSNIQ (C2456211) and one 100 nF (C1525). Nothing else.

## 6. Cartridge system

**Electrical.** The RP2350's QSPI port has a second chip select (QMI CS1, on GPIO0). The cartridge's flash shares SCLK and SD0..SD3
with the boot flash and is selected by CS1, so the cartridge appears at `0x11000000` in the address map. Nine contacts at 3.2 mm pitch,
seen from the pad face, left to right: **GND, SCLK, SD0, SD1, 3V3, SD2, SD3, CS1, GND**. There is **no detect pad**: the firmware
probes the chip's JEDEC ID, and no answer means no cartridge. Each signal has a 33 ohm series resistor on the main board and an ESD
array near the contacts. The stub from the RP2350 to the cartridge is about 60 mm.

**Rules.** Cartridges are swapped with the console **off**. The game is read from the cartridge window at start-up (and while it
runs), so pulling a cartridge out of a running console freezes or garbles it. Power reaches the cartridge only through the 3V3 pad.

**Cartridge flash layout** (`rp2040/cart_flash.h`):

| Offset | Content |
|---|---|
| 0x000000 | header sector (4 KB): `VLYC`, u16 version 1, u16 flags 0, u32 rom_len, u32 rom_crc32, char title[32], zeros |
| 0x001000 | the game image (a `.vlc`, starts with "VC"), at most 1 MB |
| top 4 KB | the save sector: `VLYS` + 1,024 bytes (same format as the boot flash save) |

**Writing a cartridge, no programmer.** `node hardware/tools/vlyflash.mjs game.vlc` makes `game.uf2`: a UF2 that holds only a small
payload (`VLYP`, length, CRC, then the cartridge image above) at `0x10200000` in the console's own flash, past the firmware. With the
console off and an empty cartridge in, hold BOOT while plugging in USB, and drag the file onto the RP2350 drive. On the restart the
firmware (`payload_run` in `main.c`) finds the payload, programs and verifies the cartridge in QMI direct mode with the code in RAM,
shows **amber** while it works, **green** when it is done and **red** if anything failed, and erases the payload after a good write so
the next start is a normal one. START held at power-on skips the writer. The tool checks its own UF2 before it hands it over, and
`test/vlyflash.test.js` covers the format. The firmware must stay under 2 MB for this layout.

**Saves** go to the top sector of the cartridge (so a game keeps its progress when you move the cartridge to another console).
Erasing the sector takes up to a few hundred ms, once per save: the screen and sound pause that long.

**Mechanical.** The cartridge is a 29.6 x 32 x 1.0 mm board in a printed shell 31.6 wide and 5.0 thick, flush with the top edge, and
slides into a rear channel. A ramp on the nose lets it ride over the nine pogos (0.7 mm stroke) and wipe the pads; a chamfered key
edge and a key rib in the channel stop it going in upside down; two bumps in the channel click into dimples in the cartridge shell
for the detent. Pads are ENIG; hard gold would be better for many insertions.

## 7. Main board: routing and checks

The main board is generated, routed and exported by `pcb/main/build.py` (about 10 minutes: the generator places 100 parts and 18 holes and marks,
Freerouting routes the signals, KiCad fills the planes and writes the reports). Last full build, in `pcb/main/out/`:

| Check | Result |
|---|---|
| Board | 144 x 70 mm, 4 layers (F.Cu, GND plane, 3.3 V plane, B.Cu), 1.6 mm, rounded corners |
| Unconnected pads (KiCad DRC) | **0** |
| Design-rule errors | **0** real ones. The report lists 118 `lib_footprint_issues` (the footprints are generated, not in a library) and 35 `silk_over_copper` (silk clipped at pads): both are cosmetic |
| Planes | GND and 3.3 V are each one solid piece (1 outline, 0 islands), tied in by 94 vias (GND) and 44 vias (3.3 V); 180 vias in all, all 0.5 / 0.25 mm. 126 of them are the fan-out vias described below |
| Rules used | signal tracks 0.127 mm, 0.2 mm for the 1.1 V core and its inductor node, 0.3 mm for power (battery, VSYS, VBUS, backlight, speaker), clearance 0.1 mm, vias 0.5 / 0.25 mm. The factory's 4-layer minimum is 0.09 / 0.09, so there is a margin on every number |
| Factory files | `vly1-main-gerbers.zip` (+ unzipped `gerbers/`), `vly1-main-bom.csv` (36 lines), `vly1-main-cpl.csv`, netlist, front and rear previews |

Two things made the difference between "nearly routed" and "routed", and both are kept in the scripts so a change stays routable:

1. **Plane fan-out is escape-aware.** Every ground and 3.3 V pad gets a short stub and a via to its plane, so the router only has to
   route signals. The first version dropped those vias wherever they fitted and walled in 14 signal pins of the RP2350. Now each
   fine-pitch signal pad keeps a straight 1.2 mm lane free in front of it, the ground vias of a QFN go in the ring between the pads and
   the exposed pad, and a pin next to an already-grounded pad is bridged instead of getting its own via.
2. **`reach.py` is the gate for placement changes.** Run on the *unrouted* board it flood-fills the free copper around every signal
   pad and flags any that has less than 12 mm2 to escape into. After any move of a part, run it before spending ten minutes on a
   route. (On a routed board it reports pads "walled in" because routed tracks block the fill: that is expected, not a defect.)

The routed board was looked at in the front and rear previews (`pcb/main/out/layout-front.png`, `layout-rear.png`): the display bus
runs from the RP2350 straight up to the flat-cable connector, the eight button lines run out to the switches, and the test pads
(GP1, GP25, GP29, LED+, BAT, VBUS, VSYS, GND, V33) are on the rear with labels. What the software cannot check is the factory's own
DFM review, which the order page runs when you upload the files, and electrical behaviour: nothing on this board has been powered.
Rebuild after any change with `cd pcb/main && python3 build.py out` (`pcb/main/DESIGN.md` has the knobs and the fallback routers).

## 8. Risks, in order of how much they could hurt

1. **The flat cable's contact side.** The connector is bottom contact: the gold fingers on the panel's tail must face the board once the
   tail is folded behind the glass. Your Adafruit board shows this: lift the connector latch, look at which side of the tail has the
   gold. If the fingers face away from the board, tell me and I switch to the top-contact variant (a footprint swap and a re-route).
2. **Cartridge firmware has never run.** The JEDEC probe, the window read, the writer and the save are written against the datasheet
   and compile with the real SDK. The bring-up step 7 proves them one at a time. The UF2 family ID (`arm-s`, 0xE48BFF59) is what the
   RP2350's boot ROM documents for flash images; `--family absolute` and `--family data` are there if the drive refuses it.
3. **QSPI sharing and the 60 mm stub.** The cartridge hangs off the boot flash's clock and data lines. The 33 ohm series resistors
   are meant to isolate the stub, but they sit where the layout put them: if the boot flash is flaky with no cartridge in, that is
   the first suspect. Reads from the cartridge run serial at clk_sys / 6 (about 40 MHz), so a game is read slower than from the boot
   flash; quad reads are a later optimisation that needs a working board first.
4. **Pogo reliability.** Nine 30 gf springs press the cartridge 0.7 mm; wipe and force are specified but untested in this geometry.
   The channel's rail supports the cartridge so the springs do not bend it.
5. **Parts availability** at the factory (the stock listing changes every week).
6. **Button feel** with the new switch. The nub/deck relation is the proven one; the first boards tell.
7. **Thickness.** 17.6 mm flat and 26.6 mm at the hump is compact, not pocket. The AA cells set the hump.
8. **Pick-and-place rotations.** The CPL files use KiCad's own rotation for every part: no per-package correction has been
   applied, because the factory's convention differs by package and I cannot see its library from here. A part that comes out turned
   by 90 or 180 degrees is the usual first-order surprise. The factory's order tool draws every placed part over the board before you
   pay: check pin 1 of each IC (U1, U2, U3, U4, U5, the cartridge's flash) and the polarised parts (diodes, the P-FET, the speaker amp)
   there, and if one is turned, add its footprint name and the correction in degrees to `jlc_rotations.json` next to `build.py`
   (both build scripts read it) and re-run.

## 9. Before you order

1. Check the flat cable's contact side (risk 1). That is a 30-second look at the Adafruit board you have.
2. Main board: 4 layers, 1.6 mm, ENIG (the 0.4 mm QFN and the gold look want it), assembly on both sides. Upload the gerbers, BOM and
   CPL from `pcb/main/out/`; the factory tool shows stock and price per part and offers a substitute for anything missing, and draws every
   part on the board: check the pin 1 of each IC there (risk 8).
3. Cartridge board: 2 layers, **1.0 mm** (not 1.6), ENIG, assembly on one side. Order a handful: they are the consumable.
4. The battery holder and the speaker are not on the factory BOM (you place them): that is the four joints.
5. The carrier boards you already ordered are the stage 1B route and carry on independently.

## 10. What is in the repository

| File | What |
|---|---|
| `FINAL-DESIGN.md` | this record |
| `pcb/main/` | the main board: `make_main.py` (generator) and `build.py` (routing and export), `reach.py` (escape check for placement changes), `ripup.py` / `preroute.py` (fallback routers, not used by the build), `DESIGN.md` (how routing is set up), `BRINGUP.md`, and `out/` (routed board, gerbers, BOM, CPL, previews, design rule report) |
| `pcb/cartridge/` | the cartridge board: generator, build script and `out/` |
| `enclosure/vly1-final.scad` | the final shell: front, rear, door, caps, slider, cartridge shell. `make -C hardware/enclosure final final-previews` builds the STLs and previews |
| `rp2040/` | firmware: `main.c`, `config.h` (`VLY_BOARD_FINAL`), `cart_flash.h` (the cartridge driver) |
| `tools/vlyflash.mjs` | writes a game to a cartridge: makes the UF2 you drag onto the console |
| `pcb/main/BRINGUP.md` | what to do with the first board, step by step |
| `enclosure/BUTTON-STACK-GUIDE.md` | the button stack that you proved, as a design guide |
