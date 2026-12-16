/* 通用小工具：DOM 取值、文件下载、体积格式化、zip 打包、让出主线程 */
(function (global) {
  'use strict';

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function fmtSize(bytes) {
    if (!bytes && bytes !== 0) return '-';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(2) + ' MB';
  }

  function baseName(name) {
    var s = String(name || '');
    var i = s.lastIndexOf('.');
    return i > 0 ? s.slice(0, i) : s;
  }

  function extName(name) {
    var s = String(name || '');
    var i = s.lastIndexOf('.');
    return i > 0 ? s.slice(i + 1).toLowerCase() : '';
  }

  /* 同名不覆盖：second.epub -> second (2).epub */
  function uniqueName(name, used) {
    if (!used || !used[name]) return name;
    var base = baseName(name);
    var ext = extName(name);
    var n = 2;
    var candidate;
    do {
      candidate = base + ' (' + n + ')' + (ext ? '.' + ext : '');
      n++;
    } while (used[candidate]);
    return candidate;
  }

  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 20000);
  }

  function readText(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(new Error('读取文件失败：' + (fr.error && fr.error.name || '未知错误'))); };
      fr.readAsText(file);
    });
  }

  function readBuffer(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(new Error('读取文件失败：' + (fr.error && fr.error.name || '未知错误'))); };
      fr.readAsArrayBuffer(file);
    });
  }

  /* 让浏览器有机会重绘进度条 */
  function tick() {
    return new Promise(function (r) { setTimeout(r, 0); });
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* 把 data: URI 拆成 {mime, bytes} */
  function parseDataUri(uri) {
    var m = /^data:([^;,]+)?((?:;[^;,]+)*),(.*)$/i.exec(uri || '');
    if (!m) return null;
    var mime = m[1] || 'application/octet-stream';
    var isB64 = /;base64/i.test(m[2] || '');
    var payload = m[3];
    var bytes;
    try {
      if (isB64) {
        var bin = atob(payload.replace(/\s+/g, ''));
        bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      } else {
        var txt = decodeURIComponent(payload);
        var enc = new TextEncoder().encode(txt);
        bytes = enc;
      }
    } catch (e) {
      return null;
    }
    return { mime: mime, bytes: bytes };
  }

  function bytesToBase64(bytes) {
    var chunk = 0x8000;
    var parts = [];
    for (var i = 0; i < bytes.length; i += chunk) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
    }
    return btoa(parts.join(''));
  }

  function mimeToExt(mime) {
    var map = {
      'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/gif': 'gif',
      'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/tiff': 'tif'
    };
    return map[(mime || '').toLowerCase()] || 'png';
  }

  /* 打包一组 {name, blob} 为 zip；音频转码结果建议传 {compression:'STORE'}（已压缩过，省 CPU） */
  async function makeZip(items, opts) {
    if (typeof JSZip === 'undefined') throw new Error('zip 组件缺失，请确认 vendor/jszip.min.js 存在');
    opts = opts || {};
    var zip = new JSZip();
    items.forEach(function (it) { zip.file(it.name, it.blob); });
    return zip.generateAsync({
      type: 'blob',
      compression: opts.compression || 'DEFLATE',
      compressionOptions: { level: opts.level || 6 }
    });
  }

  function makeId() {
    if (global.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  global.Util = {
    $: $, $$: $$, fmtSize: fmtSize, baseName: baseName, extName: extName,
    uniqueName: uniqueName, download: download, readText: readText, readBuffer: readBuffer,
    tick: tick, escapeHtml: escapeHtml, parseDataUri: parseDataUri, bytesToBase64: bytesToBase64,
    mimeToExt: mimeToExt, makeZip: makeZip, makeId: makeId
  };
})(window);
