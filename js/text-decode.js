/* 文本编码识别：UTF-8(BOM)/UTF-16(BOM)/GBK/GB18030
   策略：先看 BOM；再严格尝试 UTF-8；失败则用 GB18030（GBK 的超集）；最后兜底 UTF-8 容错解码。 */
(function (global) {
  'use strict';

  function tryDecode(bytes, label, fatal) {
    try {
      var dec = new TextDecoder(label, { fatal: !!fatal });
      var text = dec.decode(bytes);
      if (fatal && text.indexOf('\uFFFD') >= 0) return null;
      return text;
    } catch (e) {
      return null;
    }
  }

  function hasBom(bytes, sig) {
    if (bytes.length < sig.length) return false;
    for (var i = 0; i < sig.length; i++) if (bytes[i] !== sig[i]) return false;
    return true;
  }

  // 粗略判断：包含 C0 控制字符（除常见的 \t \n \r \f）比例过高，说明可能不是文本
  function looksBinary(bytes) {
    var n = Math.min(bytes.length, 4096);
    var bad = 0;
    for (var i = 0; i < n; i++) {
      var b = bytes[i];
      if (b === 0) return true;
      if (b < 9 || (b > 13 && b < 32)) bad++;
    }
    return n > 64 && bad / n > 0.05;
  }

  function decodeText(input) {
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input);

    if (hasBom(bytes, [0xEF, 0xBB, 0xBF])) {
      return { text: tryDecode(bytes.subarray(3), 'utf-8', false) || '', encoding: 'UTF-8 (BOM)' };
    }
    if (hasBom(bytes, [0xFF, 0xFE])) {
      return { text: tryDecode(bytes.subarray(2), 'utf-16le', false) || '', encoding: 'UTF-16LE' };
    }
    if (hasBom(bytes, [0xFE, 0xFF])) {
      return { text: tryDecode(bytes.subarray(2), 'utf-16be', false) || '', encoding: 'UTF-16BE' };
    }

    if (looksBinary(bytes)) {
      return { text: '', encoding: '未知', binary: true };
    }

    var utf8 = tryDecode(bytes, 'utf-8', true);
    if (utf8 !== null) return { text: utf8, encoding: 'UTF-8' };

    // GB18030 覆盖 GBK / GB2312；浏览器 TextDecoder 支持该标签
    var gb = tryDecode(bytes, 'gb18030', true);
    if (gb !== null) return { text: gb, encoding: 'GB18030 / GBK' };

    var gbk = tryDecode(bytes, 'gbk', true);
    if (gbk !== null) return { text: gbk, encoding: 'GBK' };

    var loose = tryDecode(bytes, 'utf-8', false) || '';
    return { text: loose, encoding: 'UTF-8 (容错解码，可能有乱码)' };
  }

  function normalizeNewlines(s) {
    return String(s).replace(/\r\n?/g, '\n');
  }

  global.TextDecode = { decodeText: decodeText, normalizeNewlines: normalizeNewlines };
})(window);
