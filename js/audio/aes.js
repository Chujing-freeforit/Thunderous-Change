/* 最小化的 AES-128 解密（ECB 分块，PKCS#7 由调用方处理）
   只做解密：.ncm 的 key 区与 meta 区都是 AES-128-ECB 加密的。
   用法：AES128.decryptBlocks(bytes, keyBytes16) -> Uint8Array（长度为 16 的倍数） */
(function (global) {
  'use strict';

  // 用 GF(2^8) 求逆 + 仿射变换生成 S 盒，再反推逆 S 盒（避免手写 256 字节表出错）
  var SBOX = new Uint8Array(256);
  var INV_SBOX = new Uint8Array(256);
  (function () {
    function gf(a, b) {
      var r = 0;
      for (var i = 0; i < 8; i++) {
        if (b & 1) r ^= a;
        var hi = a & 0x80;
        a = (a << 1) & 0xff;
        if (hi) a ^= 0x1b;
        b >>= 1;
      }
      return r & 0xff;
    }
    function gpow(a, n) {
      var r = 1;
      while (n) {
        if (n & 1) r = gf(r, a);
        a = gf(a, a);
        n >>= 1;
      }
      return r;
    }
    function rotl(x, s) { return ((x << s) | (x >>> (8 - s))) & 0xff; }
    for (var b = 0; b < 256; b++) {
      var inv = b === 0 ? 0 : gpow(b, 254);
      SBOX[b] = (inv ^ rotl(inv, 1) ^ rotl(inv, 2) ^ rotl(inv, 3) ^ rotl(inv, 4) ^ 0x63) & 0xff;
    }
    for (var i = 0; i < 256; i++) INV_SBOX[SBOX[i]] = i;
  })();

  var RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

  function expandKey(key) {
    if (key.length !== 16) throw new Error('AES-128 需要 16 字节密钥');
    var w = new Uint8Array(176);
    w.set(key);
    for (var i = 16, r = 0; i < 176; i += 4) {
      var t0 = w[i - 4], t1 = w[i - 3], t2 = w[i - 2], t3 = w[i - 1];
      if (i % 16 === 0) {
        var tmp = t0;
        t0 = SBOX[t1] ^ RCON[r++];
        t1 = SBOX[t2];
        t2 = SBOX[t3];
        t3 = SBOX[tmp];
      }
      w[i] = w[i - 16] ^ t0;
      w[i + 1] = w[i - 15] ^ t1;
      w[i + 2] = w[i - 14] ^ t2;
      w[i + 3] = w[i - 13] ^ t3;
    }
    return w;
  }

  function xtime(b) { return ((b << 1) ^ ((b & 0x80) ? 0x1b : 0)) & 0xff; }
  function mul(a, b) {
    var r = 0;
    while (b) {
      if (b & 1) r ^= a;
      a = xtime(a);
      b >>= 1;
    }
    return r & 0xff;
  }

  // state 下标 = 列*4 + 行
  function addRoundKey(s, w, round) {
    var off = round * 16;
    for (var i = 0; i < 16; i++) s[i] ^= w[off + i];
  }

  function invSubBytes(s) { for (var i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]]; }

  function invShiftRows(s) {
    // 第 r 行循环右移 r 个字节（state 下标 = 列*4 + 行）
    var t = new Uint8Array(s);
    for (var r = 1; r < 4; r++) {
      for (var c = 0; c < 4; c++) {
        s[c * 4 + r] = t[((c - r + 4) % 4) * 4 + r];
      }
    }
  }

  function invMixColumns(s) {
    for (var c = 0; c < 4; c++) {
      var i = c * 4;
      var a0 = s[i], a1 = s[i + 1], a2 = s[i + 2], a3 = s[i + 3];
      s[i] = mul(a0, 14) ^ mul(a1, 11) ^ mul(a2, 13) ^ mul(a3, 9);
      s[i + 1] = mul(a0, 9) ^ mul(a1, 14) ^ mul(a2, 11) ^ mul(a3, 13);
      s[i + 2] = mul(a0, 13) ^ mul(a1, 9) ^ mul(a2, 14) ^ mul(a3, 11);
      s[i + 3] = mul(a0, 11) ^ mul(a1, 13) ^ mul(a2, 9) ^ mul(a3, 14);
    }
  }

  function decryptBlock(input, w) {
    var s = new Uint8Array(input.subarray(0, 16));
    addRoundKey(s, w, 10);
    for (var round = 9; round >= 1; round--) {
      invShiftRows(s);
      invSubBytes(s);
      addRoundKey(s, w, round);
      invMixColumns(s);
    }
    invShiftRows(s);
    invSubBytes(s);
    addRoundKey(s, w, 0);
    return s;
  }

  function decryptBlocks(bytes, key) {
    if (bytes.length % 16 !== 0) throw new Error('AES 密文长度必须是 16 的倍数');
    var w = expandKey(key);
    var out = new Uint8Array(bytes.length);
    for (var off = 0; off < bytes.length; off += 16) {
      out.set(decryptBlock(bytes.subarray(off, off + 16), w), off);
    }
    return out;
  }

  function stripPkcs7(bytes) {
    if (!bytes.length) return bytes;
    var n = bytes[bytes.length - 1];
    if (n > 0 && n <= 16 && n <= bytes.length) return bytes.subarray(0, bytes.length - n);
    return bytes;
  }

  global.AES128 = { decryptBlocks: decryptBlocks, stripPkcs7: stripPkcs7 };
})(typeof window !== 'undefined' ? window : globalThis);
