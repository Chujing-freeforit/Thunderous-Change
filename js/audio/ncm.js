/* .ncm 解密（纯 JS，浏览器内完成，不联网）
   结构：CTENFDAM 头 | 2 字节 | key 长度 + AES 加密的 RC4 密钥 | meta 长度 + AES 加密的 JSON |
         9 字节 | 封面长度 + 封面 | 逐字节异或加密的音频
   音频密钥：AES-128-ECB 解出后用 RC4 KSA 生成 keybox，再按 256 字节循环异或。 */
(function (global) {
  'use strict';

  var KEY = [0x68, 0x7A, 0x48, 0x52, 0x41, 0x6D, 0x73, 0x6F, 0x35, 0x6B, 0x49, 0x6E, 0x62, 0x61, 0x78, 0x57];
  var META_KEY = [0x23, 0x31, 0x34, 0x6C, 0x6A, 0x6B, 0x5F, 0x21, 0x5C, 0x5D, 0x26, 0x30, 0x55, 0x3C, 0x27, 0x28];

  function latin(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i += 0x4000) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x4000));
    }
    return s;
  }

  function u32(b, off) {
    if (off + 4 > b.length) throw new Error('文件不完整（读取长度字段越界）');
    return ((b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0);
  }

  function ksa(key) {
    var box = new Uint8Array(256);
    for (var i = 0; i < 256; i++) box[i] = i;
    var j = 0;
    for (var i2 = 0; i2 < 256; i2++) {
      j = (j + box[i2] + key[i2 % key.length]) & 0xff;
      var t = box[i2]; box[i2] = box[j]; box[j] = t;
    }
    return box;
  }

  function sniffFormat(audio) {
    if (audio.length > 4 && audio[0] === 0x66 && audio[1] === 0x4c && audio[2] === 0x61 && audio[3] === 0x43) return 'flac';
    if (audio.length > 3 && audio[0] === 0x49 && audio[1] === 0x44 && audio[2] === 0x33) return 'mp3';
    if (audio.length > 1 && audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0) return 'mp3';
    if (audio.length > 4 && audio[0] === 0x4f && audio[1] === 0x67 && audio[2] === 0x67 && audio[3] === 0x53) return 'ogg';
    return '';
  }

  function sniffImage(bytes) {
    if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    if (bytes.length > 3 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
    return '';
  }

  async function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }

  /* bytes: Uint8Array；返回 { format, audio, meta, cover, warnings } */
  async function decryptBytes(bytes, hooks) {
    hooks = hooks || {};
    var report = hooks.onProgress || function () {};
    var warnings = [];

    if (bytes.length < 16) throw new Error('文件太小，不是有效的 .ncm');
    var magic = latin(bytes.subarray(0, 8));
    if (magic !== 'CTENFDAM') throw new Error('不是 .ncm 文件（缺少 CTENFDAM 文件头）');

    report(0.03, '读取密钥');
    var off = 8 + 2;
    var keyLen = u32(bytes, off); off += 4;
    if (keyLen <= 0 || keyLen > 1024 || off + keyLen > bytes.length) throw new Error('密钥区长度异常，文件可能损坏');
    var keyData = new Uint8Array(bytes.subarray(off, off + keyLen));
    off += keyLen;
    for (var i = 0; i < keyData.length; i++) keyData[i] ^= 0x64;

    var keyPlain = global.AES128.stripPkcs7(global.AES128.decryptBlocks(keyData, new Uint8Array(KEY)));
    if (keyPlain.length <= 17) throw new Error('密钥区解密失败（长度异常），可能不是标准 .ncm');
    var rc4key = keyPlain.subarray(17);

    report(0.1, '读取元数据');
    var metaLen = u32(bytes, off); off += 4;
    if (off + metaLen > bytes.length) throw new Error('元数据区越界，文件可能损坏');
    var meta = null;
    if (metaLen > 0) {
      var metaRaw = new Uint8Array(bytes.subarray(off, off + metaLen));
      off += metaLen;
      try {
        for (var m = 0; m < metaRaw.length; m++) metaRaw[m] ^= 0x63;
        var b64 = latin(metaRaw).replace(/^163 key\(Don't modify\):/, '');
        var plain = global.AES128.stripPkcs7(
          global.AES128.decryptBlocks(base64ToBytes(b64), new Uint8Array(META_KEY))
        );
        var json = new TextDecoder('utf-8').decode(plain).replace(/^music:/, '');
        meta = JSON.parse(json);
      } catch (e) {
        warnings.push('元数据解析失败（不影响音频解密）');
        meta = null;
      }
    }

    report(0.15, '读取封面');
    off += 9; // CRC32(4) + 5 字节保留字段
    var cover = null;
    if (off + 4 <= bytes.length) {
      var coverLen = u32(bytes, off); off += 4;
      if (coverLen > 0 && off + coverLen <= bytes.length) {
        var coverBytes = bytes.subarray(off, off + coverLen);
        var mime = sniffImage(coverBytes);
        if (mime) cover = { bytes: coverBytes, mime: mime };
        off += coverLen;
      }
    }
    if (off >= bytes.length) throw new Error('音频区为空，文件可能损坏');

    report(0.2, '解密音频');
    var box = ksa(rc4key);
    var audio = new Uint8Array(bytes.length - off);
    var src = bytes.subarray(off);
    var CHUNK = 1 << 20;
    for (var start = 0; start < src.length; start += CHUNK) {
      var end = Math.min(src.length, start + CHUNK);
      for (var k = start; k < end; k++) {
        var i = (k + 1) & 0xff;
        var j = (box[i] + i) & 0xff;
        audio[k] = src[k] ^ box[(box[i] + box[j]) & 0xff];
      }
      report(0.2 + 0.78 * (end / src.length), '解密音频 ' + Math.round((end / src.length) * 100) + '%');
      if (end < src.length && (start / CHUNK) % 8 === 7) await tick();
    }

    var format = sniffFormat(audio);
    if (!format) {
      warnings.push('内部音频格式无法识别，已按原样输出（扩展名 .bin）');
      format = 'bin';
    }
    var metaFormat = meta && meta.format ? String(meta.format).toLowerCase() : '';
    if (metaFormat && format !== 'bin' && metaFormat !== format) {
      warnings.push('元数据标注为 ' + metaFormat + '，实际是 ' + format + '，以实际格式为准');
    }

    return {
      format: format,
      audio: audio,
      cover: cover,
      meta: normalizeMeta(meta),
      warnings: warnings
    };
  }

  function base64ToBytes(b64) {
    var bin = atob(b64.replace(/\s+/g, ''));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function normalizeMeta(meta) {
    if (!meta) return null;
    var artists = [];
    if (Array.isArray(meta.artist)) {
      meta.artist.forEach(function (a) {
        if (Array.isArray(a) && a[0]) artists.push(String(a[0]));
        else if (typeof a === 'string') artists.push(a);
      });
    } else if (typeof meta.artist === 'string') {
      artists.push(meta.artist);
    }
    return {
      title: meta.musicName || '',
      artists: artists,
      artistText: artists.join(' / '),
      album: meta.album || '',
      bitrate: meta.bitrate || 0,
      durationMs: meta.duration || 0,
      format: meta.format || '',
      albumPic: meta.albumPic || ''
    };
  }

  async function decryptFile(file, hooks) {
    var buf = await global.Util.readBuffer(file);
    return decryptBytes(new Uint8Array(buf), hooks);
  }

  global.Ncm = { decryptFile: decryptFile, decryptBytes: decryptBytes, sniffFormat: sniffFormat };
})(window);
