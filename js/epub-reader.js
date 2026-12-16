/* EPUB 读取：EPUB -> 单个 HTML / 纯 TXT
   - 按 OPF spine 的阅读顺序遍历章节
   - 图片按相对路径从 zip 里读出来，转成 data URI 内嵌
   - <link rel=stylesheet> 的 CSS 读进来内联，CSS 里的 url() 图片同样转 data URI */
(function (global) {
  'use strict';

  var XHTML_NS = 'http://www.w3.org/1999/xhtml';

  function resolvePath(baseDir, href) {
    href = String(href || '').split('#')[0].split('?')[0];
    try { href = decodeURIComponent(href); } catch (e) { /* 保留原样 */ }
    if (!href) return '';
    if (/^[a-z]+:/i.test(href)) return href;
    var parts = (baseDir ? baseDir.split('/') : []).concat(href.split('/'));
    var out = [];
    parts.forEach(function (p) {
      if (!p || p === '.') return;
      if (p === '..') out.pop();
      else out.push(p);
    });
    return out.join('/');
  }

  function dirOf(path) {
    var i = path.lastIndexOf('/');
    return i >= 0 ? path.slice(0, i) : '';
  }

  function parseXml(text, type) {
    var doc = new DOMParser().parseFromString(text, type || 'application/xml');
    if (doc.getElementsByTagName('parsererror').length && (type || 'application/xml') === 'application/xml') {
      // XML 解析失败时退回到宽松的 HTML 解析
      doc = new DOMParser().parseFromString(text, 'text/html');
    }
    return doc;
  }

  function textOf(el) {
    return (el && el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  async function load(fileOrBuffer) {
    if (typeof JSZip === 'undefined') throw new Error('缺少 JSZip，无法读取 EPUB');
    var buf = fileOrBuffer instanceof ArrayBuffer ? fileOrBuffer : await global.Util.readBuffer(fileOrBuffer);
    var zip;
    try {
      zip = await JSZip.loadAsync(buf);
    } catch (e) {
      throw new Error('不是有效的 EPUB/ZIP 文件（无法解压）');
    }

    var mimetype = zip.file('mimetype');
    if (mimetype) {
      var mt = (await mimetype.async('string')).trim();
      if (mt && mt !== 'application/epub+zip') {
        // 允许继续（有些工具写得不规范），但要提示
      }
    }

    // 找到 OPF
    var opfPath = '';
    var containerFile = zip.file('META-INF/container.xml');
    if (containerFile) {
      var containerDoc = parseXml(await containerFile.async('string'));
      var rf = containerDoc.getElementsByTagName('rootfile')[0];
      if (rf) opfPath = rf.getAttribute('full-path') || '';
    }
    if (!opfPath) {
      var candidates = Object.keys(zip.files).filter(function (p) { return /\.opf$/i.test(p) && !zip.files[p].dir; });
      if (!candidates.length) throw new Error('压缩包里找不到 .opf 文件，可能不是 EPUB');
      opfPath = candidates[0];
    }
    var opfFile = zip.file(opfPath);
    if (!opfFile) throw new Error('读不到 OPF：' + opfPath);
    var opfDoc = parseXml(await opfFile.async('string'));
    var opfDir = dirOf(opfPath);

    // 元数据
    function firstText(tag) {
      var el = opfDoc.getElementsByTagName(tag);
      if (!el.length) {
        el = opfDoc.getElementsByTagName('dc:' + tag);
      }
      return el.length ? textOf(el[0]) : '';
    }
    var title = firstText('title') || '未命名';
    var creator = firstText('creator');
    var language = firstText('language');

    // manifest
    var manifest = {};
    Array.prototype.slice.call(opfDoc.getElementsByTagName('item')).forEach(function (item) {
      var id = item.getAttribute('id');
      if (!id) return;
      manifest[id] = {
        id: id,
        href: item.getAttribute('href') || '',
        type: item.getAttribute('media-type') || '',
        props: item.getAttribute('properties') || '',
        path: resolvePath(opfDir, item.getAttribute('href') || '')
      };
    });

    // spine
    var spine = [];
    Array.prototype.slice.call(opfDoc.getElementsByTagName('itemref')).forEach(function (it) {
      var idref = it.getAttribute('idref');
      if (idref && manifest[idref]) spine.push(manifest[idref]);
    });
    if (!spine.length) {
      // 没有 spine 时按 xhtml 文件名排序兜底
      Object.keys(manifest).forEach(function (id) {
        if (/html|xhtml/i.test(manifest[id].type)) spine.push(manifest[id]);
      });
      spine.sort(function (a, b) { return a.path.localeCompare(b.path); });
    }
    if (!spine.length) throw new Error('EPUB 里没有可读的正文（spine 为空）');

    // 目录标题：优先 nav，其次 ncx
    var labels = {};
    var navItem = Object.keys(manifest).map(function (k) { return manifest[k]; })
      .filter(function (m) { return /(^|\s)nav(\s|$)/.test(m.props); })[0];
    if (navItem && zip.file(navItem.path)) {
      var navDoc = parseXml(await zip.file(navItem.path).async('string'), 'application/xhtml+xml');
      Array.prototype.slice.call(navDoc.getElementsByTagName('a')).forEach(function (a) {
        var href = a.getAttribute('href') || '';
        var p = resolvePath(dirOf(navItem.path), href);
        var label = textOf(a);
        if (p && label) labels[p] = label;
      });
    }
    var ncx = Object.keys(manifest).map(function (k) { return manifest[k]; })
      .filter(function (m) { return /dtbncx/i.test(m.type); })[0];
    if (!Object.keys(labels).length && ncx && zip.file(ncx.path)) {
      var ncxDoc = parseXml(await zip.file(ncx.path).async('string'));
      Array.prototype.slice.call(ncxDoc.getElementsByTagName('navPoint')).forEach(function (np) {
        var content = np.getElementsByTagName('content')[0];
        var label = np.getElementsByTagName('text')[0];
        if (!content || !label) return;
        var p = resolvePath(dirOf(ncx.path), content.getAttribute('src') || '');
        labels[p] = textOf(label);
      });
    }

    async function readEntry(path) {
      var f = zip.file(path);
      if (!f) {
        // 大小写不一致时做一次兜底匹配
        var key = Object.keys(zip.files).filter(function (k) {
          return k.toLowerCase() === path.toLowerCase() && !zip.files[k].dir;
        })[0];
        if (key) f = zip.file(key);
      }
      return f || null;
    }

    async function entryBytes(path) {
      var f = await readEntry(path);
      if (!f) return null;
      return new Uint8Array(await f.async('arraybuffer'));
    }

    function guessMime(path) {
      var e = (path.split('.').pop() || '').toLowerCase();
      var map = {
        jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
        svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp', css: 'text/css'
      };
      return map[e] || 'application/octet-stream';
    }

    async function toDataUri(path) {
      var bytes = await entryBytes(path);
      if (!bytes) return null;
      return 'data:' + guessMime(path) + ';base64,' + global.Util.bytesToBase64(bytes);
    }

    async function inlineCss(cssText, cssPath, warnings) {
      var dir = dirOf(cssPath);
      var out = [];
      var re = /url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi;
      var matches = String(cssText).match(re) || [];
      var final = String(cssText);
      for (var i = 0; i < matches.length; i++) {
        var m = /url\(\s*(['"]?)([^)'"]+)\1\s*\)/i.exec(matches[i]);
        if (!m) continue;
        var href = m[2];
        if (/^(data:|https?:|#)/i.test(href)) continue;
        var p = resolvePath(dir, href);
        var uri = await toDataUri(p);
        if (uri) final = final.replace(matches[i], 'url("' + uri + '")');
        else warnings.push('CSS 里引用的资源没找到：' + href);
      }
      out.push(final);
      return out.join('\n');
    }

    /* 把一章的 XHTML 变成可内嵌的 HTML 片段（图片/CSS 全部内联） */
    async function chapterAsHtml(item, warnings) {
      var f = await readEntry(item.path);
      if (!f) { warnings.push('章节文件缺失：' + item.path); return ''; }
      var raw = await f.async('string');
      var doc = new DOMParser().parseFromString(raw, 'text/html');
      var head = doc.head || doc.documentElement;

      // 内联样式表
      var cssList = [];
      Array.prototype.slice.call(doc.querySelectorAll('style')).forEach(function (el) {
        cssList.push(el.textContent || '');
        el.remove();
      });
      var links = Array.prototype.slice.call(doc.querySelectorAll('link')).filter(function (l) {
        return /stylesheet/i.test(l.getAttribute('rel') || '');
      });
      for (var i = 0; i < links.length; i++) {
        var href = links[i].getAttribute('href') || '';
        links[i].remove();
        if (!href || /^data:/i.test(href)) continue;
        if (/^https?:/i.test(href)) { warnings.push('跳过外部样式表：' + href); continue; }
        var cssPath = resolvePath(dirOf(item.path), href);
        var cssFile = await readEntry(cssPath);
        if (!cssFile) { warnings.push('样式表缺失：' + href); continue; }
        cssList.push(await inlineCss(await cssFile.async('string'), cssPath, warnings));
      }

      // 图片
      var imgs = Array.prototype.slice.call(doc.querySelectorAll('img'));
      for (var k = 0; k < imgs.length; k++) {
        var img = imgs[k];
        var src = img.getAttribute('src') || '';
        img.removeAttribute('srcset');
        if (!src) { img.remove(); continue; }
        if (/^data:/i.test(src)) continue;
        if (/^https?:/i.test(src)) { warnings.push('章节里有外链图片，未内嵌：' + src); continue; }
        var uri = await toDataUri(resolvePath(dirOf(item.path), src));
        if (uri) img.setAttribute('src', uri);
        else { img.remove(); warnings.push('图片缺失，已移除：' + src); }
      }

      // SVG <image xlink:href>
      var svgImgs = Array.prototype.slice.call(doc.querySelectorAll('image'));
      for (var s = 0; s < svgImgs.length; s++) {
        var node = svgImgs[s];
        var xhref = node.getAttribute('xlink:href') || node.getAttribute('href') || '';
        if (!xhref || /^data:/i.test(xhref) || /^https?:/i.test(xhref)) continue;
        var sUri = await toDataUri(resolvePath(dirOf(item.path), xhref));
        if (sUri) { node.setAttribute('xlink:href', sUri); node.setAttribute('href', sUri); }
      }

      // 去掉脚本
      Array.prototype.slice.call(doc.querySelectorAll('script')).forEach(function (el) { el.remove(); });

      var body = doc.body ? doc.body.innerHTML : head.innerHTML;
      return { html: body, css: cssList.join('\n\n') };
    }

    async function toHtml(opts) {
      opts = opts || {};
      var warnings = [];
      var parts = [];
      var cssAll = [];
      for (var i = 0; i < spine.length; i++) {
        var item = spine[i];
        var got = await chapterAsHtml(item, warnings);
        if (!got || !got.html) continue;
        if (got.css) cssAll.push(got.css);
        var label = labels[item.path] || '';
        parts.push(
          '<section class="chapter" id="ch-' + (i + 1) + '" data-src="' + global.Util.escapeHtml(item.path) + '">\n' +
          (label ? '<div class="chapter-label">' + global.Util.escapeHtml(label) + '</div>\n' : '') +
          got.html + '\n</section>'
        );
        if (opts.onProgress) opts.onProgress((i + 1) / spine.length);
        if (i % 5 === 4) await global.Util.tick();
      }
      var html = '<!DOCTYPE html>\n<html lang="' + global.Util.escapeHtml(language || 'zh-CN') + '">\n<head>\n<meta charset="utf-8">\n' +
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
        '<title>' + global.Util.escapeHtml(title) + '</title>\n' +
        (cssAll.length ? '<style>\n' + cssAll.join('\n\n') + '\n</style>\n' : '') +
        '<style>\nbody{max-width:46em;margin:0 auto;padding:1.2em 1em 4em;line-height:1.75;word-wrap:break-word;}\n' +
        'img{max-width:100%;height:auto;}\n.chapter{margin-bottom:3em;}\n' +
        '.chapter-label{font-size:.85em;color:#888;border-bottom:1px solid #eee;margin-bottom:1em;padding-bottom:.3em;}\n' +
        '</style>\n</head>\n<body>\n<div class="book-meta" style="font-size:.85em;color:#777;margin-bottom:2em;">' +
        global.Util.escapeHtml(title) + (creator ? ' · ' + global.Util.escapeHtml(creator) : '') +
        ' <span style="color:#aaa;">（由 EPUB 转换生成）</span></div>\n' +
        parts.join('\n<hr style="border:none;border-top:1px dashed #ddd;margin:2em 0;">\n') +
        '\n</body>\n</html>\n';
      var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      return { blob: blob, warnings: warnings, chapters: parts.length };
    }

    var BLOCK = /^(p|div|section|article|header|footer|h1|h2|h3|h4|h5|h6|blockquote|pre|table|tr|ul|ol|dl|dt|dd|figure|figcaption|nav|aside|main|li)$/i;
    var SKIP = /^(script|style|head|title|meta|link)$/i;

    function domToText(root) {
      var buf = [];
      (function walk(node) {
        if (node.nodeType === 3) {
          buf.push(node.nodeValue.replace(/[\t\r]+/g, ' ').replace(/\u00a0/g, ' '));
          return;
        }
        if (node.nodeType !== 1) return;
        var tag = node.tagName;
        if (SKIP.test(tag)) return;
        if (tag === 'BR') { buf.push('\n'); return; }
        if (tag === 'HR') { buf.push('\n\n'); return; }
        var isBlock = BLOCK.test(tag);
        if (isBlock) buf.push('\n');
        for (var i = 0; i < node.childNodes.length; i++) walk(node.childNodes[i]);
        if (isBlock) buf.push('\n');
      })(root);

      var text = buf.join('');
      return text
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/^\s+|\s+$/g, '');
    }

    async function toTxt(opts) {
      opts = opts || {};
      var warnings = [];
      var chunks = [];
      for (var i = 0; i < spine.length; i++) {
        var item = spine[i];
        var f = await readEntry(item.path);
        if (!f) { warnings.push('章节文件缺失：' + item.path); continue; }
        var doc = new DOMParser().parseFromString(await f.async('string'), 'text/html');
        var label = labels[item.path] || '';
        var body = doc.body ? domToText(doc.body) : '';
        if (!body) continue;
        var text = '';
        if (label && body.replace(/\s+/g, '').indexOf(label.replace(/\s+/g, '')) !== 0) {
          text += label + '\n\n';
        }
        text += body;
        chunks.push(text.trim());
        if (opts.onProgress) opts.onProgress((i + 1) / spine.length);
        if (i % 5 === 4) await global.Util.tick();
      }
      if (!chunks.length) throw new Error('没有抽到任何文字，可能是纯图片漫画版 EPUB');
      var head = title + (creator ? '\n作者：' + creator : '') + '\n\n' + '='.repeat(20) + '\n\n';
      var txt = (head + chunks.join('\n\n\n')).replace(/\n{4,}/g, '\n\n\n') + '\n';
      return {
        blob: new Blob([txt], { type: 'text/plain;charset=utf-8' }),
        warnings: warnings.concat(['已统一转为 UTF-8 纯文本']),
        chapters: chunks.length
      };
    }

    return {
      title: title, creator: creator, language: language,
      chapterCount: spine.length,
      spine: spine, zip: zip,
      toHtml: toHtml, toTxt: toTxt
    };
  }

  global.EpubReader = { load: load, resolvePath: resolvePath };
})(window);
