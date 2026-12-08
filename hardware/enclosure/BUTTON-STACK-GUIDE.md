# Design guide: a tact switch behind a printed cap (the VLY-1 button stack)

Status: **proven on the owner's printer, 8 Dec 2026** (third iteration; the first two failed in ways recorded below). Use this for any handheld where a printed cap presses a small surface-mount-style tact switch
through a printed wall. All numbers are millimetres, z measured from the OUTSIDE face of the front wall, going inward.

## The idea in one paragraph
A cap goes in from the inside through a round hole in the wall: its round head pokes out of the wall, its flange stays behind the wall so it cannot fall out. A short nub on the back of the flange touches the tact switch's knob.
The tact sits in a pocket in a printed "deck" plate screwed behind the flanges; a thin lip of the deck, in front of the switch's metal cover, stops it. The tact spring pushes the cap forward against the wall, so the cap never rattles.
Everything is set by one chain of dimensions; get that chain right and no glue or tuning is needed.

## The switch (KD TC-0120, Adafruit 1489): numbers that matter
| Quantity | Value |
|---|---|
| Body (length x width x height) | 6.0 x 3.5 x 3.6 |
| Metal cover above the body | 0.2 |
| Knob above the cover | datasheet: at most 0.5; **use 0.55 effective** (the first decks behaved as if it were a little more) |
| Travel to the click | 0.25 +- 0.1 |
| Legs | run down the OUTSIDE of the body's short ends (6.8 +- 0.5 apart), then flare to 8.0 +- 0.5 at the tips |

## The finished stack (z from the front face)
| z | What |
|---|---|
| 0 to 3.0 | front wall (cap hole 11.0 for a 10.0 head; lead-in chamfer 0.4 on the hole) |
| 3.0 to 4.6 | cap flange (13.0 diameter, 1.6 thick); the head sticks out 2.0 in front of the wall |
| 4.6 to 5.7 | cap nub (1.6 diameter, **1.1 long**); its tip rests at z 5.7 |
| 5.7 | deck front face |
| 5.7 to 6.3 | deck lip (**0.6 thick**, three 0.2 layers), with a 3.4 x 2.0 slot for the knob |
| 6.3 | the tact's metal cover touches the back of the lip |
| 5.75 | knob tip (6.3 - 0.55): a hair behind the deck face; the nub's tip meets it |
| 6.3 to 10.4 | tact pocket: 6.3 x 3.8 (body + 0.3 clearance), deck 4.7 thick |
| rear 1.6 of the deck | extra relief 9.6 x 3.8 for the flared legs |

## The rule (use this to re-derive for another switch or wall)
1. `nub tip z = wall + flange + nub length`
2. `knob tip z = deck face z + lip - knob height`   (the knob points toward the front, the lip is in front of the cover)
3. Choose the nub length so that rule 1 equals rule 2, or falls short by at most 0.1: the cap then rests lightly on the knob and the dead travel is small.
4. The cap needs room to move back: flange back face to the deck face must exceed travel + tolerance (here 1.1 against 0.25).
5. Keep the deck face z fixed: the front shell's posts end there, so a thicker lip is free (the deck gets thicker toward the rear, not the front).

## What went wrong, in order (so nobody repeats it)
1. **Knob recessed.** The model ignored the switch's 0.2 metal cover and assumed a 0.7 knob; the knob sat below the deck face and the nubs never touched it. Lesson: read the datasheet drawing, count every layer.
2. **Switch would not seat.** The pocket was 6.2 wide, but the legs run down outside the body and flare: the body stopped on the flared legs. Fix: pocket 6.3 x 3.8 plus a 9.6 mm rear relief for the legs.
3. **Lip too thin (0.2, one layer).** Weak, the knob stood 0.2 proud of the face, and the nubs sat slightly pressed. Fix: lip 0.6, nub 1.1, effective knob 0.55. **Works.**

## Printing and tuning
- Print the deck face down (the lip is the first layers), caps head down (chamfer on the bed), no supports. (Layer heights assumed 0.2 mm: three layers make the 0.6 lip; adjust if you slice differently.)
- Press each tact in from the rear until its cover touches the lip before screwing the deck on.
- Cap still pressed at rest: sand 0.1 off that nub. Cap needs a long push: a layer of tape on the nub tip. Never adjust the deck face.
- Test one button on a coupon (wall piece, one cap, one deck) before printing all eight;.

## Related lesson from the same build
Screw pilot holes for M2.5 self-tapping into PLA/PETG: 2.2 was hard to start; **2.35 with a 0.5 mm 45-degree lead-in cone** worked. Print holes small; flare the entry.

Parameters live in `vly1-maker-shell.scad` and `vly1-carrier-shell.scad` (`lip_t`, `tact_k`, `nub_h`, `deck_z`, `leg_relief_*`).
