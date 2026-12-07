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
- The glass offset on the board (1.2 mm toward the header end: half the drawing's 2.4 mm; flipped on 6 Dec after the first print showed the other way was wrong).

Print the front half and buttons first as a fit check. The back half needs the breadboard width and thickness confirmed.

## Shell v2 for the carrier board: drawn 6 Dec 2026 (not printed yet)

`vly1-carrier-shell.scad` (parts `front`, `back`, `door`; STLs `build/carrier-front.stl`, `carrier-back.stl`, `carrier-door.stl`). The caps, d-pad rocker, decks and
power slider are unchanged: keep the prints you have. The carrier board has not arrived, so every number below that comes from the board is a drawing value. Print it only after the board is here
and you have held the board against the printed front half.

| | v1 (breadboard) | v2 (carrier) |
|---|---|---|
| Body | 176 x 128 x 54 | **176 x 113.5 x 50** (front 22, back 28); centre moved to y 7.25 so the buttons keep their places |
| Display | four posts, screws from the back | four posts with a **counterbore** for the screw heads; the screws now come in from the front through the display into the 11 mm standoffs |
| Board | breadboard on the floor | the carrier hangs from the display's four standoffs; **two more posts at (+-44.5, -41)** take M2.5 screws from the rear, with washers as shims |
| USB | hole in the left end | **slot in the bottom edge at x 0** (14 x 11, centre 12.3 mm behind the board's rear face) |
| Battery | cradle drops in from the front side | **pull-out cassette** (below) |

**Battery: take it out through the rear.** The holder is 68.2 x 34.4 x 19.05 (your 3/4 in). It lives in a cradle behind the opening in the rear wall (the opening is the holder's own size). Four small
lips at the front hold it in; the door (two screws, above and below the holder) closes the opening. To change the cells: take the door off, pinch the holder by its long edges at the finger notches, lift it out
on its leads, slide its own cover off (about 1 cm, then lift), change the cells, close it, push it back in, refit the door. The leads need about 12 cm of slack inside; the cradle's wire end (left) has a wide notch so the
leads leave wherever the hole is. The holder's own switch stays ON; the console's slide switch (top edge) is the power switch. Foam tape on the door's inner face takes up the 0.4 mm of play.
If the holder's lead still has its JST-PH plug, a JST-PH pigtail between it and the carrier's CELLS terminal makes the swap tool-free.

**Open numbers (all checked by the collision script, none by a real board):**
- Carrier rear face at z 22.0 assumes the display board's back is 9.4 from the wall (glass-to-back 6.4 measured). If the corners sit 1 mm lower the carrier is at 21.0 and the Pico's USB centre moves 1 mm: the slot is tall enough for either.
- The lower posts stop 2 mm short of the board's front face; stack washers (M2.5, 0.5 mm) to fill the gap. Do not pull the board down with the screws.
- Amplifier 19.5 high with the terminal block up, boost 14, screw terminals 10: all fit under the 25 mm cavity with the battery at 19.05.
- The A/B buttons are on the right and the carrier's pads are on the left: their two wires run over the top of the board (about 15 cm). Power-switch wires run from the top edge to the bottom-left terminal (about 15 cm).
- The Pico, amplifier and terminal blocks are boxes in the drawing; look at the real parts when the board is built.

## Button fix, 6 Dec 2026 (decks and caps only; the front shell is unchanged)

The first decks left the tact knob flush with, or below, the deck face, so the cap nubs never touched it. Cause: the model used 0.7 mm for how far the knob stands out of
the body, but the datasheet (KD TC-0120, the Adafruit 1489 switch) shows the knob at most 0.5 mm above a metal cover that is itself 0.2 mm above the plastic body.
With a 0.4 mm lip over the cover, the knob was left 0 to 0.1 mm proud of the lip at best. Now: lip 0.2 mm (one layer), cover and knob in the model, nubs 0.9 mm long
(was 0.8). The deck face stays at z 5.7, so the printed front shell and its posts still fit. Reprint: deck_dpad, deck_ab, deck_ss, cap (x4) and dpad.
Press each tact in from the rear until its metal top touches the lip before gluing. Assumed knob height 0.4 mm (datasheet: 0.5 max): if a button has a gap at rest,
put a layer or two of tape on the nub tip; if it clicks without being pressed, trim the nub.

Second finding the same day: the tact legs run down the outside of the body's short ends (6.8 +-0.5 apart; the body is 6.0) and flare to 8.0 at the tips, so
a 6.2 mm pocket stopped the body before it was seated. The decks now have a 9.6 x 3.8 x 1.6 mm relief at the rear for the legs, and the pocket is 6.3 x 3.8 mm.

## Button fix 2, 7 Dec 2026 (decks and caps; the front shell is unchanged)

Owner's feedback on the 6 Dec decks: the leg relief is right, but the 0.2 mm lip (one layer) was too thin to be strong, the knob stood about 0.2 mm proud of the deck face, and the cap nubs
pressed the knobs a little at rest. Now: **lip 0.6 mm** (three layers), the deck face stays at z 5.7, the cap nub is **1.1 mm** long (tip at z 5.7, level with the deck face; was 0.9), and the
knob height is taken as 0.55 mm (a measured, effective value: the datasheet says at most 0.5 above the cover, and the first decks behaved as if it were a little more). The knob tip then sits at
z 5.75, a hair behind the deck face, and the nub touches it or stops 0.05 to 0.1 short. Reprint: **deck_dpad, deck_ab, deck_ss, cap (x4) and dpad** (the caps changed too: longer nub).
If a button still rests pressed, trim 0.1 mm off its nub or sand the nub tip; if it needs a long push before it clicks, put a layer of tape on the nub tip.
