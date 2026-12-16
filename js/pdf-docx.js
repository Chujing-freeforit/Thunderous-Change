/* 文字型 PDF -> DOCX
   用 pdf.js 抽取文字层，按行/段重组，再用 docx 库生成 .docx。
   注意：这不是版面还原，只保留文字顺序与分段；扫描件（图片页）抽不到文字会明确报错。 */
(function (global) {
  'use strict';

  var CMAP_URL = 'vendor/cmaps/';
  var configured = false;
  var libsPromise = null;

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('无法加载 ' + src + '（文件缺失？）')); };
      document.head.appendChild(s);
    });
  }

  /* pdf.js 与 docx 都只在用到 PDF→DOCX 时才加载，避免拖慢首屏 */
  function ensureLibs(onStatus) {
    if (libsPromise) return libsPromise;
    libsPromise = (async function () {
      if (!global.pdfjsLib) {
        if (onStatus) onStatus('正在加载 pdf.js（约 1.5 MB）');
        await loadScript('vendor/pdf.min.js');
      }
      if (!global.docx) {
        if (onStatus) onStatus('正在加载 docx 生成库（约 0.7 MB）');
        await loadScript('vendor/docx.umd.js');
      }
      configureWorker();
    })().catch(function (e) {
      libsPromise = null;
      throw e;
    });
    return libsPromise;
  }

  function configureWorker() {
    if (configured) return;
    if (!global.pdfjsLib) throw new Error('pdf.js 未加载，请检查 vendor/pdf.min.js 是否存在');
    global.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
    configured = true;
  }

  /* 一页的文字项 -> 行 -> 段落 */
  function layoutLines(textContent) {
    var items = (textContent.items || []).filter(function (it) {
      return it && typeof it.str === 'string' && it.str.length && it.transform;
    });
    if (!items.length) return [];

    var lines = [];
    items.forEach(function (it) {
      var x = it.transform[4];
      var y = it.transform[5];
      var h = Math.abs(it.height || it.transform[3] || 10);
      var line = null;
      for (var i = lines.length - 1; i >= 0 && i >= lines.length - 6; i--) {
        if (Math.abs(lines[i].y - y) <= Math.max(2, h * 0.55)) { line = lines[i]; break; }
      }
      if (!line) {
        line = { y: y, h: h, parts: [] };
        lines.push(line);
      }
      line.h = Math.max(line.h, h);
      line.parts.push({ x: x, w: it.width || 0, str: it.str });
    });

    lines.sort(function (a, b) { return b.y - a.y; });
    return lines.map(function (line) {
      line.parts.sort(function (a, b) { return a.x - b.x; });
      var text = '';
      var prev = null;
      line.parts.forEach(function (p) {
        if (prev) {
          var gap = p.x - (prev.x + prev.w);
          var needSpace = gap > Math.max(1.2, line.h * 0.28) &&
            !/[\u3000-\u303F\u4E00-\u9FFF\uFF00-\uFFEF]$/.test(text) &&
            !/^[\u3000-\u303F\u4E00-\u9FFF\uFF00-\uFFEF]/.test(p.str);
          if (needSpace) text += ' ';
        }
        text += p.str;
        prev = p;
      });
      return { y: line.y, h: line.h, x0: line.parts[0].x, text: text.replace(/\s+$/, '') };
    }).filter(function (l) { return l.text.length; });
  }

  function median(arr) {
    if (!arr.length) return 0;
    var s = arr.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  function modeOf(arr) {
    var counts = {};
    var best = null, bestN = 0;
    arr.forEach(function (v) {
      var k = Math.round(v);
      counts[k] = (counts[k] || 0) + 1;
      if (counts[k] > bestN) { bestN = counts[k]; best = k; }
    });
    return best;
  }

  /* 段落切分：行距明显变大、或行首缩进时另起一段 */
  function linesToParagraphs(lines) {
    if (!lines.length) return [];
    var gaps = [];
    for (var i = 1; i < lines.length; i++) gaps.push(lines[i - 1].y - lines[i].y);
    var med = median(gaps.filter(function (g) { return g > 0; }));
    var baseX = modeOf(lines.map(function (l) { return l.x0; }));

    var paras = [];
    var cur = '';
    var prev = null;
    lines.forEach(function (line) {
      if (prev) {
        var gap = prev.y - line.y;
        var breakByGap = med > 0 ? gap > med * 1.18 : gap > 0;
        var indent = baseX != null ? line.x0 - baseX : 0;
        var breakByIndent = med > 0 && gap > med * 1.02 && indent > Math.max(3, line.h * 0.7);
        if (breakByGap || breakByIndent) {
          if (cur.trim()) paras.push(cur.trim());
          cur = '';
        } else {
          // 行内软换行：中文直接拼，西文补一个空格
          var needSpace = /[A-Za-z0-9,.;:!?)]$/.test(cur) && /^[A-Za-z0-9(]/.test(line.text);
          cur += needSpace ? ' ' : '';
        }
      }
      cur += line.text;
      prev = line;
    });
    if (cur.trim()) paras.push(cur.trim());
    return paras;
  }

  async function extract(file, opts) {
    await ensureLibs(function (msg) {
      if (opts && opts.onProgress) opts.onProgress(0.02, msg);
    });
    opts = opts || {};
    var buffer = await global.Util.readBuffer(file);
    var params = {
      data: new Uint8Array(buffer),
      cMapUrl: CMAP_URL,
      cMapPacked: true,
      useSystemFonts: false,
      isEvalSupported: false
    };
    var pdf;
    try {
      pdf = await global.pdfjsLib.getDocument(params).promise;
    } catch (e) {
      var name = e && e.name;
      if (name === 'PasswordException') throw new Error('这个 PDF 有密码保护，需要先解除密码再转换');
      if (name === 'InvalidPDFException') throw new Error('不是有效的 PDF 文件，或文件已损坏');
      throw new Error('PDF 打开失败：' + (e && e.message ? e.message : e));
    }

    var pages = [];
    var totalChars = 0;
    for (var i = 1; i <= pdf.numPages; i++) {
      var page = await pdf.getPage(i);
      var tc = await page.getTextContent();
      var lines = layoutLines(tc);
      var paras = linesToParagraphs(lines);
      var len = paras.join('').length;
      totalChars += len;
      pages.push({ index: i, paragraphs: paras, chars: len });
      page.cleanup();
      if (opts.onProgress) opts.onProgress(i / pdf.numPages, '第 ' + i + ' / ' + pdf.numPages + ' 页');
      if (i % 3 === 0) await global.Util.tick();
    }
    var numPages = pdf.numPages;
    try { await pdf.destroy(); } catch (e) { /* 忽略 */ }

    return { pages: pages, numPages: numPages, totalChars: totalChars, fileName: file.name };
  }

  function buildDocx(extracted, meta) {
    if (!global.docx) throw new Error('docx 库未加载，请检查 vendor/docx.umd.js');
    var D = global.docx;
    var FONT = { ascii: 'Times New Roman', hAnsi: 'Times New Roman', eastAsia: '宋体' };
    var children = [];

    if (meta && meta.title) {
      children.push(new D.Paragraph({
        alignment: D.AlignmentType.CENTER,
        spacing: { after: 240 },
        children: [new D.TextRun({ text: meta.title, bold: true, size: 32, font: FONT })]
      }));
    }

    extracted.pages.forEach(function (pg) {
      if (extracted.numPages > 1) {
        children.push(new D.Paragraph({
          spacing: { before: 240, after: 120 },
          children: [new D.TextRun({ text: '第 ' + pg.index + ' 页', bold: true, size: 22, color: '666666', font: FONT })]
        }));
      }
      if (!pg.paragraphs.length) {
        children.push(new D.Paragraph({
          children: [new D.TextRun({ text: '（本页没有可抽取的文字）', italics: true, color: '999999', font: FONT })]
        }));
        return;
      }
      pg.paragraphs.forEach(function (p) {
        children.push(new D.Paragraph({
          spacing: { line: 360, after: 120 },
          indent: { firstLine: 480 },
          children: [new D.TextRun({ text: p, size: 22, font: FONT })]
        }));
      });
    });

    var doc = new D.Document({
      creator: 'Local Web Toolbox',
      title: (meta && meta.title) || extracted.fileName || 'document',
      description: '由 PDF 文字层抽取生成',
      styles: {
        default: {
          document: {
            run: { font: FONT, size: 22 },
            paragraph: { spacing: { line: 360 } }
          }
        }
      },
      sections: [{
        properties: {
          page: {
            size: { width: 11906, height: 16838 }, // A4 (twips)
            margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 }
          }
        },
        children: children
      }]
    });

    return D.Packer.toBlob(doc);
  }

  async function convert(file, opts) {
    opts = opts || {};
    var extracted = await extract(file, opts);
    if (extracted.totalChars < 20) {
      throw new Error('没有抽取到文字（' + extracted.numPages + ' 页合计仅 ' + extracted.totalChars +
        ' 个字符）。这多半是扫描件 / 图片型 PDF，本站不做 OCR，请用本地 OCR 工具处理。');
    }
    var blob = await buildDocx(extracted, { title: opts.title || global.Util.baseName(file.name) });
    var warnings = [];
    var avg = extracted.totalChars / extracted.numPages;
    if (avg < 60) {
      warnings.push('平均每页只有 ' + Math.round(avg) + ' 个字符，可能是图文混排或部分页面是图片，抽出的文字可能不完整');
    }
    warnings.push('共 ' + extracted.numPages + ' 页 / ' + extracted.totalChars + ' 个字符；只保留文字与分段，不还原原版式');
    return { blob: blob, warnings: warnings, pages: extracted.numPages, chars: extracted.totalChars };
  }

  global.PdfDocx = { convert: convert, extract: extract };
})(window);
