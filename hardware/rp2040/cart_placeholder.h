/* Placeholder so the firmware type-checks without a cartridge. It is only used by `make check-rp2040` (-DVLY_CART_PLACEHOLDER).
 * The real firmware build writes cart.h into the build folder from -DVLY_CART=game.vlc; keep no file called cart.h in this folder,
 * because a quoted include looks next to the source file first and would hide the generated one. */
#include <stdint.h>
static const uint8_t cart_data[16] __attribute__((aligned(4))) = { 0x56, 0x43, 1, 0 };
static const uint32_t cart_size = sizeof cart_data;
