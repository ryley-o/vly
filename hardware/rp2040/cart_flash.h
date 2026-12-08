/* The VLY-1 cartridge on the RP2350: a W25Q16JV-class SPI flash on the QMI's second chip select.
 *
 * STATUS: written against the RP2350 datasheet and the Pico SDK 2.x sources, compiles with the real SDK, NOT YET RUN ON A BOARD.
 * Everything here is guarded so that a cartridge that does not answer simply is not used: the console then runs the game that is
 * compiled into the boot flash. See hardware/pcb/main/BRINGUP.md section 7 for how to prove it on the first board.
 *
 * Hardware (hardware/pcb/main): GPIO0 = XIP_CS1n goes to the cartridge CS through a 33 ohm resistor; SCLK and SD0..SD3 are the boot
 * flash's lines (the QSPI bus), also through 33 ohm resistors. The cartridge is read through the memory window of QMI memory 1,
 * which starts at 0x11000000. After reset that window does a plain serial 03h read at clk_sys / 4 (the datasheet's reset values of
 * QMI_M1_RCMD, RFMT and TIMING), so reading needs no setup beyond selecting the pin function and a safe clock divider.
 * Reads are slower than the quad reads of the boot flash (a later optimisation, needs the first board).
 *
 * Cartridge flash layout (2 MB):
 *   0x000000  header sector (4 KB): "VLYC", u16 version (1), u16 flags (0), u32 rom_len, u32 rom_crc32, char title[32], zeros
 *   0x001000  the game image (a .vlc, starts with "VC"), at most 1 MB
 *   top 4 KB  the save sector: "VLYS" + 1,024 bytes (same format as the boot flash save)
 *
 * Writing uses QMI direct mode (plain SPI commands: 06h write enable, 20h sector erase, 02h page program, 05h status, 9Fh id).
 * While direct mode is on, NO instruction or data may be fetched from either flash window, so every function that touches it is
 * __no_inline_not_in_flash_func (lives in RAM) and runs with interrupts off. Erase takes up to a few hundred ms: the screen and
 * sound stall for that long, once per save.
 */
#ifndef VLY_CART_FLASH_H
#define VLY_CART_FLASH_H

#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>
#include <string.h>
#include "pico/stdlib.h"
#include "hardware/gpio.h"
#include "hardware/sync.h"
#include "hardware/structs/qmi.h"
#include "hardware/regs/qmi.h"
#include "hardware/xip_cache.h"

#define CART_WINDOW_BASE   0x11000000u
#define CART_HEADER_BYTES  0x1000u
#define CART_ROM_OFFSET    0x1000u
#define CART_ROM_MAX       (1024u * 1024u)
#define CART_SECTOR        4096u
#define CART_PAGE          256u
#define CART_DIRECT_DIV    6u          /* direct-mode SCLK = clk_sys / 6 (200 MHz: 33 MHz, inside every command's rating) */

typedef struct {
    uint8_t  magic[4];                 /* "VLYC" */
    uint16_t version;
    uint16_t flags;
    uint32_t rom_len;
    uint32_t rom_crc;
    char     title[32];
} cart_header_t;

typedef struct {
    bool          present;             /* a known flash answered and the header is valid */
    uint32_t      flash_bytes;         /* from the JEDEC id (2^id[2]) */
    uint32_t      rom_len;
    const uint8_t *rom;                /* in the XIP window */
    uint32_t      save_offset;         /* start of the save sector */
} cart_info_t;

/* ---- direct mode (all in RAM) ------------------------------------------------------------------------------------------ */
static void __no_inline_not_in_flash_func(cart_direct_on)(void) {
    qmi_hw->direct_csr = (CART_DIRECT_DIV << QMI_DIRECT_CSR_CLKDIV_LSB) | QMI_DIRECT_CSR_EN_BITS;
    while (qmi_hw->direct_csr & QMI_DIRECT_CSR_BUSY_BITS) { }
}
static void __no_inline_not_in_flash_func(cart_direct_off)(void) {
    while (qmi_hw->direct_csr & QMI_DIRECT_CSR_BUSY_BITS) { }
    qmi_hw->direct_csr &= ~(QMI_DIRECT_CSR_ASSERT_CS1N_BITS | QMI_DIRECT_CSR_EN_BITS);
}
/* one chip-select frame on CS1: send n bytes from tx (may be NULL = zeros), capture n bytes into rx (may be NULL) */
static void __no_inline_not_in_flash_func(cart_xfer)(const uint8_t *tx, uint8_t *rx, size_t n) {
    qmi_hw->direct_csr |= QMI_DIRECT_CSR_ASSERT_CS1N_BITS;
    size_t t = 0, r = 0;
    while (t < n || r < n) {
        uint32_t f = qmi_hw->direct_csr;
        if (t < n && !(f & QMI_DIRECT_CSR_TXFULL_BITS)) { qmi_hw->direct_tx = tx ? tx[t] : 0; t++; }
        if (r < n && !(f & QMI_DIRECT_CSR_RXEMPTY_BITS)) { uint8_t b = (uint8_t)qmi_hw->direct_rx; if (rx) rx[r] = b; r++; }
    }
    while (qmi_hw->direct_csr & QMI_DIRECT_CSR_BUSY_BITS) { }
    qmi_hw->direct_csr &= ~QMI_DIRECT_CSR_ASSERT_CS1N_BITS;
}
static void __no_inline_not_in_flash_func(cart_cmd1)(uint8_t c) { cart_xfer(&c, NULL, 1); }
static bool __no_inline_not_in_flash_func(cart_wait_ready)(void) {
    for (uint32_t spin = 0; spin < 80000000u; spin++) {      /* ~ a few seconds at 200 MHz: far longer than any erase */
        uint8_t tx[2] = { 0x05, 0 }, rx[2];
        cart_xfer(tx, rx, 2);
        if (!(rx[1] & 1)) return true;                        /* WIP bit clear */
    }
    return false;
}
static bool __no_inline_not_in_flash_func(cart_erase_sector)(uint32_t addr) {
    cart_cmd1(0x06);                                          /* write enable */
    uint8_t tx[4] = { 0x20, (uint8_t)(addr >> 16), (uint8_t)(addr >> 8), (uint8_t)addr };
    cart_xfer(tx, NULL, 4);
    return cart_wait_ready();
}
static bool __no_inline_not_in_flash_func(cart_program_page)(uint32_t addr, const uint8_t *data) {
    cart_cmd1(0x06);
    qmi_hw->direct_csr |= QMI_DIRECT_CSR_ASSERT_CS1N_BITS;    /* one frame: 02h, address, 256 bytes */
    uint8_t hdr[4] = { 0x02, (uint8_t)(addr >> 16), (uint8_t)(addr >> 8), (uint8_t)addr };
    size_t total = 4 + CART_PAGE, t = 0, r = 0;
    while (t < total || r < total) {
        uint32_t f = qmi_hw->direct_csr;
        if (t < total && !(f & QMI_DIRECT_CSR_TXFULL_BITS)) { qmi_hw->direct_tx = t < 4 ? hdr[t] : data[t - 4]; t++; }
        if (r < total && !(f & QMI_DIRECT_CSR_RXEMPTY_BITS)) { (void)qmi_hw->direct_rx; r++; }
    }
    while (qmi_hw->direct_csr & QMI_DIRECT_CSR_BUSY_BITS) { }
    qmi_hw->direct_csr &= ~QMI_DIRECT_CSR_ASSERT_CS1N_BITS;
    return cart_wait_ready();
}
/* JEDEC id: raw 4-byte answer (the caller disables interrupts around it) */
static void __no_inline_not_in_flash_func(cart_jedec_ram)(uint8_t *rx4) {
    uint8_t tx[4] = { 0x9F, 0, 0, 0 };
    cart_direct_on();
    cart_cmd1(0xAB);                                          /* release from power-down, harmless otherwise */
    cart_xfer(tx, rx4, 4);
    cart_direct_off();
}
/* erase `sectors` sectors from addr (interrupts off, direct mode on for the duration) */
static bool __no_inline_not_in_flash_func(cart_erase_ram)(uint32_t addr, uint32_t sectors) {
    bool ok = true;
    cart_direct_on();
    for (uint32_t s = 0; ok && s < sectors; s++) ok = cart_erase_sector(addr + s * CART_SECTOR);
    cart_direct_off();
    return ok;
}
/* program one 256-byte page from RAM */
static bool __no_inline_not_in_flash_func(cart_page_ram)(uint32_t addr, const uint8_t *page) {
    cart_direct_on();
    bool ok = cart_program_page(addr, page);
    cart_direct_off();
    return ok;
}

/* ---- public ------------------------------------------------------------------------------------------------------------ */
static void cart_pins(uint pin) {
    gpio_set_function(pin, GPIO_FUNC_XIP_CS1);
    gpio_pull_up(pin);
    /* the reset values give a 03h serial read at clk_sys / 4; slow it down for the long stub (the datasheet allows 50 MHz for 03h) */
    qmi_hw->m[1].timing = (1u << QMI_M1_TIMING_COOLDOWN_LSB) | (1u << QMI_M1_TIMING_RXDELAY_LSB) | (6u << QMI_M1_TIMING_CLKDIV_LSB);
    qmi_hw->m[1].rfmt = QMI_M1_RFMT_PREFIX_LEN_VALUE_8 << QMI_M1_RFMT_PREFIX_LEN_LSB;   /* 8-bit command, serial everything */
    qmi_hw->m[1].rcmd = 0x03;
}

static uint32_t cart_crc32(const uint8_t *p, size_t n) {
    uint32_t c = 0xFFFFFFFFu;
    for (size_t i = 0; i < n; i++) {
        c ^= p[i];
        for (int k = 0; k < 8; k++) c = (c >> 1) ^ (0xEDB88320u & (uint32_t)-(int32_t)(c & 1));
    }
    return ~c;
}

/* Chip probe only: the JEDEC id answers (a blank or unknown cartridge is fine here: this is what the writer needs). */
static bool cart_chip(cart_info_t *info, uint pin) {
    memset(info, 0, sizeof *info);
    cart_pins(pin);
    uint8_t rx[4] = { 0, 0, 0, 0 };
    uint32_t ints = save_and_disable_interrupts();
    cart_jedec_ram(rx);
    restore_interrupts(ints);
    uint32_t id = ((uint32_t)rx[1] << 16) | ((uint32_t)rx[2] << 8) | rx[3];
    if (id == 0 || id == 0xFFFFFFu) return false;            /* nothing drives the bus */
    if ((id >> 16) != 0xEF) return false;                    /* Winbond only (what the cartridge board is designed for) */
    uint32_t cap = id & 0xFF;
    if (cap < 0x14 || cap > 0x18) return false;              /* 1 to 16 MB */
    info->flash_bytes = 1u << cap;
    info->save_offset = info->flash_bytes - CART_SECTOR;
    return true;
}

/* Probe: the chip, then the header. Fills info and returns info->present. */
static bool cart_open(cart_info_t *info, uint pin) {
    if (!cart_chip(info, pin)) return false;
    xip_cache_invalidate_all();
    const cart_header_t *h = (const cart_header_t *)CART_WINDOW_BASE;
    if (memcmp(h->magic, "VLYC", 4) != 0 || h->version != 1) return false;
    if (h->rom_len < 16 || h->rom_len > CART_ROM_MAX) return false;
    info->rom = (const uint8_t *)(CART_WINDOW_BASE + CART_ROM_OFFSET);
    if (info->rom[0] != 'V' || info->rom[1] != 'C') return false;   /* the game image's own magic */
    info->rom_len = h->rom_len;
    info->present = true;
    return true;
}

/* Erase `len` bytes (rounded up to sectors) from `offset`, then program `data` (which may live in flash: it is copied to RAM a
 * page at a time BEFORE direct mode starts, because no flash may be read while it is on); verify through the window. */
static bool cart_write(const cart_info_t *info, uint32_t offset, const uint8_t *data, uint32_t len) {
    if ((offset & (CART_SECTOR - 1)) || offset + len > info->flash_bytes) return false;
    static uint8_t page[CART_PAGE];                           /* RAM (.bss) */
    uint32_t sectors = (len + CART_SECTOR - 1) / CART_SECTOR;
    bool ok;
    for (uint32_t s = 0; s < sectors; s++) {
        uint32_t ints = save_and_disable_interrupts();
        ok = cart_erase_ram(offset + s * CART_SECTOR, 1);
        restore_interrupts(ints);
        if (!ok) return false;
    }
    for (uint32_t p = 0; p < len; p += CART_PAGE) {
        uint32_t n = len - p < CART_PAGE ? len - p : CART_PAGE;
        for (uint32_t i = 0; i < CART_PAGE; i++) page[i] = i < n ? data[p + i] : 0xFF;
        uint32_t ints = save_and_disable_interrupts();
        ok = cart_page_ram(offset + p, page);
        restore_interrupts(ints);
        if (!ok) return false;
    }
    xip_cache_invalidate_all();
    return memcmp((const void *)(CART_WINDOW_BASE + offset), data, len) == 0;
}

/* save sector: "VLYS" + 1,024 bytes, as in the boot flash */
static int cart_save_load(const cart_info_t *info, uint8_t *buf, size_t n) {
    const uint8_t *p = (const uint8_t *)(CART_WINDOW_BASE + info->save_offset);
    if (memcmp(p, "VLYS", 4) != 0) return 0;
    memcpy(buf, p + 4, n);
    return 1;
}
static void cart_save_store(const cart_info_t *info, const uint8_t *buf, size_t n) {
    static uint8_t blob[CART_PAGE * 5];
    memset(blob, 0xFF, sizeof blob);
    memcpy(blob, "VLYS", 4);
    memcpy(blob + 4, buf, n);
    (void)cart_write(info, info->save_offset, blob, sizeof blob);   /* a few hundred ms at worst: the frame stalls once per save */
}

#endif
