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
