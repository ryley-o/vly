# Stage 1 firmware images (Raspberry Pi Pico 2)

Ready to flash: hold BOOTSEL, plug the USB cable in, drop the file on the drive that appears. Both images run the VLY-1 boot logo and then ECHO.

| File | Display controller | Use |
|---|---|---|
| `vly1-stage1-hx8357d.uf2` | HX8357D (Adafruit 3.5" breakout, ID 2050) | the one to try first |
| `vly1-stage1-ili9488-backup.uf2` | ILI9488 | only if the first one gives a white or garbled picture |

Pins are the ones in `rp2040/config.h` (data GP10-GP17, WR GP18, C/D GP19, CS GP20, RST GP21, backlight GP22, audio GP26, buttons GP2-GP9).
Built with Pico SDK 2.1.1, `-DPICO_BOARD=pico2 -DVLY_DISPLAY=parallel`, cartridge `echo` rev 7. **Verified on a real board, 5 Dec 2026** (owner's breadboard): `vly1-stage1-hx8357d.uf2` shows the right picture the right way up with correct colours, and one button responded. The picture cut out when the breadboard was moved (loose contacts; the carrier board fixes that). Not yet confirmed: all eight buttons, sound, battery run time, speed over a long session.

| `vly1-diag-display.uf2` | HX8357D and ILI9488 | display diagnostic (source `rp2040/diag/diag.c`): slow bit-banged writes, fills the screen with solid colours, the Pico's LED blinks 1/2/3 times for the init table in use |
