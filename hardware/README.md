# VLY-1 hardware

| Path | What |
|---|---|
| `hal.h`, `device.h`, `device.c` | the hardware abstraction layer and the portable device loop (buttons, scanline streaming, audio, saves) |
| `host/test_host.c` | the host test: real cartridges through a stub HAL, compared frame by frame with the reference renderer |
| `rp2040/` | firmware: RP2040 (ST7789 display, stage 1) and RP2350 (`-DVLY_BOARD=final`, the final board: 8-bit parallel display on PIO, cartridge), 8 buttons, PWM audio, flash save data, CMake build |
| `rp2040/mock/` | stand-in Pico SDK headers used only to type-check the firmware on a normal computer |
| `tools/vlc2c.js` | turns a `.vlc` cartridge into a C header that stays in flash |
| `bom.csv`, `cost.mjs` | bill of materials with prototype and 1,000-unit prices and how sure each is; `node hardware/cost.mjs` totals it |
| `build-guide.html` | source of the stage 1 build guide (solder, wire, test, print); the PDF is `docs/vly1-stage1-build-guide.pdf` in the product repository |
| `firmware/` | ready-to-flash `.uf2` images for the stage 1 breadboard (HX8357D display; a backup for ILI9488) |
| `enclosure/` | printable prototype shell for a Bambu A1 mini (OpenSCAD): shells, cartridge, buttons, and `fit-test.scad`, a flat plate that checks the real parts before the shell is printed |
| `FINAL-DESIGN.md` | **the final handheld**: what it is, the pin map, the mechanics, the parts, the cartridge system, the risks and what to check before ordering |
| `pcb/main/`, `pcb/cartridge/` | the final main board and the cartridge board: generators, routed boards, factory files, `BRINGUP.md` (first-board steps) |
| `pcb/carrier/` | the stage 1B carrier board (already ordered) |
| `enclosure/vly1-final.scad` | the final shell (front, rear, door, caps, cartridge shell) with collision tests: `make -C hardware/enclosure final` |
| `rp2040/cart_flash.h`, `tools/vlyflash.mjs` | the cartridge driver (probe, read, write, save) and the host tool that makes the UF2 which writes a game to a cartridge |

```sh
make -C hardware test            # device loop vs the reference renderer, on this computer
make -C hardware check-rp2040    # type-check the RP2040 firmware against the stand-in SDK headers
```

The full story, with pinout, display options, power and enclosure, is in [docs/hardware.md](../docs/hardware.md).
The stage 1 firmware has run on a real board (HX8357D display, 5 Dec 2026): picture and one button confirmed. The final board's firmware (including all the cartridge code) compiles against the real Pico SDK but has not run on hardware yet.
