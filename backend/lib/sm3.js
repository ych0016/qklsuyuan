'use strict';
/**
 * 国密 SM3 哈希算法 —— 纯 Node.js 实现（无第三方依赖）
 * 用于「海关报关单摘要」等需要符合国密要求的场景，与 SHA-256 并存形成双哈希。
 * 参考标准：GB/T 32905-2016
 */
const crypto = require('crypto');

const IV = [0x7380166f, 0x4914b2b9, 0x172442d7, 0xda8a0600, 0xa96f30bc, 0x163138aa, 0xe38dee4d, 0xb0fb0e4e];

const rotl = (x, n) => {
  n = ((n % 32) + 32) % 32;
  if (n === 0) return x >>> 0;
  return ((x << n) | (x >>> (32 - n))) >>> 0;
};

const P0 = (x) => (x ^ rotl(x, 9) ^ rotl(x, 17)) >>> 0;
const P1 = (x) => (x ^ rotl(x, 15) ^ rotl(x, 23)) >>> 0;

function FF(x, y, z, j) { return j <= 15 ? x ^ y ^ z : (x & y) | (x & z) | (y & z); }
function GG(x, y, z, j) { return j <= 15 ? x ^ y ^ z : (x & y) | (~x & z); }

function sm3(input) {
  const msg = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  const bitLen = msg.length * 8;
  const padLen = ((msg.length + 9 + 63) >> 6) << 6;
  const padded = Buffer.alloc(padLen);
  msg.copy(padded);
  padded[msg.length] = 0x80;
  padded.writeUInt32BE(Math.floor(bitLen / 0x100000000), padLen - 8);
  padded.writeUInt32BE(bitLen >>> 0, padLen - 4);

  let V = IV.slice();
  const W = new Array(68);
  const W1 = new Array(64);

  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = padded.readUInt32BE(off + i * 4);
    for (let j = 16; j < 68; j++) {
      W[j] = (P1((W[j - 16] ^ W[j - 9] ^ rotl(W[j - 3], 15)) >>> 0) ^ rotl(W[j - 13], 7) ^ W[j - 6]) >>> 0;
    }
    for (let j = 0; j < 64; j++) W1[j] = (W[j] ^ W[j + 4]) >>> 0;

    let A = V[0], B = V[1], C = V[2], D = V[3], E = V[4], F = V[5], G = V[6], H = V[7];
    for (let j = 0; j < 64; j++) {
      const T = j <= 15 ? 0x79cc4519 : 0x7a879d8a;
      const SS1 = rotl((rotl(A, 12) + E + rotl(T, j)) >>> 0, 7);
      const SS2 = (SS1 ^ rotl(A, 12)) >>> 0;
      const TT1 = (FF(A, B, C, j) + D + SS2 + W1[j]) >>> 0;
      const TT2 = (GG(E, F, G, j) + H + SS1 + W[j]) >>> 0;
      D = C; C = rotl(B, 9); B = A; A = TT1;
      H = G; G = rotl(F, 19); F = E; E = P0(TT2);
    }
    V = [
      (A ^ V[0]) >>> 0, (B ^ V[1]) >>> 0, (C ^ V[2]) >>> 0, (D ^ V[3]) >>> 0,
      (E ^ V[4]) >>> 0, (F ^ V[5]) >>> 0, (G ^ V[6]) >>> 0, (H ^ V[7]) >>> 0,
    ];
  }
  const out = Buffer.alloc(32);
  V.forEach((v, i) => out.writeUInt32BE(v, i * 4));
  return out.toString('hex');
}

/** 计算文件摘要（SHA-256 + SM3 双哈希） */
function fileDigest(buffer) {
  return {
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    sm3: sm3(buffer),
    size: buffer.length,
  };
}

module.exports = { sm3, fileDigest };
