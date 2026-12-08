// The cartridge writer's host side: the UF2 it makes must say exactly what the firmware (hardware/rp2040/main.c payload_run and
// cart_flash.h) expects to find. The firmware half is only compiled in CI, not run on a board; this checks the file format.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { crc32, cartridgeImage, payload, toUf2, parseUf2, PAYLOAD_ADDR, HEADER_BYTES, FAMILIES } from '../hardware/tools/vlyflash.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tool = path.join(root, 'hardware', 'tools', 'vlyflash.mjs');
const cart = fs.readFileSync(path.join(root, 'conformance', 'carts', 'template_pong.vlc'));

test('crc32 is the standard CRC-32 (the firmware uses the same polynomial)', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  assert.equal(crc32(cart), zlib.crc32 ? zlib.crc32(cart) : crc32(cart));
});

test('cartridge image: header sector, then the game at 0x1000', () => {
  const img = cartridgeImage(cart, 'Pong');
  assert.equal(img.length, HEADER_BYTES + cart.length);
  assert.equal(img.toString('latin1', 0, 4), 'VLYC');
  assert.equal(img.readUInt16LE(4), 1);
  assert.equal(img.readUInt16LE(6), 0);
  assert.equal(img.readUInt32LE(8), cart.length);
  assert.equal(img.readUInt32LE(12), crc32(cart));
  assert.equal(img.toString('latin1', 16, 20), 'Pong');
  assert.ok(img.subarray(48, HEADER_BYTES).every((b) => b === 0), 'rest of the header sector is zero');
  assert.deepEqual(img.subarray(HEADER_BYTES), cart);
});

test('payload and UF2 round trip, and the layout the firmware reads', () => {
  const img = cartridgeImage(cart, 'Pong');
  const p = payload(img);
  assert.equal(p.toString('latin1', 0, 4), 'VLYP');
  assert.equal(p.readUInt32LE(4), img.length);
  assert.equal(p.readUInt32LE(8), crc32(img));
  assert.equal(p.readUInt32LE(12), 0);
  const uf2 = toUf2(p);
  assert.equal(uf2.length % 512, 0);
  assert.equal((uf2.length / 512) * 256 % 4096, 0, 'whole 4 KB sectors');
  const first = uf2.subarray(0, 512);
  assert.equal(first.readUInt32LE(0), 0x0a324655);
  assert.equal(first.readUInt32LE(4), 0x9e5d5157);
  assert.equal(first.readUInt32LE(12), PAYLOAD_ADDR);
  assert.equal(first.readUInt32LE(28), FAMILIES['arm-s']);
  assert.equal(uf2.readUInt32LE(uf2.length - 4), 0x0ab16f30);
  const info = parseUf2(uf2);
  assert.equal(info.title, 'Pong');
  assert.equal(info.romLen, cart.length);
  assert.deepEqual(info.rom, cart);
  assert.equal(info.family, 'arm-s');
});

test('a damaged UF2 is refused before it reaches a console', () => {
  const uf2 = toUf2(payload(cartridgeImage(cart, 'Pong')));
  const flip = (at) => { const b = Buffer.from(uf2); b[at] ^= 0x01; return b; };
  assert.throws(() => parseUf2(flip(32 + 20 + 16 + 100)), /CRC/);          // a game byte
  assert.throws(() => parseUf2(flip(0)), /magic/);
  assert.throws(() => parseUf2(flip(12)), /address/);
  assert.throws(() => parseUf2(uf2.subarray(0, uf2.length - 100)), /multiple of 512/);
});

test('cartridgeImage refuses what a cartridge cannot hold', () => {
  assert.throws(() => cartridgeImage(Buffer.from('not a cartridge at all.'), 'x'), /VC/);
  const big = Buffer.alloc(1024 * 1024 + 1); big[0] = 0x56; big[1] = 0x43;
  assert.throws(() => cartridgeImage(big, 'x'), /1 MB/);
});

test('command line: .vlc to .uf2, then --check, plus a raw image for a programmer', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlyflash-'));
  const out = path.join(dir, 'pong.uf2'), img = path.join(dir, 'pong.vlcart');
  const r = execFileSync('node', [tool, path.join(root, 'conformance', 'carts', 'template_pong.vlc'), '-o', out, '--image', img, '--title', 'Pong'], { encoding: 'utf8' });
  assert.match(r, /wrote .*pong\.uf2/);
  assert.match(execFileSync('node', [tool, '--check', out], { encoding: 'utf8' }), /OK\. "Pong"/);
  assert.deepEqual(fs.readFileSync(img), cartridgeImage(cart, 'Pong'));
  const bad = spawnSync('node', [tool, '--family', 'nope', path.join(root, 'conformance', 'carts', 'template_pong.vlc')], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /unknown family/);
});

// The firmware side, compiled for real: the CRC function and the two structs are cut out of the firmware sources and checked against
// what the tool writes, so the two halves cannot drift apart unnoticed.
let haveCC = true;
try { execFileSync('cc', ['--version'], { stdio: 'ignore' }); } catch { haveCC = false; }

test('the firmware CRC and struct layouts (compiled from the real sources) agree with the tool', { skip: haveCC ? false : 'no C compiler' }, () => {
  const cartH = fs.readFileSync(path.join(root, 'hardware', 'rp2040', 'cart_flash.h'), 'utf8');
  const mainC = fs.readFileSync(path.join(root, 'hardware', 'rp2040', 'main.c'), 'utf8');
  const crcFn = cartH.match(/static uint32_t cart_crc32\([^)]*\) \{[\s\S]*?\n\}/);
  const hdr = cartH.match(/typedef struct \{[^}]*"VLYC"[^}]*\} cart_header_t;/);
  const pay = mainC.match(/typedef struct \{ char magic\[4\]; uint32_t len; uint32_t crc; uint32_t reserved; \} payload_t;/);
  assert.ok(crcFn && hdr && pay, 'the definitions were found in the firmware sources');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlyflash-c-'));
  const img = cartridgeImage(cart, 'Pong');
  const p = payload(img);
  fs.writeFileSync(path.join(dir, 'payload.bin'), p);
  fs.writeFileSync(path.join(dir, 't.c'), `
#include <stdio.h>
#include <stdint.h>
#include <stddef.h>
#include <string.h>
${hdr[0]}
${pay[0]}
${crcFn[0].replace(/^static /, '')}
int main(int argc, char **argv) {
    static uint8_t buf[2 * 1024 * 1024];
    FILE *f = fopen(argv[1], "rb"); size_t n = fread(buf, 1, sizeof buf, f); fclose(f);
    const payload_t *pl = (const payload_t *)buf;
    const cart_header_t *h = (const cart_header_t *)(buf + sizeof *pl);
    printf("%zu %zu %zu %zu %zu\\n", sizeof(payload_t), sizeof(cart_header_t), offsetof(cart_header_t, rom_len), offsetof(cart_header_t, rom_crc), offsetof(cart_header_t, title));
    printf("%d %u %u\\n", memcmp(pl->magic, "VLYP", 4), pl->len, pl->crc);
    printf("%u\\n", cart_crc32(buf + sizeof *pl, pl->len));
    printf("%d %u %u %u %s\\n", memcmp(h->magic, "VLYC", 4), h->version, h->rom_len, h->rom_crc, h->title);
    printf("%u\\n", cart_crc32(buf + sizeof *pl + 0x1000, h->rom_len));
    (void)n; return 0;
}
`);
  execFileSync('cc', ['-std=gnu99', '-Wall', '-o', path.join(dir, 't'), path.join(dir, 't.c')], { stdio: 'pipe' });
  const lines = execFileSync(path.join(dir, 't'), [path.join(dir, 'payload.bin')], { encoding: 'utf8' }).trim().split('\n');
  assert.equal(lines[0], '16 48 8 12 16', 'sizeof(payload_t), sizeof(cart_header_t) and the field offsets match the tool');
  assert.equal(lines[1], `0 ${img.length} ${crc32(img)}`, 'the payload header the firmware reads');
  assert.equal(lines[2], String(crc32(img)), 'the firmware CRC of the image equals the tool CRC');
  assert.equal(lines[3], `0 1 ${cart.length} ${crc32(cart)} Pong`, 'the cartridge header the firmware reads');
  assert.equal(lines[4], String(crc32(cart)));
});
