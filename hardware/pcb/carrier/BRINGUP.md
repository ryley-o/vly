# Carrier board bring-up (what to do when the board arrives)

Goal: a console that plays from cells with eight working buttons and sound, with no breadboard. Work in this order and stop at the first step that fails:
every step has a "good" result you can check with a multimeter or your eyes. Send me the step number and what you saw.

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
