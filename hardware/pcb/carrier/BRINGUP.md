# Carrier board bring-up (what to do when the board arrives)

Goal: a console that plays from cells with eight working buttons and sound, with no breadboard. Work in this order and stop at the first step that fails:
every step has a "good" result you can check with a multimeter or your eyes. Send me the step number and what you saw.

## Shopping list (buy before the board arrives; you already own the Pico 2, display, boost, amplifier, switches, holder, speaker)
Must buy:
- 1 x 40 female header strips, 2.54 mm, **5 of them** (or 6 pre-cut 1 x 20): the board needs three 20-pin sockets, a 3-pin and a 5-pin; cutting a strip costs the hole you cut through, so a strip gives one clean 20.
- 2-position screw terminal blocks, 5.08 mm pitch, **4** (2 used, 2 spare).
- M2.5 female-female standoffs, **11 mm: 6**, and **12 mm: 4** as a backup if the stack comes out short.
- M2.5 screws: **5 mm x 12**, **8 mm x 6**; M2.5 flat washers **20** (the shim stack); M2.5 x 16 and the door screws you already have. An M2.5 assortment box covers all of this if it includes 11 and 12 mm standoffs.
- 1 k resistor **x5**, 0.1 uF ceramic disc capacitor, 5 mm pitch **x5** (the breadboard keeps its own).
- 100 uF electrolytic, 10 V rating, 6.3 mm diameter or smaller, 2.5 mm pitch, **x4** (two used).
- Hookup wire, 26-28 AWG stranded, three colours (red, black, one more), a couple of metres each.
- Flux (pen or paste), solder wick, and isopropyl alcohol with an old toothbrush for cleaning.
Strongly recommended insurance (so a mistake does not stop you for a week):
- A second **Pico 2 with pins**, a second **Pololu U1V10F3 boost** with its 3-pin header, a second **PAM8302** with its header. Then the breadboard stays alive as a reference while the carrier is tested.
- 10 spare tact switches (Adafruit 1489), a few spare 1 x 5 and 1 x 3 male headers.
Optional: 2-pin JST-PH pigtails (so the battery holder unplugs), foam tape for the battery door, M2.5 brass heat-set inserts if you want the shell screws to survive many openings.
Not needed: another display, more cells, more boards.

## 0. Have on the bench before opening the box
Everything in `bom.csv`, plus: soldering iron and solder, a multimeter (continuity and DC volts), 2 fresh AA cells in the holder, the display, the Pico 2 with pins soldered on, the boost
module and amplifier you already own, the eight tact switches, flux if you have it. Both Pico sockets and the display socket are 20-pin female headers: **buy a spare of each** (about $1).
Do not flash anything new: `vly1-stage1-hx8357d.uf2` is the proven firmware.

## 1. Look
Compare the board against `out/layout-front.png` and `out/layout-rear.png`. No scratches across tracks, holes where the pictures show them, silkscreen labels the right way up.

## 2. Solder the rear parts, lowest first
Rear = the side with the Pico silkscreen. Order: 1 k and 0.1 uF, the two terminal blocks (wire openings toward the bottom edge), the optional 100 uF caps (+ on the square pad), the 3-pin and 5-pin sockets,
the two 20-pin Pico sockets (plug the Pico in while soldering so the rows stay parallel). Then, from the front, the display socket last.
Good: all joints shiny and cone-shaped, no bridges between neighbouring pins.

## 3. Meter tests with NOTHING plugged in (no Pico, boost, amp, display, cells)
- Between GND (TEST header pad "GND", or the board's ground pour) and each of: the 3.3 V pad, the CELLS pad. **Must NOT beep.** If any beeps, stop: that is a short.
- Between the 3.3 V pad and the CELLS pad: no beep.
- Slide-switch pads: no beep to ground.
- Each display-socket pin to the matching Pico pin: beeps (D0 to GP10 and so on, see `out/vly1-carrier-1b-netlist.txt`). Spot-check three.

## 4. First power: USB only, no cells
Plug in the boost module and the Pico (amplifier and display still out). Bridge the SLIDE SWITCH pads with a wire. USB cable in.
Good: the Pico's LED responds, the TEST "CELLS" pad reads about 4.5-5 V (the USB rail), 3.3 V pad reads 3.3 V.

## 5. Display
USB out. Plug the display on its four standoffs and into the socket. USB in with the proven firmware.
Good: the picture, same as on the breadboard. If the screen is white or dark, check backlight (Lite) first, then the socket seating. If the picture is wrong or garbled, tell me which (that is a wiring or order problem I can read from the board).

## 6. Buttons
Solder a short wire from each tact switch to its pad (GND chained, signal wires to UP DOWN LEFT RIGHT A B START SELECT). Test each on screen. Use the display test, not a guess.

## 7. Sound
Plug in the amplifier (match the In+/In-/SD/VIN/GND labels), speaker on its terminal. Good: the echo/beep sound at normal level, no hum at idle. Hum = tell me the amplifier's direction.

## 8. Cells
USB out, remove the slide-switch bridge, wire the slide switch, cells connected. Good: it boots from the cells; leave it running with a game and note the time until it dies (a first battery-life number).

## Known soft spots (things I could not verify without the board)
- The amplifier may need to lie the other way round; there is room either way.
- Terminal blocks' wire openings: you may find they face the wrong way for your wire; flip the block or use the second wire route.
- Six ground-pour pads have one thermal spoke only: electrically fine; if a solder joint to them is hard to heat, preheat longer.
- Shell v2 numbers (`enclosure/MAKER-SHELL.md`) come from the drawing. Fit-check the printed front half against the board before printing the rest.
