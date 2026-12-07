// VLY-1 stage 1 MAKER SHELL: a big, roomy box that holds the whole breadboard build, so wiring stays easy.
// Everything you wired in phase 2 of the build guide goes in as it is: the breadboard (with the Pico, amplifier, boost converter,
// slide-switch-free power rails and the audio filter) lies in the lower part of the back shell. The display is screwed behind the window,
// the eight buttons are printed caps over tact switches, the battery holder and speaker have their own spots, and the Pico's USB socket is
// reachable through a hole in the left end (flashing needs it).  Female jumper wires do the connecting. No cartridge in this version.
//
// Units are millimetres. Everything that depends on a part is a named parameter: change the number, not the shape.
//   openscad -o front.stl -D 'part="front"' vly1-maker-shell.scad        parts: front back door slider cap deck_dpad deck_ab deck_ss
// Print every part flat as modelled (front face down, back rear face down, caps top down). No supports. A1 mini bed is 180 x 180: the body is 176 x 128.
//
// Coordinates in the assembly: x to the right, y up (looking at the front), z from the FRONT face (0) toward the REAR (T).
// UNVERIFIED NUMBERS (measure and change): the breadboard (bb_*), the display's corner-hole positions and diameter (hole_*), the glass offset (glass_c*).

$fn = 48;

// ---- the shell ----
body_w = 176; body_h = 128;          // outside size (the A1 mini prints up to 180 x 180)
wall = 3.0;  corner = 5;
Df = 22;  Db = 32;  T = Df + Db;     // front shell depth, back shell depth, total thickness (54)
tol = 0.25;                          // sliding fit
lip = 2.0;                           // tongue and groove where the two halves meet
join_pts = [[-80, 56], [80, 56], [-80, 2], [80, 2]];   // four screws join the halves: M2.5 x 16 from the rear into the posts
post_end = 48;                       // the front posts end here (z); the back bosses meet them

// ---- display: Adafruit 3.5" breakout (2050) in landscape; its 8-bit pin row is on the LEFT end ----
pcb_w = 97; pcb_h = 67; pcb_t = 2; pcb_cx = 0; pcb_cy = 22;
hole_dx = 45.75; hole_dy = 30.5;     // the four corner mounting holes, M2.5, 91.5 x 61 mm apart on centre (measured by the owner)
glass_w = 84.07; glass_h = 54.34; glass_t = 3.3; glass_cx = -1.2; glass_cy = 22;  // the glass sits 1.2 mm toward the header (left) end of the board (half the drawing's 2.4 mm; flipped 6 Dec: the owner saw the offset the wrong way round on the print)
win_w = 76; win_h = 51;              // the window: a little bigger than the active area (73.44 x 48.96)
stack = 14.3;                        // glass front to the tips of the header pins (verified by the owner)
post_d = 6.4;  post_top = wall + glass_t + 0.1;      // the board rests on these; the glass is pinched between it and the front wall

// ---- parts that live in the back ----
bb_l = 165.0; bb_w = 55.9; bb_t = 8.5;               // full-size breadboard: length 165 measured by the owner; width and thickness typical (UNVERIFIED)
bat_l = 68.2; bat_w = 34.4; bat_t = 18.8;            // 2 x AA holder (verified)
bat_cx = -30; bat_cy = 28;
open_l = 54;  open_w = 31.5;                         // the opening for the battery door
spk_d = 40.0; spk_t = 4.0; spk_x = 62; spk_y = 28;   // speaker
pw_x = -30;                                          // power slider on the top edge
pw_l = 11.6;  pw_w = 6.0;  pw_t = 4.1;               // SS-12E17: body along the slide, depth toward the lever, width (verified)
pw_lever = 2.5; pw_lever_l = 4.6; pw_lever_t = 2.1; pw_travel = 2.5;
screw_d = 2.6;
pilot_d = 2.35; pilot_lead = 0.5;                       // pilot holes for M2.5 screws (was 2.2: hard to start on the first print) with a 45-degree lead-in cone
module pilot_cone(top) { translate([0, 0, top - pilot_lead]) cylinder(d1 = pilot_d, d2 = pilot_d + 2 * pilot_lead, h = pilot_lead + 0.01); }   // call at the hole's xy, with the z of the face it opens on

// ---- buttons ----
// Button stack (z from the front face): wall 0..3 | flange 3..4.6 | nub 4.6..5.7 | deck front face 5.7 (lip 5.7..6.3) | the tact knob tip at about 5.75 (a hair behind the deck face).
// The cap rests forward against the wall (tact spring pushes it), pokes out cap_out, and has room to travel back until the tact itself
// bottoms out (the flange never reaches the deck: 1.1 mm of room for a 0.25 mm tact stroke).
cap_d = 10.0; hole_d = 11.0; flange_d = 13.0; flange_t = 1.6; cap_out = 2.0; nub_h = 1.1; nub_d = 1.6; chamf = 0.4;
tact_l = 6.0; tact_w = 3.5; tact_h = 3.6;            // tact switch body (verified): legs come out of the back
cover_t = 0.2; tact_k = 0.55;                        // datasheet (KD TC-0120): metal cover 0.2 above the plastic body (3.6 -> 3.8), knob at most 0.5 above the cover (4.3 total); 0.4 assumed
lip_t = 0.6;                                         // three layers in front of the cover (was 0.2: too weak, and it left the knob 0.2 proud of the deck face); the knob comes through a slot
pad_top = wall + flange_t + nub_h;                   // where the cap nub's tip rests (z = 5.7: level with the deck face; the knob tip sits at deck_z + lip_t - tact_k = 5.75)
deck_z = 5.7;                                        // deck front face (unchanged, so the printed front shell still fits)
deck_t = lip_t + tact_h + cover_t + 0.3;             // deck thickness
leg_relief_l = 9.6; leg_relief_d = 1.6;              // rear relief for the flared legs: 9.6 long, 1.6 deep
ar = 10.0;                                           // d-pad arm length
dp = [-67, 14];                                      // d-pad centre
buttons_dpad = [[dp[0], dp[1] + ar], [dp[0], dp[1] - ar], [dp[0] - ar, dp[1]], [dp[0] + ar, dp[1]]];   // UP DOWN LEFT RIGHT
buttons_ab = [[72, 21], [60, 9]];                    // A, B
buttons_ss = [[-12, -38], [12, -38]];                // START, SELECT
ears_dpad = [[dp[0] - ar, dp[1] + ar], [dp[0] + ar, dp[1] - ar]];
ears_ab = [[60, 21], [72, 9]];
ears_ss = [[0, -38], [24, -38]];
all_buttons = concat(buttons_dpad, buttons_ab, buttons_ss);
round_buttons = concat(buttons_ab, buttons_ss);       // A, B, START, SELECT are round caps; the d-pad is one plus-shaped rocker
dp_aw = 10.4; dp_L = ar + 5.4;                        // d-pad arm width, and centre to arm tip
dp_gap = 0.1;                                         // the rocker nubs rest 0.1 mm short of the pads: stops neighbours clicking when you rock
all_ears = concat(ears_dpad, ears_ab, ears_ss);

// ---- derived ----
bb_x0 = -body_w / 2 + wall + 1.0;  bb_y0 = -body_h / 2 + wall + 1.0;       // the breadboard sits in the lower left, against the left end (so the Pico's USB socket is near the hole)
bb_cy = bb_y0 + bb_w / 2;
bb_top_z = T - wall - bb_t;                          // the breadboard's top face
usb_z = bb_top_z - 4.9;                              // the Pico's USB socket centre (header 2.5 + board 1.0 + half the connector)

module rrect(w, h, r, t) { linear_extrude(t) offset(r) square([w - 2 * r, h - 2 * r], center = true); }
module outline(t, grow = 0) { rrect(body_w + 2 * grow, body_h + 2 * grow, corner + grow, t); }

// ---------------------------------------------------------------------------------------------------------------
// FRONT shell: prints with its front face on the bed (window and button holes in the first layers)
module front() {
  difference() {
    union() {
      difference() { outline(Df); translate([0, 0, wall]) outline(Df, -wall); }
      translate([0, 0, Df - 0.01]) difference() { outline(lip + 0.01, -(wall / 2 + tol)); translate([0, 0, -0.1]) outline(lip + 0.3, -wall); }     // the tongue
      for (sx = [-1, 1], sy = [-1, 1]) translate([pcb_cx + sx * hole_dx, pcb_cy + sy * hole_dy, wall - 0.01]) cylinder(d = post_d, h = post_top - wall + 0.01);   // the display rests on these
      for (p = join_pts) translate([p[0], p[1], wall - 0.01]) cylinder(d = 7, h = post_end - wall + 0.01);                                                 // the long screw posts
      for (e = all_ears) translate([e[0], e[1], wall - 0.01]) cylinder(d = 6.5, h = deck_z - wall + 0.01);                                                // posts for the button decks
    }
    translate([glass_cx, glass_cy, -0.1]) translate([-win_w / 2, -win_h / 2, 0]) cube([win_w, win_h, wall + 0.2]);                                       // the window
    for (b = round_buttons) { translate([b[0], b[1], -0.1]) cylinder(d = hole_d, h = wall + 0.2); translate([b[0], b[1], -0.01]) cylinder(d1 = hole_d + 2 * chamf, d2 = hole_d, h = chamf); }   // hole with a lead-in chamfer (printing squashes the first layer inward)
    translate([dp[0], dp[1], -0.1]) linear_extrude(wall + 0.2) cross2d(dp_L + 0.5, dp_aw + 1.0);          // the d-pad hole is a plus                                                           // button holes
    for (sx = [-1, 1], sy = [-1, 1]) translate([pcb_cx + sx * hole_dx, pcb_cy + sy * hole_dy, wall - 0.6]) { cylinder(d = pilot_d, h = post_top - wall + 0.8); pilot_cone(post_top - wall + 0.6); }   // pilot holes for the display screws
    for (p = join_pts) translate([p[0], p[1], post_end - 12]) { cylinder(d = pilot_d, h = 12.1); pilot_cone(12); }                                                               // pilot holes for the long screws
    for (e = all_ears) translate([e[0], e[1], wall - 2.2]) { cylinder(d = pilot_d, h = deck_z - wall + 2.3); pilot_cone(deck_z - wall + 2.2); }                                                  // pilot holes for the deck screws
    // a small step for the label
  }
}

// ---------------------------------------------------------------------------------------------------------------
// BACK shell: prints with the rear face on the bed; its open side faces the front shell
module back() {
  bt = Db;
  difference() {
    union() {
      difference() { outline(bt); translate([0, 0, wall]) outline(bt, -wall); }
      for (p = join_pts) translate([p[0], p[1], wall - 0.01]) cylinder(d = 7, h = (T - post_end) - wall + 0.01);                                  // short bosses that meet the long posts
      battery_cradle();
      power_cradle();
      translate([spk_x, spk_y, wall - 0.01]) difference() { cylinder(d = spk_d + 3, h = spk_t + 1); translate([0, 0, -0.1]) cylinder(d = spk_d + 0.6, h = spk_t + 2); }   // a ring holds the speaker
      breadboard_guides();
    }
    translate([0, 0, bt - lip]) outline(lip + 0.1, -wall / 2);                                                                                      // groove for the front tongue
    for (p = join_pts) { translate([p[0], p[1], -0.1]) cylinder(d = screw_d + 0.4, h = wall + 8); translate([p[0], p[1], -0.1]) cylinder(d1 = 5.4, d2 = screw_d + 0.4, h = 2.4); }
    for (i = [-3 : 3]) translate([spk_x + i * 4.6 - 0.8, spk_y - 9, -0.1]) cube([1.6, 18, wall + 0.2]);                                              // speaker grille
    translate([bat_cx, bat_cy, -0.1]) translate([-open_l / 2, -open_w / 2, 0]) cube([open_l, open_w, wall + 0.2]);                                    // battery opening
    door_bosses() translate([0, 0, wall]) { cylinder(d = pilot_d, h = 9); pilot_cone(9); }                                                                         // door screw pilots
    translate([pw_x, body_h / 2 - wall - 0.5, wall + pw_t / 2 + 2]) cube([pw_travel + pw_lever_l + 2.8 + 0.6, wall * 3, pw_t + 1], center = true);   // slider slot in the top edge
    // the USB hole in the left end, for the Pico's micro-USB plug (a bigger opening than the socket: the plug's moulded body goes in too)
    translate([-body_w / 2 - 0.1, bb_cy - 8, T - usb_z - 5]) cube([wall + 0.3, 16, 10]);
  }
}
// low guides that keep the breadboard where the USB hole is
module breadboard_guides() {
  for (x = [bb_x0 + 25, bb_x0 + 100]) translate([x, bb_y0 + bb_w + 0.2, wall - 0.01]) cube([8, 2, 4]);
  translate([bb_x0 + bb_l + 0.2, bb_y0 + 8, wall - 0.01]) cube([2, 8, 4]);
  translate([bb_x0 + bb_l + 0.2, bb_y0 + bb_w - 16, wall - 0.01]) cube([2, 8, 4]);
}
module power_cradle() {
  yt = body_h / 2 - wall;
  face = yt - (pw_lever + 0.8);
  translate([pw_x, 0, wall - 0.01]) difference() {
    translate([-(pw_l + 6) / 2, face - pw_w - 1.5, 0]) cube([pw_l + 6, yt - (face - pw_w - 1.5) + 0.01, 2 + pw_t + 3]);
    translate([-(pw_l + 0.4) / 2, face - pw_w - 0.2, 2]) cube([pw_l + 0.4, pw_w + 0.4, pw_t + 4]);
    translate([-(pw_travel + pw_lever_l + 1) / 2, face - 0.1, 2]) cube([pw_travel + pw_lever_l + 1, yt - face + 0.2, pw_t + 4]);
  }
}
module battery_cradle() {   // a low wall around the holder: it drops in from the front side and the wires leave over the top
  translate([bat_cx, bat_cy, wall - 0.01]) difference() {
    translate([0, 0, 5]) cube([bat_l + 2 * 2 + 0.6, bat_w + 2 * 2 + 0.6, 10], center = true);
    translate([0, 0, 5]) cube([bat_l + 0.6, bat_w + 0.6, 11], center = true);
    translate([0, 0, 8]) cube([bat_l + 10, 14, 6], center = true);        // finger gaps at both ends
  }
  door_bosses() translate([0, 0, wall - 0.01]) cylinder(d = 6, h = 9);
}
module door_bosses() { for (s = [-1, 1]) translate([bat_cx + s * (bat_l / 2 + 2 + 5.5), bat_cy, 0]) children(); }
module battery_door() {
  difference() {
    union() {
      linear_extrude(1.6) offset(3) square([bat_l + 2 * 2 + 2 * 11 - 6, bat_w - 6 + 2 * 2 + 6], center = true);
      translate([-(open_l - 0.6) / 2, -(open_w - 0.6) / 2, 1.5]) cube([open_l - 0.6, open_w - 0.6, 2.4]);
    }
    for (s = [-1, 1]) translate([s * (bat_l / 2 + 2 + 5.5), 0, -0.1]) cylinder(d = screw_d + 0.4, h = 2);
  }
}
module power_slider() {   // the thumb cap that rides on the switch lever and pokes through the top edge (print flat on its back)
  cw = pw_lever_l + 2 * 1.4;
  difference() {
    union() {
      translate([-cw / 2, -0.4, 0]) cube([cw, pw_lever + 0.9, pw_t - 0.1]);
      translate([-cw / 2 + 0.4, pw_lever + 0.5, 0.4]) cube([cw - 0.8, wall + 1.6, pw_t - 0.9]);
      for (i = [-2 : 2]) translate([i * 1.3 - 0.35, pw_lever + 0.5 + wall + 1.6, 0.4]) cube([0.7, 0.9, pw_t - 0.9]);
    }
    translate([-(pw_lever_l + 0.4) / 2, -0.5, (pw_t - 0.1 - (pw_lever_t + 0.3)) / 2]) cube([pw_lever_l + 0.4, pw_lever + 0.3, pw_lever_t + 0.3]);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// BUTTONS. A cap goes in from the REAR through the wall hole (the round cap pokes out, the flange stays behind the wall); then a deck plate
// screws on behind the flanges. The deck holds the tact switches (pressed in from the rear, legs out the back); you solder wires to the legs.
module cross2d(L, w) { offset(r = 1.2) offset(delta = -1.2) union() { square([2 * L, w], center = true); square([w, 2 * L], center = true); } }
module dpad_cap() {   // the rocker: a plus that presses the tact under whichever arm you push. Print top face down.
  translate([0, 0, 0]) linear_extrude(wall + cap_out) offset(delta = -0.0) cross2d(dp_L, dp_aw);
  translate([0, 0, wall + cap_out - 0.01]) linear_extrude(flange_t + 0.01) cross2d(dp_L + 1.8, dp_aw + 3);
  for (v = buttons_dpad) translate([v[0] - dp[0], v[1] - dp[1], wall + cap_out + flange_t - 0.02]) cylinder(d = nub_d, h = nub_h - dp_gap + 0.02);   // one nub over each tact
}
module cap() {   // print top face down
  cylinder(d1 = cap_d - 2 * chamf, d2 = cap_d, h = chamf + 0.01);                  // chamfered top edge (it sits on the bed: no squashed lip to jam in the hole)
  translate([0, 0, chamf]) cylinder(d = cap_d, h = wall + cap_out - chamf);
  translate([0, 0, wall + cap_out - 0.01]) cylinder(d = flange_d, h = flange_t + 0.01);
  translate([0, 0, wall + cap_out + flange_t - 0.02]) cylinder(d = nub_d, h = nub_h + 0.02);   // the nub presses the tact pad
}
module deck(pts, ears) {   // print with the front face (the thin lip layer) down
  difference() {
    linear_extrude(deck_t) union() {
      hull() { for (p = pts) translate(p) circle(r = 6.2); for (e = ears) translate(e) circle(r = 4.3); }
    }
    for (p = pts) translate([p[0], p[1], 0]) {
      translate([-3.4 / 2, -2.0 / 2, -0.1]) cube([3.4, 2.0, lip_t + 0.2]);                          // the tact's pad comes through here
      translate([-(tact_l + 0.3) / 2, -(tact_w + 0.3) / 2, lip_t]) cube([tact_l + 0.3, tact_w + 0.3, deck_t]);     // the tact body, from the rear
      // the legs run down the OUTSIDE of the body's short ends (6.8 +-0.5 apart, body 6.0) and then flare to 8.0: relief at the rear so the body can seat
      translate([-leg_relief_l / 2, -(tact_w + 0.3) / 2, deck_t - leg_relief_d]) cube([leg_relief_l, tact_w + 0.3, leg_relief_d + 0.1]);
    }
    for (e = ears) translate([e[0], e[1], -0.1]) cylinder(d = screw_d + 0.5, h = deck_t + 0.2);     // screw holes
  }
}

// ---------------------------------------------------------------------------------------------------------------
// everything in place, for pictures and collision checks. The "ghosts" are the bought parts at their real sizes.
module ghost_display() {
  color("#1c6b3a") translate([pcb_cx - pcb_w / 2, pcb_cy - pcb_h / 2, post_top]) cube([pcb_w, pcb_h, pcb_t]);                        // the board
  color("#2f3b66") translate([glass_cx - glass_w / 2, glass_cy - glass_h / 2, wall]) cube([glass_w, glass_h, glass_t]);                   // the glass
  color("#222") translate([pcb_cx - pcb_w / 2 + 2.5 - 1.3, pcb_cy - 20 * 2.54 / 2, post_top + pcb_t]) cube([2.6, 20 * 2.54, stack - (glass_t + pcb_t) - 0.0]);   // header with its pins (8-bit row, left)
  color("#444") translate([pcb_cx - 20, pcb_cy - 10, wall + glass_t + pcb_t]) cube([40, 20, 4.4 - 2.0 + 0.0]);                              // stuff on the back of the board (stack 6.4 -> 9.4 from the front)
}
module ghost_breadboard() {
  color("#eee") translate([bb_x0, bb_y0, T - wall - bb_t]) cube([bb_l, bb_w, bb_t]);
  color("#2a7fb8") translate([bb_x0 + 1.5, bb_cy - 10.5, bb_top_z - 3.5]) cube([51, 21, 1]);   // the Pico: 51 x 21 x 1, on 2.5 mm header pins
  color("#b00") translate([bb_x0 - 1.0, bb_cy - 4, usb_z - 1.4]) cube([6, 8, 2.8]);                                                         // its micro-USB socket
  color("#a33") translate([bb_x0 + 60, bb_cy - 8, bb_top_z - 13.5]) cube([15, 24, 13.5]);                                                   // the amplifier with its 9 mm terminal block, standing up
}
module ghost_parts() {
  ghost_display();
  ghost_breadboard();
  color("#8a5") translate([bat_cx - bat_l / 2, bat_cy - bat_w / 2, T - wall - bat_t]) cube([bat_l, bat_w, bat_t]);
  color("#555") translate([spk_x, spk_y, T - wall - spk_t]) cylinder(d = spk_d, h = spk_t);
  for (b = round_buttons) { color("#e0452f") translate([b[0], b[1], -cap_out]) cap(); }
  color("#e0452f") translate([dp[0], dp[1], -cap_out]) dpad_cap();
  for (b = all_buttons) color("#333") translate([b[0] - tact_l / 2, b[1] - tact_w / 2, deck_z + lip_t]) cube([tact_l, tact_w, tact_h + 3.5]);
}
module assembly(show_back = true, show_ghosts = true) {
  color("#f5c63c") front();
  if (show_back) color("#d6a41c") translate([0, 0, T]) mirror([0, 0, 1]) back();
  color("#25304f") deck_at(buttons_dpad, ears_dpad);
  color("#25304f") deck_at(buttons_ab, ears_ab);
  color("#25304f") deck_at(buttons_ss, ears_ss);
  if (show_ghosts) ghost_parts();
}
module deck_at(pts, ears) { translate([0, 0, deck_z]) deck(pts, ears); }

part = "assembly";
// The layout above is written as seen from the FRONT of the console (d-pad on the left), but OpenSCAD looking from the front sees x pointing left,
// so every part is mirrored in x once here.
module M() mirror([1, 0, 0]) children();
M() { if (part == "front") front();
else if (part == "back") back();
else if (part == "door") battery_door();
else if (part == "slider") power_slider();
else if (part == "cap") cap();
else if (part == "dpad") dpad_cap();
else if (part == "deck_dpad") deck(buttons_dpad, ears_dpad);
else if (part == "deck_ab") deck(buttons_ab, ears_ab);
else if (part == "deck_ss") deck(buttons_ss, ears_ss);
else if (part == "none") {}
else if (part == "back_layout") { color("#d6a41c") translate([0, 0, T]) mirror([0, 0, 1]) back(); ghost_breadboard(); color("#8a5") translate([bat_cx - bat_l / 2, bat_cy - bat_w / 2, T - wall - bat_t]) cube([bat_l, bat_w, bat_t]); color("#555") translate([spk_x, spk_y, T - wall - spk_t]) cylinder(d = spk_d, h = spk_t); }
else if (part == "ghosts") ghost_parts();
else if (part == "back_open") { color("#d6a41c") translate([0, 0, T]) mirror([0, 0, 1]) back(); ghost_parts(); }
else if (part == "section_pico") difference() { assembly(); translate([-200, bb_cy + 0.0, -50]) cube([400, 200, 200]); }
else if (part == "section_batt") difference() { assembly(); translate([-200, bat_cy, -50]) cube([400, 200, 200]); }
else if (part == "front_open") { front(); deck_at(buttons_dpad, ears_dpad); deck_at(buttons_ab, ears_ab); deck_at(buttons_ss, ears_ss); ghost_display(); }
else assembly(); }
