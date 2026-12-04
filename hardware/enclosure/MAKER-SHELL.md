# VLY-1 stage 1 maker shell (draft, not yet printed)

A big, roomy 3D-printed box that holds the whole stage 1 breadboard build, so that wiring stays easy. File: `vly1-maker-shell.scad`. Build with `make maker` (needs OpenSCAD 2021.01+), pictures with `make maker-previews`.

Size: 176 x 128 x 54 mm. The biggest part (front, 176 x 128) fits the A1 mini's 180 x 180 bed. Nothing needs supports.

## What goes where

- **Front half** (22 mm deep, prints front face down): the display window, eight button holes, four posts for the display's corner screws, four long posts for the join screws, six short posts for the button decks.
- **Back half** (32 mm deep, prints rear face down): the full-size breadboard lies on the floor in the lower part (Pico, amplifier, boost converter and the audio filter stay on it exactly as in the build guide, phase 2); battery holder in a cradle with a door in the rear; speaker in a ring with grille slots; the slide switch in the top edge with a printed thumb slider; a hole in the left end for the Pico's micro-USB plug (flashing).
- **Buttons**: eight round caps go in from the rear through the wall; three small "decks" screw on behind them and hold the tact switches. You solder one wire to each switch (plus a shared ground) and plug the other ends into the breadboard. The d-pad is four separate caps.
- **Display**: the board screws onto four posts behind the window; its 8-bit pin row is on the left end of the console, so the female jumper wires drop straight down to the breadboard. No parts are glued.

## Shopping and screws

- M2.5 screws: about 14 x 8 mm (display 4, button decks 6, battery door 2, plus spares) and 4 x 16 mm (join). They cut their own thread in the printed posts.
- Female-to-male jumper wires, about 20 cm (display strip). You said you have female jumpers: you will also want some male ends to solder to the tact switches (cut jumpers in half).
- Double-sided tape or a few drops of glue for the breadboard (its backing is sticky).

## Checks done in the model

All of these overlap tests pass (OpenSCAD intersections): decks vs display, decks vs front shell, decks vs caps, display vs front, battery vs breadboard, battery vs speaker, breadboard / battery / speaker / display vs back shell, front vs back shell.

## Unverified numbers (please measure, then change the number at the top of the file)

- Breadboard length, width and thickness. Looked up: full-size 830-point boards come in two sizes. Generic and SparkFun boards are about 165.1 x 53.3-55.9 x 8.5 mm (what the model assumes). Adafruit 239 is 7 x 2.2 in = 177.8 x 55.9 mm per DigiKey (Adafruit's own page lists it inconsistently). The 177.8 mm one will NOT fit this body (inside width is 170 mm), so measure yours before printing the back half.
- The display's four corner holes: spacing (read from your photo: 91.4 x 61) and diameter (needs to be 2.6 mm or more for M2.5). Adafruit's pages give only the PCB (56 x 97 x 2 mm) and glass (56 x 85 x 4 mm), not the holes. The front half is the fit check for this: lay the display board on the four posts.
- The glass offset on the board (assumed 1 mm toward the SPI end).

Print nothing until the breadboard build works.
