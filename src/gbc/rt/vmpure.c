// vmpure.c: the arithmetic of the VLY language that C does not give (exactly VLY-1's), in bank 0: no calls into the runtime, so it needs no bank gate. Each function is compiled in only if the program uses it (VM_*).
#include "vgbvm.h"
// ---- numbers (exactly VLY-1's)
#ifdef VM_DIVK
unsigned vm_da; unsigned char vm_dk, vm_dr;
extern unsigned vm_divk(void);
unsigned vm_udivq(unsigned a, unsigned char k) { vm_da = a; vm_dk = k; return vm_divk(); }
unsigned vm_umodq(unsigned a, unsigned char k) { vm_da = a; vm_dk = k; vm_divk(); return vm_dr; }
#endif
#ifdef VM_RND
static u32 prng = 0x9e3779b9ul;
int vm_rnd(void) { u32 x = prng; x ^= x << 13; x ^= x >> 17; x ^= x << 5; prng = x; return (int)(x >> 16); }
int vm_srand(int hi, int lo) { u32 s = ((u32)(u16)hi << 16) | (u16)lo; prng = s == 0 ? 0x9e3779b9ul : s; return 0; }
#endif
#ifdef VM_FMUL
int vm_fmul(int a, int b) { return (int)(((i32)a * (i32)b) >> 8); }
#endif
#ifdef VM_UDIV
int vm_udiv(int a, int b) { return (u16)b == 0 ? -1 : (int)((u16)a / (u16)b); }
int vm_umod(int a, int b) { return (u16)b == 0 ? a : (int)((u16)a % (u16)b); }
#endif
#ifdef VM_SDIV
int vm_sdiv(int a, int b) { if (b == 0) return -1; if (b == -1) return (int)(0u - (u16)a); return a / b; }
int vm_smod(int a, int b) { if (b == 0) return a; if (b == -1) return 0; return a % b; }
#endif
#ifdef VM_SHIFT
int vm_shl(int a, int b) { return (int)((u16)a << (b & 15)); }
int vm_sar(int a, int b) { return a >> (b & 15); }
int vm_shr(int a, int b) { return (int)((u16)a >> (b & 15)); }
#endif

// ---- line marks inside the frame (vm_prof[0..2]: lines since VBlank at the start of f_frame, after it, after vm_frame_end) for `vly build --target gbc` with config.prof
extern volatile u8 vgb_v0;
u16 vm_prof[4];
u16 vm_lines_now(void) { u8 l = rLY; return (u16)(u8)(vbl_count - vgb_v0) * 154 + (l >= 144 ? l - 144 : l + 10); }
