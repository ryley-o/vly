// VLY-1 fit-test plate: one flat 2.4 mm plate, about 40 minutes on a Bambu A1 mini, no supports.
// Print it text side up. Then lay every real part on it. It answers the open questions before the full shell is printed:
//   * does the display glass drop into its recess without rocking?   * do the AA holder, speaker, boost converter, slide switch and tact switches sit in their pockets?
//   * which pair of pins does the amplifier's two M2.5 holes slip over: the 7.1 mm pair or the 9.8 mm pair?
// Units are millimetres. Pocket sizes are the real part sizes plus the clearance below (hardware/parts-dimensions.md).
//   openscad -o fit-test.stl fit-test.scad

clr = 0.5;                 // clearance added to every pocket (0.25 per side)
t = 2.4;                   // plate thickness
pocket = 1.4;              // pocket depth (leaves a 1.0 mm floor)
pw = 172; ph = 124;        // plate size

glass_w = 84.07; glass_h = 54.34;   // display glass (Adafruit panel drawing)
bat_l = 68.2; bat_w = 34.4;         // 2 x AA holder
spk_d = 40;                         // speaker
boost_w = 8.9; boost_h = 11.4;      // Pololu U1V10F3
sw_l = 11.6; sw_d = 6.0;            // SS-12E17 slide switch body
tact_w = 6.0; tact_h = 3.5;         // tact switch body
pin_d = 2.1;                        // pins for the amplifier's 2.5 mm holes
pin_h = 4.0;

module pocket_rect(x, y, w, h) { translate([x, y, t - pocket]) cube([w + clr, h + clr, pocket + 0.01]); }
module label(x, y, s, sz = 4) { translate([x, y, t]) linear_extrude(0.6) text(s, size = sz, halign = "left", valign = "baseline", font = "Liberation Sans:style=Bold"); }
module amp_pair(x, y, d, s) {
  for (dx = [0, d]) translate([x + dx, y, t]) cylinder(d = pin_d, h = pin_h, $fn = 24);
  label(x - 1, y - 7, s);
}

difference() {
  translate([4, 4, 0]) linear_extrude(t) offset(r = 4) square([pw - 8, ph - 8]);
  // top row: glass and AA holder
  pocket_rect(6, 6 + 52, glass_w, glass_h);
  pocket_rect(96, 6 + 52 + 8, bat_l, bat_w);
  // bottom row: speaker, boost, slide switch, tact switches
  translate([6 + spk_d / 2 + clr / 2, 6 + 24, t - pocket]) cylinder(d = spk_d + clr, h = pocket + 0.01, $fn = 96);
  pocket_rect(100, 38, boost_w, boost_h);
  pocket_rect(122, 40, sw_l, sw_d);
  pocket_rect(147, 40, tact_w, tact_h);
  pocket_rect(158, 40, tact_w, tact_h);
}
// labels (raised 0.6 mm)
label(6, 6 + 52 + glass_h + 3, "DISPLAY GLASS 84 x 54");
label(96, 6 + 52 + 8 + bat_w + 3, "2 AA HOLDER");
label(6, 52.5, "SPEAKER 40");
label(100, 54, "BOOST", 3);
label(122, 50, "SWITCH", 3);
label(147, 50, "TACT x2", 3);
// amplifier pins: slip the amp's two M2.5 holes over ONE pair. Tell us which pair fits.
amp_pair(64, 40, 7.1, "7.1");
amp_pair(64, 22, 9.8, "9.8");
// a 20 mm and a 50 mm raised bar to check the printer's scale with calipers
translate([104, 10, t]) cube([50, 4, 0.6]);
label(104, 16, "50 mm");
translate([158, 10, t]) cube([10, 4, 0.6]);
