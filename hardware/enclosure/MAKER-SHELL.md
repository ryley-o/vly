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

## Shell v2: what the carrier board needs (not drawn yet)

The carrier board (`../pcb/carrier/`) replaces the breadboard. The shell changes to match, after the board is approved:

- **Board**: 96.6 x 100 mm, x -48.3 to 48.3 and y -45 to 55 in the shell's front-view frame (display centre at y 22). Its rear face
  is the split plane: wall 3 + glass-to-PCB-back 6.4 + 11 mm standoffs + 1.6 board = 22.0 = the front half's depth.
- **Posts**: the four display posts stay (91.44 x 60.96 mm, M2.5); add two more M2.5 holes at (+-44.5, -41) for the
  lower corners, to hold the board against USB-plug force.
- **USB**: the Pico's connector faces the bottom wall at x 0, 0.2 mm inside the board edge. The bottom wall's inner face must come to
  about y -46.5 and carry a slot about 9 wide x 4 tall for the micro-USB, centre about 12.3 mm behind the board's rear face
  (sockets 8.5 + Pico 1.0 + half the connector 1.4... check against the real cable plug, which is bigger than the socket).
  So the shell loses about 14.5 mm of height (128 -> about 113), and START / SELECT (y -38) move up about 2 mm.
- **Battery holder**: rides above the Pico, in the box x -34 to 34, y 11.5 to 46 behind the display; it is 18.8 thick plus the
  rear wall, which fits the 29 mm of rear cavity. Its lead comes out of the end, so the cradle needs the real wire position (to be measured).
- **Height budget on the rear**: Pico on sockets 12.3, amplifier on its socket about 19.5 with the terminal block up, screw terminals about 10, battery holder 18.8.
- The breadboard pocket goes away. Button wires reach the pads on the carrier's left edge; the A/B pair on the right side runs over the top.

## Button fix, 6 Dec 2026 (decks and caps only; the front shell is unchanged)

The first decks left the tact knob flush with, or below, the deck face, so the cap nubs never touched it. Cause: the model used 0.7 mm for how far the knob stands out of
the body, but the datasheet (KD TC-0120, the Adafruit 1489 switch) shows the knob at most 0.5 mm above a metal cover that is itself 0.2 mm above the plastic body.
With a 0.4 mm lip over the cover, the knob was left 0 to 0.1 mm proud of the lip at best. Now: lip 0.2 mm (one layer), cover and knob in the model, nubs 0.9 mm long
(was 0.8). The deck face stays at z 5.7, so the printed front shell and its posts still fit. Reprint: deck_dpad, deck_ab, deck_ss, cap (x4) and dpad.
Press each tact in from the rear until its metal top touches the lip before gluing. Assumed knob height 0.4 mm (datasheet: 0.5 max): if a button has a gap at rest,
put a layer or two of tape on the nub tip; if it clicks without being pressed, trim the nub.

Second finding the same day: the tact legs run down the outside of the body's short ends (6.8 +-0.5 apart; the body is 6.0) and flare to 8.0 at the tips, so
a 6.2 mm pocket stopped the body before it was seated. The decks now have a 9.6 x 3.8 x 1.6 mm relief at the rear for the legs, and the pocket is 6.3 x 3.8 mm.
