#!/usr/bin/env node
// vlyflash: put a game on a VLY-1 cartridge, with no programmer and no soldering.
//
//   node hardware/tools/vlyflash.mjs game.vlc [-o game.uf2] [--title "Game name"] [--family arm-s|absolute|data]
//   node hardware/tools/vlyflash.mjs --check game.uf2        (decode a UF2 made by this tool and verify it)
//   node hardware/tools/vlyflash.mjs game.vlc --image game.vlcart   (just the cartridge image, for a SPI programmer)
//
// How it works. The console cannot be told over USB to write the cartridge (the final board has no USB mass storage of its own);
// instead this tool makes a UF2 that holds ONLY a small "payload" at 0x10200000 in the console's own flash (past the firmware),
// and the firmware does the rest on the next start (hardware/rp2040/main.c, payload_run):
//
//   1. Insert an EMPTY cartridge (or one you want to overwrite) with the console switched off.
//   2. Hold BOOT and plug the console into the computer: the RP2350 drive appears.
//   3. Drag game.uf2 onto it. The console restarts, finds the payload, programs and verifies the cartridge.
//      The screen is amber while it works, green when done, red if anything failed.
//   4. Switch off, then on. The payload erases itself after a good write, so this start is a normal one: the game runs from the
//      cartridge. (START held at power-on skips the writer, a way out of a bad payload.)
//
// Cartridge image layout (hardware/rp2040/cart_flash.h):
//   0x0000  header sector, 4 KB: "VLYC", u16 version = 1, u16 flags = 0, u32 rom_len, u32 rom_crc32, char title[32], zeros
//   0x1000  the game (.vlc, starts with "VC"), at most 1 MB
// Payload in the console's flash (main.c payload_t): "VLYP", u32 len (image length), u32 crc32 (of the image), u32 reserved (0),
// then the image.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PAYLOAD_ADDR = 0x10200000;     // XIP_BASE + PAYLOAD_OFFSET (0x200000) in main.c
export const HEADER_BYTES = 0x1000;
export const ROM_MAX = 1024 * 1024;
export const FAMILIES = { 'arm-s': 0xe48bff59, absolute: 0xe48bff57, data: 0xe48bff58 };

const UF2_MAGIC0 = 0x0a324655, UF2_MAGIC1 = 0x9e5d5157, UF2_MAGIC_END = 0x0ab16f30;
const UF2_FAMILY_FLAG = 0x00002000;
const UF2_PAYLOAD = 256;

// zlib's CRC-32 (the same one cart_crc32 computes in the firmware)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function cartridgeImage(rom, title) {
  if (rom.length < 16) throw new Error('that is too small to be a cartridge');
  if (rom[0] !== 0x56 || rom[1] !== 0x43) throw new Error('not a .vlc cartridge (it must start with "VC")');
  if (rom.length > ROM_MAX) throw new Error(`the game is ${rom.length} bytes; a cartridge holds at most ${ROM_MAX} (1 MB)`);
  const img = Buffer.alloc(HEADER_BYTES + rom.length);            // header sector is zero-filled
  img.write('VLYC', 0, 'latin1');
  img.writeUInt16LE(1, 4);
  img.writeUInt16LE(0, 6);
  img.writeUInt32LE(rom.length, 8);
  img.writeUInt32LE(crc32(rom), 12);
  img.write(title.replace(/[^\x20-\x7e]/g, '?').slice(0, 31), 16, 'latin1');   // at most 31 characters + NUL
  Buffer.from(rom).copy(img, HEADER_BYTES);
  return img;
}

export function payload(image) {
  const h = Buffer.alloc(16);
  h.write('VLYP', 0, 'latin1');
  h.writeUInt32LE(image.length, 4);
  h.writeUInt32LE(crc32(image), 8);
  h.writeUInt32LE(0, 12);
  return Buffer.concat([h, image]);
}

// UF2: 512-byte blocks, 256 data bytes each, consecutive addresses. The data is padded with 0xFF to a whole 4 KB flash sector so
// that the boot ROM never has to merge a partial sector.
export function toUf2(data, address = PAYLOAD_ADDR, family = FAMILIES['arm-s']) {
  const padded = Buffer.alloc(Math.ceil(data.length / 4096) * 4096, 0xff);
  data.copy(padded);
  const n = padded.length / UF2_PAYLOAD;
  const out = Buffer.alloc(n * 512);
  for (let i = 0; i < n; i++) {
    const b = out.subarray(i * 512, (i + 1) * 512);
    b.writeUInt32LE(UF2_MAGIC0, 0);
    b.writeUInt32LE(UF2_MAGIC1, 4);
    b.writeUInt32LE(UF2_FAMILY_FLAG, 8);
    b.writeUInt32LE(address + i * UF2_PAYLOAD, 12);
    b.writeUInt32LE(UF2_PAYLOAD, 16);
    b.writeUInt32LE(i, 20);
    b.writeUInt32LE(n, 24);
    b.writeUInt32LE(family, 28);
    padded.copy(b, 32, i * UF2_PAYLOAD, (i + 1) * UF2_PAYLOAD);
    b.writeUInt32LE(UF2_MAGIC_END, 508);
  }
  return out;
}

// Decode a UF2 made by toUf2 and check everything the firmware will check. Returns { family, title, romLen, romCrc, ... }.
export function parseUf2(buf) {
  if (buf.length === 0 || buf.length % 512) throw new Error('not a UF2 (size is not a multiple of 512)');
  const n = buf.length / 512;
  let family = null;
  const data = Buffer.alloc(n * UF2_PAYLOAD);
  for (let i = 0; i < n; i++) {
    const b = buf.subarray(i * 512, (i + 1) * 512);
    if (b.readUInt32LE(0) !== UF2_MAGIC0 || b.readUInt32LE(4) !== UF2_MAGIC1 || b.readUInt32LE(508) !== UF2_MAGIC_END) throw new Error(`block ${i}: bad magic`);
    if (b.readUInt32LE(20) !== i || b.readUInt32LE(24) !== n) throw new Error(`block ${i}: block numbering is wrong`);
    if (b.readUInt32LE(16) !== UF2_PAYLOAD) throw new Error(`block ${i}: payload size is not 256`);
    if (b.readUInt32LE(12) !== PAYLOAD_ADDR + i * UF2_PAYLOAD) throw new Error(`block ${i}: address is not 0x${(PAYLOAD_ADDR + i * UF2_PAYLOAD).toString(16)}`);
    if (!(b.readUInt32LE(8) & UF2_FAMILY_FLAG)) throw new Error(`block ${i}: family flag missing`);
    const f = b.readUInt32LE(28);
    if (family !== null && f !== family) throw new Error(`block ${i}: family changes inside the file`);
    family = f;
    b.copy(data, i * UF2_PAYLOAD, 32, 32 + UF2_PAYLOAD);
  }
  if (data.toString('latin1', 0, 4) !== 'VLYP') throw new Error('the payload does not start with "VLYP"');
  const len = data.readUInt32LE(4), crc = data.readUInt32LE(8);
  if (len < HEADER_BYTES + 16 || len > HEADER_BYTES + ROM_MAX || 16 + len > data.length) throw new Error(`payload length ${len} is not valid`);
  const image = data.subarray(16, 16 + len);
  if (crc32(image) !== crc) throw new Error('payload CRC does not match its image');
  if (image.toString('latin1', 0, 4) !== 'VLYC' || image.readUInt16LE(4) !== 1) throw new Error('the cartridge header is not a version 1 VLYC header');
  const romLen = image.readUInt32LE(8), romCrc = image.readUInt32LE(12);
  if (HEADER_BYTES + romLen !== len) throw new Error('header rom_len does not agree with the payload length');
  const rom = image.subarray(HEADER_BYTES);
  if (crc32(rom) !== romCrc) throw new Error('game CRC does not match the header');
  if (rom[0] !== 0x56 || rom[1] !== 0x43) throw new Error('the game does not start with "VC"');
  const title = image.toString('latin1', 16, 48).replace(/\0.*$/s, '');
  const name = Object.keys(FAMILIES).find((k) => FAMILIES[k] === family) || '0x' + family.toString(16);
  return { family: name, title, romLen, romCrc, imageLen: len, blocks: n, rom: Buffer.from(rom) };
}

function usage() {
  console.error('usage: vlyflash.mjs game.vlc [-o game.uf2] [--title "Game name"] [--family arm-s|absolute|data] [--image out.vlcart]\n' +
                '       vlyflash.mjs --check game.uf2');
  process.exit(2);
}

function main(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o') args.out = argv[++i];
    else if (a === '--title') args.title = argv[++i];
    else if (a === '--family') args.family = argv[++i];
    else if (a === '--image') args.image = argv[++i];
    else if (a === '--check') args.check = true;
    else if (a === '-h' || a === '--help') usage();
    else if (a.startsWith('-')) { console.error(`unknown option ${a}`); usage(); }
    else args._.push(a);
  }
  if (args._.length !== 1) usage();
  const file = args._[0];
  try {
    if (args.check) {
      const info = parseUf2(fs.readFileSync(file));
      console.log(`${file}: OK. "${info.title}", game ${info.romLen} bytes (crc ${info.romCrc.toString(16).padStart(8, '0')}), ${info.blocks} UF2 blocks, family ${info.family}, payload at 0x${PAYLOAD_ADDR.toString(16)}`);
      return;
    }
    const family = FAMILIES[args.family || 'arm-s'];
    if (family === undefined) throw new Error(`unknown family "${args.family}" (arm-s, absolute or data)`);
    const rom = fs.readFileSync(file);
    const title = args.title ?? path.basename(file).replace(/\.[^.]+$/, '');
    const image = cartridgeImage(rom, title);
    if (args.image) { fs.writeFileSync(args.image, image); console.log(`wrote ${args.image} (${image.length} bytes: header sector + game; program at offset 0 of the cartridge flash)`); }
    const out = args.out || (args.image ? null : file.replace(/\.[^.]+$/, '') + '.uf2');
    if (out) {
      const uf2 = toUf2(payload(image), PAYLOAD_ADDR, family);
      fs.writeFileSync(out, uf2);
      parseUf2(uf2);                                                  // never hand over a file this tool would not accept itself
      console.log(`wrote ${out} (${uf2.length} bytes, "${title}", game ${rom.length} bytes, checked).`);
      console.log('Insert the cartridge with the console OFF. Hold BOOT, plug in USB, drag the file onto the RP2350 drive.');
      console.log('Amber screen = writing, green = done (switch off and on), red = failed (try again, or send me the colour and the cartridge).');
    }
  } catch (e) {
    console.error('vlyflash: ' + e.message);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
