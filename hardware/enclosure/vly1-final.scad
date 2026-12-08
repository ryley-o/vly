// VLY-1 FINAL SHELL: the printable body for the final main board (pcb/main) and the cartridge (pcb/cartridge).
//
//   openscad -o front.stl -D 'part="front"' vly1-final.scad
//   parts: front rear door cap pill dpad slider cart plug      (print each as the comment on its module says)
//   views: assembly (everything, cut open) board_model (the envelopes used for the clash test) clash_* (see the Makefile)
//
// Frame: front view, x to the right, y up, origin at the body centre; z is the depth from the FRONT face (0) toward the rear.
// Every number that depends on a part is a named parameter. The numbers come from FINAL-DESIGN.md (section 4).
// A1 mini bed is 180 x 180: the body is 150 x 76.

$fn = 48;
eps = 0.01;

// ---- the body ----------------------------------------------------------------------------------
W = 150; H = 76; R = 8;                    // outside size and corner radius
wall = 2.8;                                // side wall
// ---- the z stack (from the front face) ---------------------------------------------------------
pt = 1.6;                                  // front plate
bz = 7.5;                                  // BOARD FRONT FACE (the number that sets the button feel)
bt = 1.6;                                  // board thickness
zb = bz + bt;                              // board rear face, 9.1
roof0 = 16.1; zT = 17.6;                   // rear wall: inside face and outside face
lap = 1.5; lapw = 1.4; lapc = 0.15;        // the joint between the front and rear shell
// ---- glass and window --------------------------------------------------------------------------
glass = [84.07, 54.34]; glass_c = [-2.35, 2.0]; glass_t = 3.3;
win = [76, 51]; win_c = [0, 2.0];          // the window in the front plate (active area is 73.44 x 48.96)
pk_gap = 0.2; pk_wall = 1.0;               // glass pocket
// ---- board -------------------------------------------------------------------------------------
BX = 72; BY = 35; BR = 6;                  // board outline (half sizes and radius)
HOLES = [[67, 30], [67, -30], [-67, -30], [-34, 31.5], [-24, -31], [24, -31]];
post_d = 6.4; pilot_d = 2.35; screw_d = 2.8; head_d = 5.0; pilot_lead = 0.5;
// ---- buttons (centres, front view) -------------------------------------------------------------
DP = [-59.5, 2]; DP_R = 8.0;                           // d-pad centre and tact distance
BTN_A = [65.5, 8]; BTN_B = [55.5, -2];
BTN_START = [50.5, -28]; BTN_SELECT = [-50.5, -28];
cap_d = 10.0; hole_d = 11.0; flange_d = 13.0;          // round caps
cap_out = 1.2; flange_t = 1.2;                         // head height in front of the plate, flange thickness
nub_d = 1.8; act_z = bz - 1.5; nub_tip = act_z - 0.05; // tact actuator tip at 6.0; nub tip rests 0.05 short
nub_h = nub_tip - (pt + flange_t);
chamf = 0.4;
// ---- battery -----------------------------------------------------------------------------------
HOLDER = [58.0, 30.5]; HOLDER_C = [0, 4]; holder_top = 24.1;
hump_clear = 1.0; hump_wall = 2.4;
door_t = 1.4; door_z = 24.3; groove_h = door_t + 0.2; lip_top = 0.8;
hump_top = door_z + groove_h - 0.1 + lip_top;           // 26.6
// ---- speaker -----------------------------------------------------------------------------------
SPK = [52, 2]; spk_d = 40.0;
// ---- USB-C -------------------------------------------------------------------------------------
usb_x = 0; usb_z = zb + 1.65;                           // receptacle centre height
// ---- power slide switch (PCM12, side actuator) --------------------------------------------------
SW = [22, 28.5]; sw_dir = 1;                            // actuator points toward +y (the top edge)
// ---- cartridge ---------------------------------------------------------------------------------
CART_X = -55.5; PAD_Y = 1.5;                            // contact row
pcb_w = 29.6; pcb_l = 32.0; pcb_t = 1.0; pcb_lead = 2.4;// board lead edge is 2.4 below the contact row centre... see cart_y0
pad_from_lead = 3.9;                                    // contact centre from the lead edge
cart_y0 = PAD_Y - pad_from_lead;                        // PCB lead edge y when seated (-2.4)
shell_w = 31.6; nose = 3.0;
cart_zp = 11.4;                                         // pad plane
cart_zl = 10.8;                                         // lips and shell bottom
cart_zt = 15.8;                                         // shell top
cart_ytop = H / 2 - 0.1;                                // trailing end (flush with the top edge)
tol = 0.2;

// ------------------------------------------------------------------------------------------------
module rr(w, h, r) { offset(r) square([w - 2 * r, h - 2 * r], center = true); }
module body2d(g = 0) { rr(W + 2 * g, H + 2 * g, R + g); }
module board2d(g = 0) { rr(2 * BX + 2 * g, 2 * BY + 2 * g, BR + g); }
module ex(z0, z1) { translate([0, 0, z0]) linear_extrude(z1 - z0) children(); }
module ring(z0, z1, a, b) { ex(z0, z1) difference() { body2d(a); body2d(b); } }   // between two insets (a > b)
module pilot(depth) { translate([0, 0, -depth]) cylinder(d = pilot_d, h = depth + eps); translate([0, 0, -pilot_lead]) cylinder(d1 = pilot_d, d2 = pilot_d + 2 * pilot_lead, h = pilot_lead + eps); }

// ---- buttons --------------------------------------------------------------------------------------
PILL = [11.0, 5.6]; PILL_ROT = -25;
module pill2d(g = 0) { offset(g) hull() { translate([-(PILL[0] - PILL[1]) / 2, 0]) circle(d = PILL[1]); translate([(PILL[0] - PILL[1]) / 2, 0]) circle(d = PILL[1]); } }
module plus2d(L, w, r = 1.2) { offset(r) offset(-r) union() { square([2 * L, w], center = true); square([w, 2 * L], center = true); } }
DP_L = DP_R + 4.2; DP_AW = 10.0;
module pill_hole() { rotate(PILL_ROT) pill2d(0.55); }

// ---- FRONT: the front plate, glass pocket, walls and the six screw posts. Print front face DOWN. ------------
module front() {
  difference() {
    union() {
      // plate with a chamfered front edge
      hull() { ex(0, eps) body2d(-0.8); ex(0.8, 0.8 + eps) body2d(0); }
      ex(0.8, pt) body2d(0);
      // side wall and the outer lap
      ring(pt - eps, zb, 0, -wall);
      ring(zb - eps, zb + lap, 0, -lapw);
      // glass pocket walls
      translate([glass_c[0], glass_c[1], pt - eps]) linear_extrude(glass_t + 1.4 + eps)
        difference() { rr(glass[0] + 2 * pk_gap + 2 * pk_wall, glass[1] + 2 * pk_gap + 2 * pk_wall, 1.5); rr(glass[0] + 2 * pk_gap, glass[1] + 2 * pk_gap, 0.8); }
      // posts
      for (h = HOLES) translate([h[0], h[1], pt - eps]) cylinder(d = post_d, h = bz - pt + eps);
    }
    // window with a chamfer toward the front
    translate([win_c[0], win_c[1], 0]) {
      ex(-1, pt + 1) rr(win[0], win[1], 1.5);
      hull() { translate([0, 0, -eps]) linear_extrude(eps) rr(win[0] + 1.6, win[1] + 1.6, 2.3); translate([0, 0, 0.8]) linear_extrude(eps) rr(win[0], win[1], 1.5); }
    }
    // cable slot: the flat cable leaves the glass at the left end
    translate([glass_c[0] - glass[1] / 2 - 4, 2, pt]) translate([-glass[0] / 2 + 3.2 - 6, -15, 0]) cube([8, 30, glass_t + 1]);
    // buttons
    for (b = [BTN_A, BTN_B]) translate([b[0], b[1], -1]) { cylinder(d = hole_d, h = pt + 2); }
    for (b = [BTN_A, BTN_B]) translate([b[0], b[1], -eps]) cylinder(d1 = hole_d + 2 * chamf, d2 = hole_d, h = chamf);
    for (b = [BTN_START, BTN_SELECT]) translate([b[0], b[1], 0]) { ex(-1, pt + 1) pill_hole(); }
    translate([DP[0], DP[1], -1]) linear_extrude(pt + 2) plus2d(DP_L + 0.5, DP_AW + 1.0);
    // posts: pilot holes from the board face, keep the glass pocket clear
    for (h = HOLES) translate([h[0], h[1], bz]) pilot(5.4);
    translate([glass_c[0], glass_c[1], pt]) ex(0, glass_t + 1.4 + eps) rr(glass[0] + 2 * pk_gap, glass[1] + 2 * pk_gap, 0.8);
    // wordmark under the glass
    translate([0, -31.0, -eps]) linear_extrude(0.4) text("VLY-1", size = 6.2, font = "Liberation Sans:style=Bold", halign = "center", valign = "center", spacing = 1.08);
    // button legends
    for (t = [[BTN_A, "A", [0, -9.0]], [BTN_B, "B", [0, -9.0]]]) translate([t[0][0] + t[2][0], t[0][1] + t[2][1], -eps]) linear_extrude(0.4) text(t[1], size = 3.2, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
    translate([BTN_START[0], BTN_START[1] - 7.0, -eps]) linear_extrude(0.4) text("START", size = 2.0, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
    translate([BTN_SELECT[0], BTN_SELECT[1] - 7.0, -eps]) linear_extrude(0.4) text("SELECT", size = 2.0, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
    // d-pad arrows
    for (a = [0, 90, 180, 270]) translate([DP[0], DP[1], -eps]) rotate(a) translate([DP_R + 1.4, 0, 0]) linear_extrude(0.4) polygon([[1.4, 0], [-1.0, 1.4], [-1.0, -1.4]]);
  }
  // snap bumps that hold the glass
  for (s = [-1, 1], x = [-18, 14]) translate([glass_c[0] + x, glass_c[1] + s * (glass[1] / 2 + pk_gap + 0.15), pt + glass_t + 0.1 + 0.6]) sphere(d = 1.2, $fn = 16);   // 0.25 mm over the glass edge, 0.1 above its back face
}

// ---- REAR: the rear wall, hump, speaker ring, cartridge channel, posts and ribs. Print the RIM DOWN (support the roof or rely on the ribs). ------
function hump_in() = [HOLDER[0] + 2 * hump_clear, HOLDER[1] + 2 * hump_clear];
function hump_out() = [HOLDER[0] + 2 * (hump_clear + hump_wall), HOLDER[1] + 2 * (hump_clear + hump_wall)];
mouth_x0 = CART_X - shell_w / 2 - 0.3; mouth_x1 = CART_X + shell_w / 2 + 0.3;
module usb_cut() {
  translate([usb_x, -H / 2 - 0.5, usb_z]) rotate([-90, 0, 0]) hull() {
    for (s = [-1, 1]) translate([s * (14.0 - 7.4) / 2, 0, 0]) cylinder(d = 7.4, h = wall + 2);
  }
}
module rear() {
  union() {
  difference() {
    union() {
      // side wall with the inner tongue, and the roof
      ring(zb + lap, zT, 0, -wall);
      ring(zb, zb + lap + eps, -(lapw + lapc), -wall);
      ex(roof0, zT) body2d(0);
      // posts to the board
      for (h = HOLES) translate([h[0], h[1], zb]) cylinder(d = post_d, h = zT - zb);
      // hump
      translate([HOLDER_C[0], HOLDER_C[1], zT - eps]) linear_extrude(hump_top - zT + eps) rr(hump_out()[0], hump_out()[1], 5);
      // speaker ring (hangs from the roof)
      translate([SPK[0], SPK[1], roof0 - 3.5]) difference() { cylinder(d = spk_d + 2.4 + 1.2, h = 3.5 + eps); translate([0, 0, -eps]) cylinder(d = spk_d + 0.8, h = 5); }
      // cartridge channel: right wall with its foot, left ledge, stop wall, key rib, detent bumps
      translate([CART_X + shell_w / 2 + 0.3, 0, 0]) {
        translate([0, cart_y0 - 4.6, zb]) cube([1.4, H / 2 - (cart_y0 - 4.6), roof0 - zb + eps]);             // wall
        translate([-1.8, cart_y0 - 4.6, zb]) cube([1.8, H / 2 - (cart_y0 - 4.6), cart_zl - zb]);               // right ledge (supports the shell lip)
      }
      translate([mouth_x0 + 0.3 - 0.1, cart_y0 - 4.6, zb]) cube([2.0, H / 2 - (cart_y0 - 4.6), cart_zl - zb]);       // left ledge
      translate([mouth_x0, cart_y0 - 4.6, cart_zl]) cube([mouth_x1 - mouth_x0 + 1.4, 1.2, roof0 - cart_zl + eps]);    // stop wall
      for (sy = [-1, 1]) translate([HOLDER_C[0] + hump_in()[0] / 2 - 4.0, HOLDER_C[1] + sy * (hump_in()[1] / 2 + 0.8), door_z - 0.1]) sphere(d = 1.0, $fn = 16);   // detent bumps in the groove floor
    }
    // battery opening / hump cavity (open at the top), and the door groove cut into the long walls and out through the +x end wall
    translate([HOLDER_C[0], HOLDER_C[1], roof0 - 1]) linear_extrude(hump_top - roof0 + 2) rr(hump_in()[0], hump_in()[1], 3);
    translate([HOLDER_C[0] - hump_in()[0] / 2, HOLDER_C[1] - (hump_in()[1] / 2 + 1.0), door_z - 0.1]) cube([hump_in()[0] + hump_wall + 2, hump_in()[1] + 2.0, groove_h]);
    // posts: screw through holes with counterbore
    for (h = HOLES) translate([h[0], h[1], 0]) { ex(zb - 1, zT + 1) circle(d = screw_d); translate([0, 0, zT - 2.4]) cylinder(d1 = head_d, d2 = head_d + 0.2, h = 2.5); }
    // cartridge channel, swept all the way (through the corner wall) and out of the top edge
    translate([mouth_x0, cart_y0 - 3.4, cart_zl]) cube([mouth_x1 - mouth_x0, H / 2 + 1 - (cart_y0 - 3.4), roof0 - cart_zl - eps]);
    translate([mouth_x0, H / 2 - wall - 0.5, cart_zl - 0.1]) cube([mouth_x1 - mouth_x0, wall + 1, 0.2]);
    // speaker grille: diagonal slots clipped to a circle
    translate([SPK[0], SPK[1], roof0 - 1]) intersection() {
      cylinder(d = 32, h = zT - roof0 + 2);
      for (i = [-8 : 8]) rotate(-35) translate([i * 4.0 - 0.8, -22, 0]) cube([1.6, 44, zT - roof0 + 2]);
    }
    usb_cut();
    // BOOT / RESET pin holes
    for (x = [-13, 13]) translate([x, -29.5, roof0 - 1]) { cylinder(d = 2.4, h = 4); translate([0, 0, 2.2]) cylinder(d1 = 2.4, d2 = 4.0, h = 1.5); }
    // power switch slot in the top wall
    translate([SW[0] - 5.1, H / 2 - wall - 0.5, 10.8]) cube([10.2, wall + 1, 3.4]);
    // engraved wordmark and legends on the outside of the roof
    translate([0, -22.5, zT - 0.4]) mirror([1, 0, 0]) linear_extrude(0.5) text("VLY-1", size = 9.0, font = "Liberation Sans:style=Bold", halign = "center", valign = "center", spacing = 1.08);
    translate([-13, -33.4, zT - 0.4]) mirror([1, 0, 0]) linear_extrude(0.5) text("BOOT", size = 1.8, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
    translate([13, -33.4, zT - 0.4]) mirror([1, 0, 0]) linear_extrude(0.5) text("RESET", size = 1.8, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
  }
  // key rib (the cartridge's chamfered edge goes under it; upside down it would hit it) and the detent bumps, added after the channel is cut
  translate([0, H / 2 - wall, 0]) rotate([90, 0, 0]) linear_extrude(H / 2 - wall - (cart_y0 - 3.4)) polygon([
    [CART_X + shell_w / 2 + 0.3, cart_zt - 1.7], [CART_X + shell_w / 2 + 0.3, roof0 + eps], [CART_X + shell_w / 2 - 1.3, roof0 + eps],
    [CART_X + shell_w / 2 - 1.3, cart_zt + 0.0], [CART_X + shell_w / 2 + 0.15, cart_zt - 1.6]]);
  for (dx = [-8, 8]) translate([CART_X + dx, cart_y0 + 4.0, cart_zt + 0.1]) sphere(d = 1.2, $fn = 16);
  }
}

// ---- battery door: slides along +x out of the grooves in the hump. Print flat, outside face down. -----------------
door_l = hump_in()[0] / 2 + hump_wall - 0.1 + hump_in()[0] / 2 - 0.1;        // from the -x end wall's face to the +x outer face
module door() {
  x0 = -hump_in()[0] / 2 + 0.1; x1 = hump_in()[0] / 2 + hump_wall;
  difference() {
    union() {
      translate([x0, -(hump_in()[1] / 2 + 0.8), 0]) cube([x1 - x0, hump_in()[1] + 1.6, door_t]);
      translate([x1 - 0.01, -6, 0]) cube([2.2, 12, door_t]);                  // thumb tab beyond the end of the hump
    }
    for (i = [0 : 5]) translate([x1 - 6 + i * 1.5, -3.5, door_t - 0.5]) cube([0.6, 7, 0.6]);   // grip ribs are engraved lines
    for (s = [-1, 1]) translate([hump_in()[0] / 2 - 4.0, s * (hump_in()[1] / 2 + 0.8), -eps]) cylinder(d = 1.5, h = 0.5);   // detent notches on the groove bumps
  }
}

// ---- caps ----------------------------------------------------------------------------------------------------
module cap() {            // round cap (A, B). Print head DOWN.
  cylinder(d1 = cap_d - 2 * chamf, d2 = cap_d, h = chamf + eps);
  translate([0, 0, chamf]) cylinder(d = cap_d, h = cap_out + pt - chamf);
  translate([0, 0, cap_out + pt - eps]) cylinder(d = flange_d, h = flange_t + eps);
  translate([0, 0, cap_out + pt + flange_t - eps]) cylinder(d = nub_d, h = nub_h + eps);
}
module pill() {           // START, SELECT. Print head DOWN.
  rotate(PILL_ROT) {
    hull() { linear_extrude(chamf) pill2d(-chamf); translate([0, 0, chamf]) linear_extrude(eps) pill2d(0); }
    ex(chamf, cap_out + pt) pill2d(0);
    ex(cap_out + pt - eps, cap_out + pt + flange_t) pill2d(2.2);
  }
  translate([0, 0, cap_out + pt + flange_t - eps]) cylinder(d = nub_d, h = nub_h + eps);
}
module dpad() {           // the plus-shaped rocker. Print head DOWN.
  ex(0, cap_out + pt) plus2d(DP_L, DP_AW, 1.8);
  ex(cap_out + pt - eps, cap_out + pt + flange_t) plus2d(DP_L + 1.4, DP_AW + 2.6, 1.8);
  for (a = [0, 90, 180, 270]) rotate(a) translate([DP_R, 0, cap_out + pt + flange_t - eps]) cylinder(d = nub_d, h = nub_h + eps - 0.05);
}

// ---- power slider: a fork rides on the switch's side actuator (1.3 wide, 1.55 long, 0.7 above the board) and a knob pokes through the top wall.
// Written in assembly coordinates (origin on the switch column, y = 0 at the wall's inner face); print as modelled (z up), fork block on the bed.
module slider() {
  difference() {
    union() {
      translate([-3.0, -4.9, 9.7]) cube([6.0, 3.6, 2.6]);                      // fork block
      translate([-4.7, -1.4, 10.2]) cube([9.4, 1.4 + eps, 4.6]);               // shoulder (wider than the slot: it cannot be pulled out)
      translate([-2.2, 0, 11.0]) cube([4.4, wall + 0.4, 3.0]);                 // neck, through the slot (9.2 long = 4.4 + 3.0 travel + 1.8 play)
      translate([-4.0, wall + 0.4 - eps, 10.2]) cube([8.0, 1.4, 4.6]);         // knob
    }
    translate([-0.85, -5.0, 9.0]) cube([1.7, 1.8, 4]);                          // fork slot for the actuator
    for (i = [-2 : 2]) translate([i * 1.4 - 0.25, wall + 0.4 + 0.9, 10.0]) cube([0.5, 1, 5]);   // grip grooves
  }
}
module slider_placed() translate([SW[0], H / 2 - wall, 0]) slider();

// ---- CARTRIDGE ------------------------------------------------------------------------------------------------
module cart2d() {            // outline in the console frame (seated)
  yn = cart_y0 - nose;
  intersection() {
    translate([CART_X - shell_w / 2, yn]) square([shell_w, cart_ytop - yn]);
    union() { body2d(0); }
  }
}
module cart() {              // shell with the pocket for the board, open at the bottom and at the trailing end. Print rear face DOWN.
  yn = cart_y0 - nose;
  difference() {
    union() {
      // the body between the lips and the top
      ex(cart_zl, cart_zt) cart2d();
    }
    // bottom: everything below the pad plane is open except the lips along the long edges
    ex(cart_zl - 1, cart_zp) translate([CART_X, 0]) intersection() {
      translate([-(pcb_w - 1.2) / 2, yn - 1]) square([pcb_w - 1.2, 100]);
      translate([-50, cart_y0 - 1.2]) square([100, 100]);
    }
    // board pocket: slides in from the trailing end
    ex(cart_zp, cart_zp + pcb_t + 0.1) translate([CART_X - (pcb_w + 0.3) / 2, cart_y0 - 0.1]) square([pcb_w + 0.3, 100]);
    // chip cavity
    ex(cart_zp + pcb_t, cart_zp + pcb_t + 1.75 + 0.5) translate([CART_X - 8, cart_y0 + 12]) square([16, 16]);
    // nose ramp
    hull() {
      translate([CART_X - 15, yn - 1, cart_zp + 0.8]) cube([30, 0.01, 1]);
      translate([CART_X - 15, cart_y0, cart_zp - 0.5]) cube([30, 0.01, 1]);
      translate([CART_X - 15, yn - 1, cart_zl - 1]) cube([30, 0.01, 1]);
    }
    // top-edge chamfer on the key side and grip lines
    translate([CART_X + shell_w / 2, 0, cart_zt]) rotate([90, 0, 0]) translate([0, 0, -50]) linear_extrude(100) polygon([[0.01, 0.01], [-1.4, 0.01], [0.01, -1.6]]);
    for (i = [0 : 4]) translate([CART_X - shell_w / 2 - 1, cart_ytop - 3.0 - i * 2.0, cart_zt - 0.4]) cube([shell_w + 2, 0.8, 1]);
    // contact dimples for the detent
    for (dx = [-8, 8]) translate([CART_X + dx, cart_y0 + 4.0, cart_zt + 0.15]) sphere(d = 1.6, $fn = 16);
    // title on the back
    translate([CART_X, cart_y0 + 14, cart_zt - 0.4]) mirror([1, 0, 0]) linear_extrude(0.5) text("VLY-1", size = 6, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
  }
}
module plug() {              // closes the trailing end of the pocket behind the board; slides in from the end. Print flat as modelled.
  plug_l = cart_ytop - (cart_y0 + pcb_l + 0.1);
  translate([-(pcb_w + 0.1) / 2, 0, 0.6]) cube([pcb_w + 0.1, plug_l, 1.0]);                 // top plate: fills the board pocket
  translate([-14.0, 0, 0]) cube([28.0, plug_l, 0.6 + eps]);                                   // lower strip between the lips
}
module plug_placed() translate([CART_X, cart_y0 + pcb_l + 0.1, cart_zl]) plug();

// ---- model of the board and its parts (envelopes for the clash tests and the preview) -----------------------------
module board_model() {
  color("darkgreen") translate([0, 0, bz]) linear_extrude(bt) difference() { board2d(0); for (h = HOLES) translate(h) circle(d = 2.7); }
  // tact switches on the front face
  color("silver") for (b = [BTN_A, BTN_B, BTN_START, BTN_SELECT, [DP[0], DP[1] + DP_R], [DP[0], DP[1] - DP_R], [DP[0] - DP_R, DP[1]], [DP[0] + DP_R, DP[1]]])
    translate([b[0], b[1], bz - 1.5]) translate([-3, -1.9, 0]) cube([6, 3.8, 1.5]);
  // flat cable connector
  color("orange") translate([-11.6, 2, bz - 2.0]) translate([-1.7, -13, 0]) cube([3.4, 26, 2.0]);
  // rear: battery holder, speaker, USB, switch, pogos, parts
  color("gray") translate([HOLDER_C[0] - HOLDER[0] / 2, HOLDER_C[1] - HOLDER[1] / 2, zb]) cube([HOLDER[0], HOLDER[1], holder_top - zb]);
  color("gold") translate([SPK[0], SPK[1], zb + 3]) cylinder(d = spk_d, h = 4.0);
  color("silver") translate([usb_x - 4.5, -BY - 0.5, zb]) cube([9, 7.5, 3.3]);
  color("blue") translate([SW[0] - 3.35, SW[1] - 1.75, zb]) cube([6.7, 3.5, 1.4]);
  color("gold") for (i = [0 : 8]) translate([CART_X + (i - 4) * 3.2, PAD_Y, zb]) cylinder(d = 2.0, h = cart_zp + 0.7 - zb);
  color("gray") for (x = [-61.5, -49.5]) translate([x - 1.5, -6.5 - 1.5, zb]) cube([3, 3, 1.1]);
}

module assembly(cut = true) {
  difference() {
    union() {
      color([0.12, 0.12, 0.14]) front();
      color([0.18, 0.18, 0.2]) rear();
      color("lightgray") board_model();
      color("orange") cart_seated();
      color("yellow") plug_placed();
      color("white") for (b = [BTN_A, BTN_B]) translate([b[0], b[1], -cap_out]) cap();
      color("white") for (b = [BTN_START, BTN_SELECT]) translate([b[0], b[1], -cap_out]) pill();
      color("white") translate([DP[0], DP[1], -cap_out]) dpad();
      color("white") door_placed();
      color("white") slider_placed();
    }
    if (cut) translate([-200, 0, -1]) cube([400, 100, 100]);
  }
}
module cart_seated() { cart(); }
module door_placed() { translate([HOLDER_C[0], HOLDER_C[1], door_z]) door(); }

part = "assembly";
// The layout is written as seen from the FRONT of the console (d-pad on the left), but OpenSCAD looking from the front sees x pointing left,
// so every part is mirrored in x once here (the same convention as the other shells). Text on the REAR face is mirrored locally so it reads from behind.
module M() mirror([1, 0, 0]) children();
M() {
if (part == "front") front();
else if (part == "rear") rear();
else if (part == "door") door();
else if (part == "cap") cap();
else if (part == "pill") pill();
else if (part == "dpad") dpad();
else if (part == "slider") slider();
else if (part == "cart") cart();
else if (part == "plug") plug();
else if (part == "board_model") board_model();
else if (part == "assembly") assembly(true);
else if (part == "assembly_full") assembly(false);
}
