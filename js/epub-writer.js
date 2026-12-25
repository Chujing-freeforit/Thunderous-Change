/* EPUB 生成器（EPUB 3 / EPUB 2）
   用法：
     const { blob, warnings } = await EpubWriter.build({
       title, author, language: 'zh-CN',
       version: '3',                  // '3'（默认，OPF 3.0 + nav.xhtml + ncx）或 '2'（OPF 2.0 + 仅 ncx）
       chapters: [{ title, html }],   // html 里可以是 data: 图片，也可以直接是普通标签
       cssText,                       // 额外 CSS（会与内置样式合并）
       onProgress(ratio)
     });
   html 里的 data: 图片会被抽取成 OEBPS/images/*，并改写 src 为相对路径（EPUB 里用 data URI 不被推荐）。 */
(function (global) {
  'use strict';

  var XHTML_NS = 'http://www.w3.org/1999/xhtml';
  var XHTML11_DOCTYPE = '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">';

  var BASE_CSS = [
    'html, body { margin: 0; padding: 0; }',
    'body {',
    '  font-family: serif;',
    '  line-height: 1.75;',
    '  padding: 0.6em 0.35em 2em;',
    '  word-wrap: break-word;',
    '  overflow-wrap: break-word;',
    '}',
    'h1, h2, h3, h4 { line-height: 1.35; font-weight: 700; }',
    'h1 { font-size: 1.5em; margin: 0.8em 0 0.7em; }',
    'h2 { font-size: 1.25em; margin: 1.1em 0 0.6em; }',
    'h3 { font-size: 1.1em; margin: 1em 0 0.5em; }',
    'p { margin: 0 0 0.75em; }',
    'p.indent { text-indent: 2em; margin: 0 0 0.55em; }',
    'img { max-width: 100%; height: auto; }',
    'pre { white-space: pre-wrap; word-wrap: break-word; font-size: 0.9em; }',
    'code { font-family: monospace; }',
    'blockquote { margin: 0.8em 1.2em; color: #444; }',
    'table { border-collapse: collapse; max-width: 100%; }',
    'td, th { border: 1px solid #999; padding: 0.25em 0.5em; }',
    '.book-title-page { margin: 3em 0; text-align: center; }',
    '.book-title-page h1 { font-size: 1.9em; margin-bottom: 0.5em; }',
    '.book-title-page .author { font-size: 1.1em; color: #555; }',
    '.toc-list { list-style: none; padding-left: 0; }',
    '.toc-list li { margin: 0.4em 0; }'
  ].join('\n');

  /* 正文留白归一化：源页面（论坛、作品站、博客……）的正文常包着好几层 div，
     每层都带左右 padding/margin，搬进 epub 后会一层层向内缩，正文被挤窄。
     这里把正文内部所有盒子的左右内/外边距统一归零，左右留白只保留 body 那一层
     （BASE_CSS 里的 0.35em）；表格单元格和引用块单独给回很小的值，保证可读可分辨。
     规则按元素生效，不依赖任何站点的类名/ID，对任意输入 html 都成立。 */
  var NORMALIZE_CSS = [
    'body { margin-left: 0 !important; margin-right: 0 !important; padding-left: 0.35em !important; padding-right: 0.35em !important; }',
    'body * { margin-left: 0 !important; margin-right: 0 !important; padding-left: 0 !important; padding-right: 0 !important; }',
    'body td, body th { padding-left: 0.5em !important; padding-right: 0.5em !important; }',
    'body blockquote { margin-left: 0.8em !important; margin-right: 0.8em !important; }'
  ].join('\n');

  /* 匹配 margin / padding 及其单边写法（top/right/bottom/left） */
  var BOX_DECL_RE = /(\b(?:margin|padding)(?:-(?:top|right|bottom|left))?)\s*:\s*([^;{}]*)/gi;

  /* 把一段 CSS（或内联 style）里的横向 margin/padding 归零，纵向与其它声明原样保留。
     不靠删内容实现，所以文本、图片、表格、链接、锚点都不受影响。 */
  function zeroHorizontalBox(text) {
    return String(text == null ? '' : text).replace(BOX_DECL_RE, function (all, prop, value) {
      var raw = String(value).trim();
      var bang = /!\s*important\s*$/i.exec(raw);
      var important = bang ? ' !important' : '';
      if (bang) raw = raw.slice(0, bang.index).trim();
      if (!raw) return all;
      if (/[(),]/.test(raw)) return all;              // calc()/var()/函数值不动，避免改坏

      var side = (/-(top|right|bottom|left)$/i.exec(prop) || [])[1];
      if (side) {
        if (!/^(left|right)$/i.test(side)) return all; // 上下边距保持原样
        var outSide = prop + ': 0' + important;
        return outSide === all ? all : outSide;
      }

      // 简写：按 CSS 规则展开成上/右/下/左，再把左右置 0
      var p = raw.split(/\s+/);
      if (p.length > 4) return all;
      var top = p[0];
      var right = p.length > 1 ? p[1] : p[0];
      var bottom = p.length > 2 ? p[2] : p[0];
      var left = p.length > 3 ? p[3] : right;
      if (/^0(?:[a-z%]+)?$/i.test(right) && /^0(?:[a-z%]+)?$/i.test(left)) return all; // 本来就归零，不动
      return prop + ': ' + [top, '0', bottom, '0'].join(' ') + important;
    });
  }

  /* 正文元素的内联 style 同样处理（有的页面把 padding 直接写在 div 上） */
  function normalizeInlineBoxes(root) {
    if (!root || !root.querySelectorAll) return;
    var list = [root].concat(Array.prototype.slice.call(root.querySelectorAll('[style]')));
    list.forEach(function (el) {
      if (!el.getAttribute || !el.hasAttribute('style')) return;
      var before = el.getAttribute('style') || '';
      var after = zeroHorizontalBox(before);
      if (after !== before) el.setAttribute('style', after);
    });
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function decodeWithDetector(bytes) {
    if (global.TextDecode && TextDecode.decodeText) return TextDecode.decodeText(bytes).text;
    return new TextDecoder('utf-8').decode(bytes);
  }

  /* 把一个 DOM 节点的子节点序列化成 XML 片段 */
  function serializeChildren(node) {
    var out = [];
    var ser = new XMLSerializer();
    for (var i = 0; i < node.childNodes.length; i++) {
      var n = node.childNodes[i];
      if (n.nodeType === 8) continue;               // 去掉注释，避免 -- 造成非法 XML
      out.push(ser.serializeToString(n));
    }
    return out.join('');
  }

  /* 从 HTML 源码里整理出可放进 EPUB 的正文、图片、CSS。
     resolveAsset(relPath) -> Promise<{mime, bytes}|null>，用来读取与 HTML 同目录的图片/样式表 */
  async function prepareHtml(htmlText, opts) {
    opts = opts || {};
    var warnings = [];
    var images = [];
    var doc = new DOMParser().parseFromString(htmlText, 'text/html');

    // 1) 去掉不能进 EPUB 的东西
    ['script', 'noscript', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input', 'button', 'select', 'textarea', 'base', 'meta', 'title', 'link'].forEach(function (tag) {
      Array.prototype.slice.call(doc.querySelectorAll(tag)).forEach(function (el) {
        if (tag === 'link') return; // link 在下面单独处理
        el.remove();
      });
    });
    Array.prototype.slice.call(doc.querySelectorAll('*')).forEach(function (el) {
      Array.prototype.slice.call(el.attributes || []).forEach(function (attr) {
        if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
      });
    });
    // 内联的左右 padding/margin 一并归零（与 style.css 里的归一化规则配合）
    normalizeInlineBoxes(doc.body);

    // 2) 收集 CSS：<style> 内容 + <link rel=stylesheet> 指向的本地文件
    var cssParts = [];
    Array.prototype.slice.call(doc.querySelectorAll('style')).forEach(function (el) {
      cssParts.push(el.textContent || '');
      el.remove();
    });
    var links = Array.prototype.slice.call(doc.querySelectorAll('link')).filter(function (l) {
      return /(^|\s)stylesheet(\s|$)/i.test(l.getAttribute('rel') || '');
    });
    for (var i = 0; i < links.length; i++) {
      var href = links[i].getAttribute('href') || '';
      links[i].remove();
      if (!href || /^data:/i.test(href)) continue;
      if (/^https?:/i.test(href)) { warnings.push('外部样式表未内联：' + href); continue; }
      var asset = opts.resolveAsset ? await opts.resolveAsset(href) : null;
      if (asset && asset.bytes) cssParts.push(decodeWithDetector(asset.bytes));
      else warnings.push('找不到样式表，已跳过：' + href);
    }

    // 3) 图片：data: 直接抽取；相对路径按同目录读取；远程图尝试抓取
    function registerImage(bytes, mime) {
      var idx = images.length + 1;
      var ext = (global.Util ? Util.mimeToExt(mime) : 'png');
      images.push({ name: 'images/img-' + idx + '.' + ext, mime: mime || 'image/png', bytes: bytes });
      return '../images/img-' + idx + '.' + ext;
    }

    var imgEls = Array.prototype.slice.call(doc.querySelectorAll('img'));
    for (var k = 0; k < imgEls.length; k++) {
      var img = imgEls[k];
      var src = img.getAttribute('src') || '';
      img.removeAttribute('srcset');
      img.removeAttribute('loading');
      if (!src) { img.remove(); continue; }

      if (/^data:/i.test(src)) {
        var parsed = global.Util ? Util.parseDataUri(src) : null;
        if (parsed) img.setAttribute('src', registerImage(parsed.bytes, parsed.mime));
        else { img.remove(); warnings.push('有一张内嵌图片无法解析，已移除'); }
        continue;
      }

      if (/^https?:/i.test(src)) {
        try {
          var resp = await fetch(src, { mode: 'cors' });
          if (!resp.ok) throw new Error('HTTP ' + resp.status);
          var buf = new Uint8Array(await resp.arrayBuffer());
          var mime = (resp.headers.get('content-type') || 'image/png').split(';')[0];
          img.setAttribute('src', registerImage(buf, mime));
        } catch (e) {
          warnings.push('外部图片抓取失败，保留原链接：' + src);
        }
        continue;
      }

      var local = opts.resolveAsset ? await opts.resolveAsset(src) : null;
      if (local && local.bytes) {
        img.setAttribute('src', registerImage(local.bytes, local.mime));
      } else {
        img.remove();
        warnings.push('找不到图片，已移除：' + src);
      }
    }

    var bodyXml = serializeChildren(doc.body);
    var cssText = zeroHorizontalBox(cssParts.join('\n\n'));

    // CSS 里的 data: 背景图也抽出去
    cssText = extractCssDataUris(cssText, registerImage);

    return { bodyXml: bodyXml, cssText: cssText, images: images, warnings: warnings, docTitle: (doc.title || '').trim() };
  }

  function extractCssDataUris(cssText, registerImage) {
    return String(cssText || '').replace(/url\((['"]?)(data:[^)'"]+)\1\)/gi, function (all, q, uri) {
      var parsed = global.Util ? Util.parseDataUri(uri) : null;
      if (!parsed) return all;
      var rel = registerImage(parsed.bytes, parsed.mime);
      return 'url("' + rel + '")';
    });
  }

  /* 章节/目录页的 XHTML 外壳。
     version '3' 保持原来的 HTML5 写法（含 epub 命名空间）；
     version '2' 换成 XHTML 1.1 声明（OPF 2.0 的内容文档规范），正文部分逐字节不变。 */
  function xhtmlPage(opts) {
    var isV2 = String(opts.version) === '2';
    return '<?xml version="1.0" encoding="utf-8"?>\n' +
      (isV2 ? XHTML11_DOCTYPE : '<!DOCTYPE html>') + '\n' +
      '<html xmlns="' + XHTML_NS + '"' + (isV2 ? '' : ' xmlns:epub="http://www.idpf.org/2007/ops"') +
      ' xml:lang="' + esc(opts.lang) + '" lang="' + esc(opts.lang) + '">\n' +
      '<head>\n' +
      (isV2 ? '<meta http-equiv="Content-Type" content="text/html; charset=utf-8"/>\n' : '<meta charset="utf-8"/>\n') +
      '<title>' + esc(opts.title) + '</title>\n' +
      (opts.cssHref ? '<link rel="stylesheet" type="text/css" href="' + esc(opts.cssHref) + '"/>\n' : '') +
      '</head>\n<body>\n' + (opts.body || '') + '\n</body>\n</html>\n';
  }

  /* 检查生成的 XHTML 是否合法；不合法就退化成纯文本，避免整本书在阅读器里打不开 */
  function validateXhtml(xhtml) {
    try {
      var doc = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
      if (doc.getElementsByTagName('parsererror').length) {
        return { ok: false, detail: (doc.getElementsByTagName('parsererror')[0].textContent || '').slice(0, 200) };
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, detail: String(e && e.message || e) };
    }
  }

  function isoNow() {
    return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  }

  async function build(opts) {
    if (typeof JSZip === 'undefined') throw new Error('缺少 JSZip，无法打包 EPUB');
    var title = (opts.title || '未命名').trim() || '未命名';
    var author = (opts.author || '').trim();
    var lang = opts.language || 'zh-CN';
    var version = String(opts.version) === '2' ? '2' : '3';
    var isV2 = version === '2';
    var warnings = (opts.warnings || []).slice();
    var chapters = (opts.chapters || []).filter(function (c) { return c && (c.html || '').trim(); });
    if (!chapters.length) throw new Error('没有可写入的正文内容');

    var zip = new JSZip();
    // mimetype 必须是第一个文件且不压缩
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

    zip.file('META-INF/container.xml',
      '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n' +
      '  <rootfiles>\n' +
      '    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>\n' +
      '  </rootfiles>\n' +
      '</container>\n');

    var uid = 'urn:uuid:' + (global.Util ? Util.makeId() : 'id-' + Date.now());
    var cssAll = BASE_CSS +
      (opts.cssText ? '\n\n/* ---- 原文档样式 ---- */\n' + opts.cssText : '') +
      '\n\n/* ---- 正文留白归一化（生成器自动追加，覆盖多层包装盒的左右 padding/margin）---- */\n' + NORMALIZE_CSS;
    zip.file('OEBPS/style.css', cssAll);

    var manifest = [];
    // EPUB 2 只有 ncx 目录，manifest 里不能出现 nav.xhtml，也不能带 properties 属性
    if (!isV2) manifest.push('    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
    manifest.push('    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');
    manifest.push('    <item id="css" href="style.css" media-type="text/css"/>');
    var spine = [];
    var navItems = [];

    for (var i = 0; i < chapters.length; i++) {
      var ch = chapters[i];
      var chTitle = (ch.title || ('第 ' + (i + 1) + ' 节')).trim();
      var file = 'text/chapter-' + (i + 1) + '.xhtml';
      var xhtml = xhtmlPage({ lang: lang, title: chTitle, cssHref: '../style.css', body: ch.html, version: version });
      var v = validateXhtml(xhtml);
      if (!v.ok) {
        warnings.push('章节「' + chTitle + '」的 HTML 不严格符合 XHTML，已降级为纯文本：' + v.detail);
        xhtml = xhtmlPage({ lang: lang, title: chTitle, cssHref: '../style.css', body: '<h1>' + esc(chTitle) + '</h1><pre>' + esc(ch.html.replace(/<[^>]*>/g, '')) + '</pre>', version: version });
      }
      zip.file('OEBPS/' + file, xhtml);
      manifest.push('    <item id="ch' + (i + 1) + '" href="' + file + '" media-type="application/xhtml+xml"/>');
      spine.push('    <itemref idref="ch' + (i + 1) + '"/>');
      navItems.push('      <li><a href="' + file + '">' + esc(chTitle) + '</a></li>');
      if (opts.onProgress) opts.onProgress((i + 1) / (chapters.length + 1));
      if (i % 10 === 9) await new Promise(function (r) { setTimeout(r, 0); });
    }

    (opts.images || []).forEach(function (img, idx) {
      zip.file('OEBPS/' + img.name, img.bytes, { binary: true });
      manifest.push('    <item id="img' + (idx + 1) + '" href="' + img.name + '" media-type="' + img.mime + '"/>');
    });

    // 目录页（只有 EPUB 3 才生成 nav.xhtml）
    if (!isV2) {
      var navXhtml = xhtmlPage({
        lang: lang, title: '目录', cssHref: 'style.css', version: version,
        body: '<nav epub:type="toc" id="toc"><h1>目录</h1><ul class="toc-list">\n' + navItems.join('\n') + '\n</ul></nav>'
      });
      zip.file('OEBPS/nav.xhtml', navXhtml);
    }

    // NCX（EPUB 2 的唯一目录；EPUB 3 里也保留，兼容老阅读器）
    var ncxPoints = chapters.map(function (ch, i) {
      var chTitle = (ch.title || ('第 ' + (i + 1) + ' 节'));
      return '    <navPoint id="np' + (i + 1) + '" playOrder="' + (i + 1) + '">\n' +
        '      <navLabel><text>' + esc(chTitle) + '</text></navLabel>\n' +
        '      <content src="text/chapter-' + (i + 1) + '.xhtml"/>\n' +
        '    </navPoint>';
    }).join('\n');
    zip.file('OEBPS/toc.ncx',
      '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n' +
      '  <head>\n' +
      '    <meta name="dtb:uid" content="' + esc(uid) + '"/>\n' +
      '    <meta name="dtb:depth" content="1"/>\n' +
      '    <meta name="dtb:totalPageCount" content="0"/>\n' +
      '    <meta name="dtb:maxPageNumber" content="0"/>\n' +
      '  </head>\n' +
      '  <docTitle><text>' + esc(title) + '</text></docTitle>\n' +
      '  <navMap>\n' + ncxPoints + '\n  </navMap>\n' +
      '</ncx>\n');

    var opf;
    if (isV2) {
      // OPF 2.0：package 声明 2.0，没有 dcterms:modified（EPUB 3 专属），
      // 其它元数据按 OPF 2 的写法（creator 用 opf:role，generator 用 name/content）
      opf =
        '<?xml version="1.0" encoding="utf-8"?>\n' +
        '<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="bookid">\n' +
        '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">\n' +
        '    <dc:identifier id="bookid">' + esc(uid) + '</dc:identifier>\n' +
        '    <dc:title>' + esc(title) + '</dc:title>\n' +
        (author ? '    <dc:creator opf:role="aut">' + esc(author) + '</dc:creator>\n' : '') +
        '    <dc:language>' + esc(lang) + '</dc:language>\n' +
        '    <meta name="generator" content="Local Web Toolbox"/>\n' +
        '  </metadata>\n' +
        '  <manifest>\n' + manifest.join('\n') + '\n  </manifest>\n' +
        '  <spine toc="ncx">\n' + spine.join('\n') + '\n  </spine>\n' +
        '</package>\n';
    } else {
      opf =
        '<?xml version="1.0" encoding="utf-8"?>\n' +
        '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="' + esc(lang) + '">\n' +
        '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n' +
        '    <dc:identifier id="bookid">' + esc(uid) + '</dc:identifier>\n' +
        '    <dc:title>' + esc(title) + '</dc:title>\n' +
        (author ? '    <dc:creator>' + esc(author) + '</dc:creator>\n' : '') +
        '    <dc:language>' + esc(lang) + '</dc:language>\n' +
        '    <meta property="dcterms:modified">' + isoNow() + '</meta>\n' +
        '    <meta name="generator" content="Local Web Toolbox"/>\n' +
        '  </metadata>\n' +
        '  <manifest>\n' + manifest.join('\n') + '\n  </manifest>\n' +
        '  <spine toc="ncx">\n' + spine.join('\n') + '\n  </spine>\n' +
        '</package>\n';
    }
    zip.file('OEBPS/content.opf', opf);

    var blob = await zip.generateAsync(
      { type: 'blob', mimeType: 'application/epub+zip', compression: 'DEFLATE', compressionOptions: { level: 6 } },
      function (meta) { if (opts.onProgress) opts.onProgress(0.9 + meta.percent / 1000); }
    );

    return { blob: blob, warnings: warnings, version: version, chapters: chapters.length, images: (opts.images || []).length };
  }

  global.EpubWriter = { build: build, prepareHtml: prepareHtml, esc: esc, BASE_CSS: BASE_CSS, NORMALIZE_CSS: NORMALIZE_CSS };
})(window);
