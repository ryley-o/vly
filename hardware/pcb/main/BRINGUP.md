# VLY-1 final board: bring-up of the first board

Do these in order. Each step says what you should measure, what a pass looks like, and what the usual fault is. Stop at the
first failure: later steps depend on the earlier ones. You need a multimeter, a USB-C cable and charger (or computer), and the
two AA cells. Everything is on the REAR face except the display connector, the eight buttons and the ICs, which are on the FRONT.

Test pads are on the rear: V33, GND, VSYS, VBUS, BAT, LED+, GP1, GP25, GP29 (1 mm round pads in a row near the bottom edge).

## 0. Look before you power

* Under a magnifier check the RP2350 (QFN, 0.4 mm pitch), the flash, the FPC connector (0.5 mm pitch) and the USB-C for solder
  bridges and for any part that sits crooked or tombstoned.
* With the multimeter in resistance mode (nothing connected): V33 to GND, VSYS to GND, VBUS to GND, BAT to GND. Each should read
  more than 1 kohm and rise or settle (the capacitors charge). Anything near 0 ohms is a short: stop, find it.
* Solder the two battery pins of the holder last, after the board is known good (step 6). Leave the speaker unconnected for now.

## 1. Power from USB

Plug in USB-C (a charger is fine, no data needed). The auto-on diode turns the 3.3 V converter on even with the slide switch off.

| Measure | Expect |
|---|---|
| VBUS to GND | 4.75 to 5.25 V |
| VSYS to GND | 4.4 to 5.0 V (VBUS minus a Schottky drop) |
| V33 to GND | 3.25 to 3.35 V |
| Current from a lab supply, nothing flashed yet | under 60 mA at 5 V |

Fail: V33 is 0 V: check the TPS63001 (U3) enable (PWR_EN, about VSYS) and the inductor L2. V33 is low or noisy: check C21 to C23 and R30/C24
on VINA. A warm chip within seconds means a short: unplug.

## 2. First boot: put the firmware on

1. Build the firmware for this board (needs the Pico SDK; the cartridge here is the boot/test cartridge, change it later):

   ```sh
   export PICO_SDK_PATH=/path/to/pico-sdk
   cmake -S hardware/rp2040 -B build-final -DPICO_BOARD=pico2 -DVLY_DISPLAY=parallel -DVLY_LCD=hx8357d \
         -DVLY_BOARD=final -DVLY_CART=build/boot.vlc
   cmake --build build-final
   ```

   The result is `build-final/vly1.uf2`. (This exact configuration builds clean with SDK 2.x; the reversed display bus is a lookup
   table in `main.c`, the pins are in `config.h` under `VLY_BOARD_FINAL`.)
2. Hold BOOT (push a pin through the small hole labelled BOOT on the back) and plug USB. A drive called `RP2350` should appear.
   Copy `vly1.uf2` onto it. The console restarts by itself.

Fail, no drive appears: check the 12 MHz crystal (Y1, about 12 MHz on XIN with a 10x probe), the 27 ohm USB resistors R7/R8 and the
data lines D+/D-, the boot flash (U2) and R10/R6 (QSPI chip select, BOOT button). Probe `QSPI_SS` low while BOOT is held.

## 3. Display and backlight

* LED+ test pad: the backlight boost makes about 18 to 19 V when the backlight is on. Measure with a meter (it is safe, a few mA).
  PWM from GP15 sets the brightness.
* Expected picture: the boot splash, sharp, no colour swap, right way up.

| Symptom | Likely cause |
|---|---|
| Backlight on, white screen, no image | the display bus or the strap pins; check that the FPC is fully seated and latched, then WR (GP10), RS (GP11), CS (GP12), RESET (GP13) with a scope or logic analyser |
| Image appears but the colours are garbage | the data bus order: the board wires the bus reversed on purpose, the firmware table handles it only if built with `-DVLY_BOARD=final` |
| Screen is dark, LED+ is 0 V | check R40 (10 ohm), D2, L3, U4 (TPS61165) and that BL_PWM (GP15) toggles |
| Nothing at all, even with the cable seated | the FPC's contact side: if the gold fingers face the wrong way the connector sees nothing. Check this on the panel before blaming the board |

## 4. Buttons

Each button pulls its pin to ground. With a game that echoes the buttons, or the test cartridge, press every one: UP, DOWN, LEFT,
RIGHT, SELECT, A, B, START. Feel: the nub of each cap rests 0.05 mm short of its switch (the proven relation from the carrier test);
if a switch clicks with a tiny press, or you cannot reach the click, adjust `board_z` in `enclosure/vly1-final.scad` and reprint the
caps (BUTTON-STACK-GUIDE.md explains the numbers).

## 5. Audio

The amplifier (PAM8302A) is enabled by GP24. Solder the two speaker wires to the pads next to the speaker ring (the rear shell has the
speaker ring in the right place). Play the test cartridge: you should hear the start-up jingle at a sensible level. If it is only hiss,
check R60 (1 kohm), C42..C44 and that AMP_SD is high.

## 6. Batteries and the power switch

1. Solder the two battery pins now (the holder is the only through-hole part).
2. Unplug USB. Insert two AA cells, slide the power switch to ON: the console should start. VSYS should be about 2.8 to 3.2 V with fresh
   cells, V33 stays 3.3 V.
3. Plug USB with the cells in: VSYS follows the USB supply (the cells are cut off by the ideal-diode MOSFET Q1). Unplug: the
   console keeps running on the cells.
4. The battery meter in the firmware reads BATT_SENSE (GP27, divider 1 M / 1 M). VBUS_SENSE (GP28) shows whether USB is present.

## 7. Cartridge

**Firmware status (honest version):** the cartridge code is written (`hardware/rp2040/cart_flash.h`, used by `main.c`) and compiles
against the real Pico SDK, but it has **never run on a board**. It does three things: probes the cartridge with the JEDEC ID (there is
no detect contact: no answer means no cartridge, and the console runs the game compiled into its own flash), reads the game and saves
through the QMI second chip select (GPIO0), and writes a cartridge from a UF2 you drag onto the console. Each part is guarded so that
a cartridge that does not answer is simply not used. This step proves it, in order, so that a failure points at one thing:

1. **Pads.** Insert a blank cartridge (console off) and check with the multimeter: a 3V3 pad about 3.3 V (probe a pogo), GND pads 0 V.
2. **Write a game** (needs only a computer). Pick a game that differs from the built-in one, so you can tell which one runs:

   ```
   node hardware/tools/vlyflash.mjs build/mygame.vlc --title "My game"      # makes build/mygame.uf2
   ```

   Console OFF, cartridge IN. Hold BOOT, plug in USB, and the RP2350 drive appears; drag the `.uf2` onto it. The console restarts and
   writes the cartridge: **amber** screen while it works (a few seconds), **green** when it is verified, **red** if anything failed.
   Then switch off and on. The payload erases itself after a good write, so this start is a normal one and the game runs **from the
   cartridge**. (START held at power-on skips the writer, the way out of a bad payload.)
3. **Read back.** The game runs and the music and graphics are right. If the screen shows the built-in game, the cartridge was not
   recognised: go to "If it is red or not seen" below.
4. **Save.** Use a game that saves (a high score). Trigger a save, switch off and on, and check that it is still there. The save lives
   in the top 4 KB of the cartridge, and the screen and sound pause for a fraction of a second once per save while the sector erases.
5. **Swap.** Switch off, change the cartridge, switch on. Never pull a cartridge out while the console is on: the game is read from it
   continuously and will freeze or garble.
6. **Mechanics.** The cartridge should click into the detent. All nine pogo springs should be compressed about 0.7 mm and leave a clean
   wipe mark on the pads. If a pin does not touch, the pad plane height in the shell file is the lever (`cart_zp`).

**If it is red or not seen.** Work down this list; the first two are the likely ones.

- *No answer to the JEDEC ID* (red straight away, or the built-in game runs): a pogo is not touching (step 6), or a solder joint on the
  cartridge board. To prove the chip from a debugger instead: set GPIO0 to `XIP_CS1`, send 0x9F in QMI direct mode with CS1 selected,
  and a W25Q16JV answers `EF 40 15`.
- *Bus speed:* the stub from the RP2350 to the cartridge is about 60 mm. Writing runs at clk_sys / 6 (`CART_DIRECT_DIV`) and reading
  at the same divider (`cart_pins`). If the ID is right but the write verifies badly or the game garbles, raise those dividers first.
- *Verify failed after a clean write:* the cartridge flash is write-protected or a quad line is shorted. The writer only uses single-bit
  SPI, so one bad data line is the usual cause: check SD0 and SD1 continuity first.

A later firmware step reads the game with quad reads for speed. That needs this step to pass on a real board first, so it is not
in this build.

## 8. What to send back

For a repeat of any step that failed: a photo of the area, the voltage you measured, and what the screen showed. The generator
(`make_main.py`, `build.py`) rebuilds the board from numbers, so a fix is a one-line change plus a re-run.
