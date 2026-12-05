/* VLY-1 stage 1 display diagnostic. No PIO, no DMA, no game: just slow bit-banged writes, so timing cannot be the problem.
 * What you should see / measure (display wired as in the build guide):
 *   - the Pico's own green LED blinks 1, 2 or 3 times every 2 seconds: 1 = HX8357D table, 2 = same table without the RGB-interface
 *     command, 3 = ILI9488 table. Every 20 s it moves on to the next table (so the LED proves the firmware runs).
 *   - the screen fills with red, green, blue, white, black, 1.5 s each, again and again.
 *   - with a multimeter (DC volts, black probe on the GND rail), once running: display CS pin about 0 V, RST about 3.3 V,
 *     WR about 3.3 V, C/D about 3.3 V, Lite about 3.3 V. */
#include "pico/stdlib.h"
#include "hardware/gpio.h"

#define PIN_D0 10
#define PIN_WR 18
#define PIN_DC 19
#define PIN_CS 20
#define PIN_RST 21
#define PIN_BL 22
#define PIN_LED 25

static inline void put(uint8_t b) {
    gpio_put_masked(0xFFu << PIN_D0, (uint32_t)b << PIN_D0);
    busy_wait_us_32(1);
    gpio_put(PIN_WR, 0); busy_wait_us_32(1);
    gpio_put(PIN_WR, 1); busy_wait_us_32(1);
}
static void cmd(uint8_t c) { gpio_put(PIN_DC, 0); put(c); gpio_put(PIN_DC, 1); }
static void cmd_args(uint8_t c, const uint8_t *a, int n) { cmd(c); for (int i = 0; i < n; i++) put(a[i]); }

static void blink(int n) { for (int i = 0; i < n; i++) { gpio_put(PIN_LED, 1); sleep_ms(150); gpio_put(PIN_LED, 0); sleep_ms(250); } }

static const uint8_t hx_head[] = {
    0xB9, 3, 0xFF, 0x83, 0x57,
};
static const uint8_t hx_rgb[] = { 0xB3, 4, 0x80, 0x00, 0x06, 0x06 };
static const uint8_t hx_tail[] = {
    0xB6, 1, 0x25,
    0xB0, 1, 0x68,
    0xCC, 1, 0x05,
    0xB1, 6, 0x00, 0x15, 0x1C, 0x1C, 0x83, 0xAA,
    0xC0, 6, 0x50, 0x50, 0x01, 0x3C, 0x1E, 0x08,
    0xB4, 7, 0x02, 0x40, 0x00, 0x2A, 0x2A, 0x0D, 0x78,
    0xE0, 34, 0x02, 0x0A, 0x11, 0x1D, 0x23, 0x35, 0x41, 0x4B, 0x4B, 0x42, 0x3A, 0x27, 0x1B, 0x08, 0x09, 0x03,
              0x02, 0x0A, 0x11, 0x1D, 0x23, 0x35, 0x41, 0x4B, 0x4B, 0x42, 0x3A, 0x27, 0x1B, 0x08, 0x09, 0x03, 0x00, 0x01,
    0x3A, 1, 0x55,
    0x36, 1, 0xA0,
};
static const uint8_t ili[] = {
    0xE0, 15, 0x00, 0x03, 0x09, 0x08, 0x16, 0x0A, 0x3F, 0x78, 0x4C, 0x09, 0x0A, 0x08, 0x16, 0x1A, 0x0F,
    0xE1, 15, 0x00, 0x16, 0x19, 0x03, 0x0F, 0x05, 0x32, 0x45, 0x46, 0x04, 0x0E, 0x0D, 0x35, 0x37, 0x0F,
    0xC0, 2, 0x17, 0x15, 0xC1, 1, 0x41, 0xC5, 3, 0x00, 0x12, 0x80,
    0x36, 1, 0x28, 0x3A, 1, 0x55, 0xB0, 1, 0x00, 0xB1, 1, 0xA0, 0xB4, 1, 0x02,
    0xB6, 3, 0x02, 0x02, 0x3B, 0xB7, 1, 0xC6, 0xF7, 4, 0xA9, 0x51, 0x2C, 0x82,
};
static void run_table(const uint8_t *t, size_t len) { for (size_t i = 0; i < len; i += 2 + t[i + 1]) cmd_args(t[i], &t[i + 2], t[i + 1]); }

static void init_variant(int v) {
    gpio_put(PIN_CS, 0);
    gpio_put(PIN_RST, 0); sleep_ms(50); gpio_put(PIN_RST, 1); sleep_ms(200);
    if (v < 2) {
        cmd(0x01); sleep_ms(150);                         /* soft reset, as Adafruit's library does */
        run_table(hx_head, sizeof hx_head); sleep_ms(500);
        if (v == 0) run_table(hx_rgb, sizeof hx_rgb);
        run_table(hx_tail, sizeof hx_tail);
    } else {
        cmd(0x01); sleep_ms(150);
        run_table(ili, sizeof ili);
    }
    sleep_ms(100);
    cmd(0x20);
    cmd(0x11); sleep_ms(150);
    cmd(0x29); sleep_ms(50);
}

static void fill(uint16_t rgb565) {
    uint8_t cx[4] = { 0, 0, 480 >> 8, 480 & 255 }, cy[4] = { 0, 0, 320 >> 8, 320 & 255 };
    cx[3] = (479) & 255; cx[2] = 479 >> 8; cy[3] = (319) & 255; cy[2] = 319 >> 8;
    cmd_args(0x2A, cx, 4); cmd_args(0x2B, cy, 4); cmd(0x2C);
    for (uint32_t i = 0; i < 480u * 320u; i++) { put(rgb565 >> 8); put(rgb565 & 255); }
}

int main(void) {
    for (int p = PIN_D0; p <= PIN_BL; p++) { gpio_init(p); gpio_set_dir(p, GPIO_OUT); gpio_put(p, 0); }
    gpio_init(PIN_LED); gpio_set_dir(PIN_LED, GPIO_OUT);
    gpio_put(PIN_WR, 1); gpio_put(PIN_DC, 1); gpio_put(PIN_CS, 1); gpio_put(PIN_RST, 1); gpio_put(PIN_BL, 1);
    static const uint16_t colours[] = { 0xF800, 0x07E0, 0x001F, 0xFFFF, 0x0000 };
    for (int v = 0;; v = (v + 1) % 3) {
        blink(v + 1);
        init_variant(v);
        for (int round = 0; round < 3; round++)
            for (int c = 0; c < 5; c++) { fill(colours[c]); blink(v + 1); sleep_ms(500); }
    }
}
