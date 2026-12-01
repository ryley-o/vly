// The ROM image: the code (banks 0-1, from makebin), VLY-1's banked data in the same bank numbers, the converted tile blob, and a fixed header.
export const BANK = 16384;

export function stitch(code, banks, blobs, title) {
  const nums = [...banks.keys(), ...blobs.map((b) => b.bank)];
  const top = Math.max(1, ...nums) + 1 > Math.ceil(code.length / BANK) ? Math.max(1, ...nums) + 1 : Math.ceil(code.length / BANK);
  let total = 4; while (total < top) total *= 2;
  const rom = new Uint8Array(total * BANK).fill(0xff);
  rom.set(code.subarray(0, Math.min(code.length, total * BANK)));
  const put = (b, off, data, what) => {
    if (off + data.length > BANK) throw new Error(`${what}: bank ${b} overflows`);
    for (let i = 0; i < data.length; i++) if (rom[b * BANK + off + i] !== 0xff) throw new Error(`${what}: bank ${b} already holds code`);
    rom.set(data, b * BANK + off);
  };
  for (const [b, x] of banks) for (const c of x.chunks) put(b, c.off, c.data, `data ${c.name}`);
  for (const bl of blobs) put(bl.bank, bl.off || 0, bl.data, 'tiles');
  const codes = { 2: 0, 4: 1, 8: 2, 16: 3, 32: 4, 64: 5, 128: 6, 256: 7 };
  rom[0x147] = 0x1B; rom[0x148] = codes[total]; rom[0x149] = 2;
  const t = Buffer.from(String(title || 'GAME').toUpperCase().replace(/[^A-Z0-9 ]/g, ''), 'ascii').subarray(0, 15);
  rom.fill(0, 0x134, 0x143); rom.set(t, 0x134);
  let c = 0; for (let i = 0x134; i < 0x14D; i++) c = (c - rom[i] - 1) & 0xFF;
  rom[0x14D] = c; rom[0x14E] = rom[0x14F] = 0;
  let g = 0; for (let i = 0; i < rom.length; i++) g = (g + rom[i]) & 0xFFFF;
  rom[0x14E] = g >> 8; rom[0x14F] = g & 255;
  return rom;
}
