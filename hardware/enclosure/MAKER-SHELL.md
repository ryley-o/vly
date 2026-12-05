# VLY-1 stage 1 maker shell (draft, not yet printed)

A big, roomy 3D-printed box that holds the whole stage 1 breadboard build, so that wiring stays easy. File: `vly1-maker-shell.scad`. Build with `make maker` (needs OpenSCAD 2021.01+), pictures with `make maker-previews`.

Size: 176 x 128 x 54 mm. The biggest part (front, 176 x 128) fits the A1 mini's 180 x 180 bed. Nothing needs supports.

## What goes where

- **Front half** (22 mm deep, prints front face down): the display window, eight button holes, four posts for the display's corner screws, four long posts for the join screws, six short posts for the button decks.
- **Back half** (32 mm deep, prints rear face down): the full-size breadboard lies on the floor in the lower part (Pico, amplifier, boost converter and the audio filter stay on it exactly as in the build guide, phase 2); battery holder in a cradle with a door in the rear; speaker in a ring with grille slots; the slide switch in the top edge with a printed thumb slider; a hole in the left end for the Pico's micro-USB plug (flashing).
- **Buttons**: eight round caps go in from the rear through the wall; three small "decks" screw on behind them and hold the tact switches. You solder one wire to each switch (plus a shared ground) and plug the other ends into the breadboard. The d-pad is one plus-shaped rocker (`maker-dpad.stl`) that presses the tact under whichever arm you push; A, B, START and SELECT are the round caps (`maker-cap.stl`, print 4).
- **Display**: the board screws onto four posts behind the window; its 8-bit pin row is on the left end of the console, so the female jumper wires drop straight down to the breadboard. No parts are glued.

## Button stack (revised after the first print)

First print: caps stuck out only 0.8 mm, and the flange sat 0.2 mm from the deck and 0.1 mm from the tact pad, so there was no travel and no click. Now (z from the front face): wall 0 to 3, flange 3 to 4.6, a 0.8 mm nub on the back of each cap that rests on the tact pad (z 5.4), deck front face at z 5.7. The tact spring pushes the cap forward against the wall, so it rests 2.0 mm proud; pressing it moves it back until the tact bottoms out, and the flange never touches the deck (about 1.1 mm of room for a 0.25 mm stroke). Holes are 11.0 mm for 10.0 mm caps (0.5 mm per side, with a chamfer on the hole and on the cap's top edge, because printing squashes the first layer inward). The d-pad rocker has one nub over each tact, resting 0.1 mm short of the pad so rocking one arm does not click its neighbours. A dab of glue on each tact body keeps it in its pocket (the press pushes it toward the rear).

## Shopping and screws

- M2.5 screws: about 14 x 8 mm (display 4, button decks 6, battery door 2, plus spares) and 4 x 16 mm (join). They cut their own thread in the printed posts.
- Female-to-male jumper wires, about 20 cm (display strip). You said you have female jumpers: you will also want some male ends to solder to the tact switches (cut jumpers in half).
- Double-sided tape or a few drops of glue for the breadboard (its backing is sticky).

## Checks done in the model

All of these overlap tests pass (OpenSCAD intersections): decks vs display, decks vs front shell, decks vs caps, display vs front, battery vs breadboard, battery vs speaker, breadboard / battery / speaker / display vs back shell, front vs back shell.

## Measured by the owner

- Breadboard length 165 mm (fits; the 177.8 mm Adafruit 239 would not).
- Display corner holes: M2.5, 91.5 x 61 mm apart on centre.

## Still assumed (change the number at the top of the file)

- Breadboard width and thickness (55.9 x 8.5 mm, typical for a 165 mm board) and where the Pico sits on it.
- The glass offset on the board (assumed 1 mm toward the SPI end).

Print the front half and buttons first as a fit check. The back half needs the breadboard width and thickness confirmed.
