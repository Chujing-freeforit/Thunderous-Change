/* 页面交互与各转换任务的调度 */
(function () {
  'use strict';

  var U = window.Util;

  var MODES = {
    txt2epub: {
      accept: '.txt,.md,.text,text/plain',
      acceptText: 'TXT',
      outExt: 'epub',
      meta: true,
      desc: ''
    },
    html2epub: {
      accept: '.html,.htm,.xhtml',
      acceptText: 'HTML',
      outExt: 'epub',
      meta: true,
      folder: true,
      desc: ''
    },
    epub2html: {
      accept: '.epub',
      acceptText: 'EPUB',
      outExt: 'html',
      desc: ''
    },
    epub2txt: {
      accept: '.epub',
      acceptText: 'EPUB',
      outExt: 'txt',
      desc: ''
    },
    pdf2docx: {
      accept: '.pdf,application/pdf',
      acceptText: 'PDF',
      outExt: 'docx',
      desc: ''
    }
  };

  var state = {
    mode: 'txt2epub',
    files: [],
    results: [],
    usedNames: {},
    busy: false
  };

  var el = {};

  /* ---------------- 工具 ---------------- */

  function normPath(p) {
    p = String(p || '').replace(/\\/g, '/');
    try { p = decodeURIComponent(p); } catch (e) { /* 保持原样 */ }
    var parts = p.split('/');
    var out = [];
    parts.forEach(function (s) {
      if (!s || s === '.') return;
      if (s === '..') out.pop();
      else out.push(s);
    });
    return out.join('/');
  }

  function dirName(p) {
    var i = p.lastIndexOf('/');
    return i >= 0 ? p.slice(0, i) : '';
  }

  function filePath(f) {
    return normPath(f.webkitRelativePath || f.name);
  }

  function isMatchMode(f, mode) {
    var ext = '.' + U.extName(f.name);
    return MODES[mode].accept.split(',').indexOf(ext) >= 0;
  }

  // 可作为「附属资源」一起选中的文件（HTML 里引用的图片 / 样式表）
  var ASSET_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.css', '.woff', '.woff2', '.ttf', '.otf'];

  function accepts(f) {
    if (isMatchMode(f, state.mode)) return true;
    if (MODES[state.mode].folder && ASSET_EXT.indexOf('.' + U.extName(f.name)) >= 0) return true;
    return false;
  }

  function jobFiles() {
    return state.files.filter(function (f) { return isMatchMode(f, state.mode); });
  }

  /* ---------------- 界面刷新 ---------------- */

  /* EPUB 输出格式：以隐藏的 #opt-epub-version 为准（默认 EPUB 3），
     可见的分段按钮只负责写回它的值并派发 change，开关方式与音乐板块的处理方式一致 */
  function epubVersion() {
    return (el.optEpubVersion && String(el.optEpubVersion.value) === '2') ? '2' : '3';
  }

  function setMode(mode) {
    state.mode = mode;
    U.$$('#mode-list .mode').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-mode') === mode));
    });
    var m = MODES[mode];
    el.modeDesc.textContent = m.desc;
    el.fileInput.setAttribute('accept', m.accept);
    el.dzSub.textContent = m.acceptText + (mode === 'html2epub' ? '，可多选' : '，支持多选');
    el.optEpubMeta.hidden = !m.meta;
    el.folderRow.hidden = !m.folder;
    updateButtons();
  }

  function updateButtons() {
    var jobs = jobFiles().length;
    el.btnStart.disabled = state.busy || jobs === 0;
    el.btnClear.disabled = state.busy || state.files.length === 0;
    el.btnZip.hidden = state.busy || state.results.filter(function (r) { return r.blob; }).length < 2;
  }

  function refreshDropzone() {
    if (!state.files.length) {
      el.dzMain.textContent = '把文件拖到这里，或点击选择';
      el.dzSub.textContent = MODES[state.mode].acceptText + '，支持多选';
      return;
    }
    var size = state.files.reduce(function (a, f) { return a + f.size; }, 0);
    var jobs = jobFiles().length;
    var assets = state.files.length - jobs;
    el.dzMain.textContent = '已选择 ' + jobs + ' 个待转换文件（' + U.fmtSize(size) + '）' +
      (assets > 0 ? '，附带 ' + assets + ' 个资源文件' : '');
    el.dzSub.textContent = '继续拖入或点击可以追加；切换功能会清空列表';
  }

  function addFiles(list) {
    var added = 0, skipped = 0;
    Array.prototype.slice.call(list).forEach(function (f) {
      if (accepts(f)) {
        var dup = state.files.some(function (x) { return x.name === f.name && x.size === f.size && x.lastModified === f.lastModified; });
        if (!dup) { state.files.push(f); added++; }
      } else {
        skipped++;
      }
    });
    if (skipped) {
      pushResult({
        name: '（已忽略 ' + skipped + ' 个文件）',
        status: 'err',
        message: '当前功能只接受 ' + MODES[state.mode].acceptText
      });
    }
    refreshDropzone();
    updateButtons();
    return added;
  }

  function setProgress(ratio, text) {
    el.progressWrap.hidden = false;
    el.progressBar.style.width = Math.max(0, Math.min(1, ratio)) * 100 + '%';
    if (text != null) el.progressText.textContent = text;
  }

  function pushResult(r) {
    state.results.push(r);
    renderResults();
  }

  function renderResults() {
    el.results.innerHTML = '';
    state.results.forEach(function (r, idx) {
      var li = document.createElement('li');
      li.className = r.status === 'ok' ? 'is-ok' : (r.status === 'err' ? 'is-err' : 'is-work');

      var main = document.createElement('div');
      main.className = 'r-main';
      var name = document.createElement('div');
      name.className = 'r-name';
      name.textContent = r.name;
      main.appendChild(name);

      if (r.message) {
        var meta = document.createElement('div');
        meta.className = 'r-meta ' + (r.status === 'err' ? 'r-err' : 'r-warn');
        meta.textContent = r.message;
        main.appendChild(meta);
      }
      if (r.warnings && r.warnings.length) {
        var w = document.createElement('div');
        w.className = 'r-meta r-warn';
        w.textContent = '提示：' + r.warnings.join('；');
        main.appendChild(w);
      }
      li.appendChild(main);

      var side = document.createElement('div');
      side.className = 'r-side';
      var st = document.createElement('span');
      st.className = 'state';
      st.textContent = r.status === 'ok' ? '成功' : (r.status === 'err' ? '失败' : '处理中');
      side.appendChild(st);

      if (r.blob) {
        var btn = document.createElement('button');
        btn.className = 'btn btn-ghost btn-mini';
        btn.textContent = '下载';
        btn.addEventListener('click', function () { U.download(r.blob, r.outName); });
        side.appendChild(btn);
      }
      li.appendChild(side);
      el.results.appendChild(li);
      if (r.el) r.el = li;
    });
  }

  /* ---------------- 具体转换 ---------------- */

  /* TXT 分章 */
  var CHAPTER_RE = /^\s*(?:正文\s*)?(?:第\s*[0-9零一二三四五六七八九十百千万两]+\s*[章节回卷话篇部集幕]|Chapter\s*[0-9IVXLCivxlc]+|CHAPTER\s*[0-9IVXLCivxlc]+|序章|序言|楔子|引言|前言|后记|尾声|终章|番外[^\n]{0,20})\s*[^\n]{0,40}$/;

  function splitChapters(text) {
    var lines = text.split('\n');
    var marks = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line || line.length > 60) continue;
      if (CHAPTER_RE.test(line)) marks.push({ index: i, title: line });
    }
    // 至少要两个章节标题才算真的分章，否则按长度硬切
    if (marks.length < 2) {
      return chunkByLength(text, 6000);
    }
    var chapters = [];
    if (marks[0].index > 0) {
      var pre = lines.slice(0, marks[0].index).join('\n').trim();
      if (pre) chapters.push({ title: '开始', body: pre });
    }
    for (var k = 0; k < marks.length; k++) {
      var start = marks[k].index + 1;
      var end = k + 1 < marks.length ? marks[k + 1].index : lines.length;
      chapters.push({ title: marks[k].title, body: lines.slice(start, end).join('\n').trim() });
    }
    return chapters;
  }

  function chunkByLength(text, size) {
    var paras = text.split('\n');
    var chapters = [];
    var buf = [];
    var len = 0;
    paras.forEach(function (line) {
      buf.push(line);
      len += line.length + 1;
      if (len >= size) {
        chapters.push({ title: '', body: buf.join('\n').trim(), auto: true });
        buf = [];
        len = 0;
      }
    });
    if (buf.join('').trim()) chapters.push({ title: '', body: buf.join('\n').trim(), auto: true });
    return chapters.filter(function (c) { return c.body; }).map(function (c, i) {
      return { title: '第 ' + (i + 1) + ' 节', body: c.body };
    });
  }

  function textToHtml(body) {
    var lines = body.split('\n');
    var out = [];
    var blankRun = 0;
    lines.forEach(function (line) {
      var t = line.replace(/[ \t\u00a0]+$/g, '');
      if (!t.trim()) { blankRun++; return; }
      blankRun = 0;
      out.push('<p class="indent">' + U.escapeHtml(t) + '</p>');
    });
    return out.join('\n');
  }

  async function runTxt2Epub(file, report) {
    var buf = await U.readBuffer(file);
    var decoded = window.TextDecode.decodeText(new Uint8Array(buf));
    if (decoded.binary) throw new Error('这看起来不是文本文件（含大量二进制字符），请确认文件类型');
    var text = window.TextDecode.normalizeNewlines(decoded.text).replace(/^\uFEFF/, '');
    if (!text.trim()) throw new Error('文件是空的，或编码无法识别');

    var chapters = splitChapters(text);
    report('已识别编码 ' + decoded.encoding + '，分章 ' + chapters.length + ' 节');
    var version = epubVersion();
    var built = await window.EpubWriter.build({
      title: el.optTitle.value.trim() || U.baseName(file.name),
      author: el.optAuthor.value.trim(),
      version: version,
      chapters: chapters.map(function (c, i) {
        return {
          title: c.title || ('第 ' + (i + 1) + ' 节'),
          html: '<h1>' + U.escapeHtml(c.title || ('第 ' + (i + 1) + ' 节')) + '</h1>\n' + textToHtml(c.body)
        };
      }),
      warnings: ['编码：' + decoded.encoding, '共 ' + chapters.length + ' 节', '格式：EPUB ' + version],
      onProgress: function (p) { report(null, p); }
    });
    return built;
  }

  async function runHtml2Epub(file, report, ctx) {
    var buf = await U.readBuffer(file);
    var decoded = window.TextDecode.decodeText(new Uint8Array(buf));
    var htmlText = decoded.text;
    var htmlPath = filePath(file);
    var htmlDir = dirName(htmlPath);

    var assetCount = 0;
    function resolveAsset(href) {
      var target = normPath((htmlDir ? htmlDir + '/' : '') + href);
      var base = target.split('/').pop();
      var pick = ctx.assetIndex[target] || ctx.assetIndex[base] || null;
      if (!pick) return Promise.resolve(null);
      assetCount++;
      return U.readBuffer(pick).then(function (b) {
        var mime = pick.type || '';
        if (!mime) {
          var e = U.extName(pick.name);
          mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp' }[e] || 'application/octet-stream';
        }
        return { bytes: new Uint8Array(b), mime: /^text\/css/.test(mime) ? 'text/css' : mime };
      });
    }

    var prepared = await window.EpubWriter.prepareHtml(htmlText, { resolveAsset: resolveAsset });
    if (!prepared.bodyXml.trim()) throw new Error('这个 HTML 的 <body> 里没有内容');

    var pageTitleEl = /<h1[^>]*>([\s\S]{0,120}?)<\/h1>/i.exec(htmlText);
    var guessed = prepared.docTitle ||
      (pageTitleEl ? pageTitleEl[1].replace(/<[^>]+>/g, '').trim() : '') ||
      U.baseName(file.name);
    var bookTitle = el.optTitle.value.trim() || guessed;

    // 按源页面的标题结构分章；没有可用标题时仍按整篇一个文件输出
    var chapters = (prepared.sections && prepared.sections.length)
      ? prepared.sections
      : [{ title: bookTitle, html: prepared.bodyXml }];

    report('内嵌图片 ' + prepared.images.length + ' 张、样式 ' + (prepared.cssText ? '有' : '无') + '、分章 ' + chapters.length + ' 节');
    var version = epubVersion();
    var built = await window.EpubWriter.build({
      title: bookTitle,
      author: el.optAuthor.value.trim(),
      version: version,
      chapters: chapters,
      images: prepared.images,
      cssText: prepared.cssText,
      warnings: prepared.warnings.concat(['格式：EPUB ' + version, '分章 ' + chapters.length + ' 节']),
      onProgress: function (p) { report(null, p); }
    });
    return built;
  }

  async function runEpub2Html(file, report) {
    var reader = await window.EpubReader.load(file);
    report('《' + reader.title + '》共 ' + reader.chapterCount + ' 章');
    var res = await reader.toHtml({ onProgress: function (p) { report(null, p); } });
    if (!res.chapters) throw new Error('没有读到正文内容');
    res.warnings = res.warnings.concat(['合并 ' + res.chapters + ' 章']);
    return res;
  }

  async function runEpub2Txt(file, report) {
    var reader = await window.EpubReader.load(file);
    report('《' + reader.title + '》共 ' + reader.chapterCount + ' 章');
    var res = await reader.toTxt({ onProgress: function (p) { report(null, p); } });
    res.warnings = res.warnings.concat(['合并 ' + res.chapters + ' 章']);
    return res;
  }

  async function runPdf2Docx(file, report) {
    report('开始解析 PDF（较大文件需要几十秒）');
    return window.PdfDocx.convert(file, {
      onProgress: function (p, text) { report(text || null, p); }
    });
  }

  var RUNNERS = {
    txt2epub: runTxt2Epub,
    html2epub: runHtml2Epub,
    epub2html: runEpub2Html,
    epub2txt: runEpub2Txt,
    pdf2docx: runPdf2Docx
  };

  /* ---------------- 批次执行 ---------------- */

  async function start() {
    var jobs = jobFiles();
    if (state.busy || !jobs.length) return;
    state.busy = true;
    updateButtons();
    state.results = [];
    state.usedNames = {};
    renderResults();

    var mode = state.mode;
    var files = jobs;
    var assetIndex = {};
    state.files.forEach(function (f) {
      assetIndex[filePath(f)] = f;
      assetIndex[f.name] = assetIndex[f.name] || f;
    });
    var ctx = { assetIndex: assetIndex };

    el.progressWrap.hidden = false;
    var total = files.length;
    var okCount = 0, failCount = 0;

    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      pushResult({ name: file.name, status: 'work', message: '准备中…' });
      var rowIndex = state.results.length - 1;

      function report(text, p) {
        var r = state.results[rowIndex];
        if (!r) return;
        if (text != null) r.message = text;
        renderResults();
        var fileRatio = typeof p === 'number' ? p : 0;
        setProgress((i + fileRatio) / total, '第 ' + (i + 1) + ' / ' + total + ' 个：' + file.name);
      }

      setProgress(i / total, '第 ' + (i + 1) + ' / ' + total + ' 个：' + file.name);
      await U.tick();

      try {
        var out = await RUNNERS[mode](file, report, ctx);
        var outName = U.uniqueName(U.baseName(file.name) + '.' + MODES[mode].outExt, state.usedNames);
        state.usedNames[outName] = true;
        var r = state.results[rowIndex];
        r.status = 'ok';
        r.blob = out.blob;
        r.outName = outName;
        r.warnings = (out.warnings || []).slice();
        r.message = U.fmtSize(out.blob.size) + ' · ' + outName;
        okCount++;
      } catch (err) {
        var rr = state.results[rowIndex];
        rr.status = 'err';
        rr.message = (err && err.message) ? err.message : String(err);
        failCount++;
        console.error(err);
      }
      renderResults();
      await U.tick();
    }

    setProgress(1, '完成：成功 ' + okCount + ' 个，失败 ' + failCount + ' 个' + (okCount ? '' : '，请看下方每一条的原因'));
    state.busy = false;
    updateButtons();
  }

  /* ---------------- 事件绑定 ---------------- */

  function bind() {
    el.modeDesc = U.$('#mode-desc');
    el.fileInput = U.$('#file-input');
    el.folderInput = U.$('#folder-input');
    el.folderRow = U.$('#folder-row');
    el.dropzone = U.$('#dropzone');
    el.dzMain = U.$('#dz-main');
    el.dzSub = U.$('#dz-sub');
    el.optEpubMeta = U.$('#opt-epub-meta');
    el.optTitle = U.$('#opt-title');
    el.optAuthor = U.$('#opt-author');
    el.optEpubVersion = U.$('#opt-epub-version');
    el.btnStart = U.$('#btn-start');
    el.btnClear = U.$('#btn-clear');
    el.btnZip = U.$('#btn-zip');
    el.progressWrap = U.$('#progress-wrap');
    el.progressBar = U.$('#progress-bar');
    el.progressText = U.$('#progress-text');
    el.results = U.$('#results');

    // 标签页
    U.$$('.tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        U.$$('.tab').forEach(function (t) {
          t.classList.toggle('tab-active', t === tab);
          t.setAttribute('aria-selected', String(t === tab));
        });
        U.$$('.panel').forEach(function (p) { p.hidden = p.id !== tab.getAttribute('data-target'); });
      });
    });

    // 功能选择
    U.$$('#mode-list .mode').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (state.busy) return;
        state.files = [];
        state.results = [];
        state.usedNames = {};
        renderResults();
        refreshDropzone();
        setMode(btn.getAttribute('data-mode'));
      });
    });

    // EPUB 版本切换：按钮写回隐藏下拉框的值（原有 id 保留）
    U.$$('#opt-epub-ver .ver-opt').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (state.busy) return;
        var ver = btn.getAttribute('data-epub-version') === '2' ? '2' : '3';
        if (el.optEpubVersion) {
          el.optEpubVersion.value = ver;
          el.optEpubVersion.dispatchEvent(new Event('change', { bubbles: true }));
        }
        U.$$('#opt-epub-ver .ver-opt').forEach(function (b) {
          b.setAttribute('aria-pressed', String(b.getAttribute('data-epub-version') === ver));
        });
      });
    });

    // 上传
    el.dropzone.addEventListener('click', function () { el.fileInput.click(); });
    el.dropzone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.fileInput.click(); }
    });
    el.fileInput.addEventListener('change', function () {
      addFiles(el.fileInput.files);
      el.fileInput.value = '';
    });
    el.folderInput.addEventListener('change', function () {
      addFiles(el.folderInput.files);
      el.folderInput.value = '';
    });
    U.$('#btn-folder').addEventListener('click', function () { el.folderInput.click(); });

    ['dragenter', 'dragover'].forEach(function (ev) {
      el.dropzone.addEventListener(ev, function (e) {
        e.preventDefault();
        el.dropzone.classList.add('dragover');
      });
    });
    ['dragleave', 'dragend'].forEach(function (ev) {
      el.dropzone.addEventListener(ev, function () { el.dropzone.classList.remove('dragover'); });
    });
    el.dropzone.addEventListener('drop', async function (e) {
      e.preventDefault();
      el.dropzone.classList.remove('dragover');
      var dt = e.dataTransfer;
      if (!dt) return;
      var entries = Array.prototype.slice.call(dt.items || []);
      var hasDir = entries.some(function (it) { return it.webkitGetAsEntry && it.webkitGetAsEntry() && it.webkitGetAsEntry().isDirectory; });
      if (!hasDir) { addFiles(dt.files); return; }

      // 拖入文件夹：递归读出所有文件，并保留相对路径
      var collected = [];
      async function walk(entry, path) {
        if (entry.isFile) {
          var f = await new Promise(function (res, rej) { entry.file(res, rej); });
          try { Object.defineProperty(f, 'webkitRelativePath', { value: path + f.name }); } catch (err) { /* 忽略 */ }
          collected.push(f);
        } else if (entry.isDirectory) {
          var reader = entry.createReader();
          var batch;
          do {
            batch = await new Promise(function (res, rej) { reader.readEntries(res, rej); });
            for (var i = 0; i < batch.length; i++) await walk(batch[i], path + entry.name + '/');
          } while (batch.length);
        }
      }
      for (var i = 0; i < entries.length; i++) {
        var en = entries[i].webkitGetAsEntry && entries[i].webkitGetAsEntry();
        if (en) await walk(en, '');
      }
      addFiles(collected);
    });

    el.btnStart.addEventListener('click', start);
    el.btnClear.addEventListener('click', function () {
      if (state.busy) return;
      state.files = [];
      state.results = [];
      state.usedNames = {};
      refreshDropzone();
      renderResults();
      updateButtons();
      el.progressWrap.hidden = true;
      el.progressBar.style.width = '0';
    });
    el.btnZip.addEventListener('click', async function () {
      var items = state.results.filter(function (r) { return r.blob; })
        .map(function (r) { return { name: r.outName || r.name, blob: r.blob }; });
      if (!items.length) return;
      el.btnZip.disabled = true;
      var old = el.btnZip.textContent;
      el.btnZip.textContent = '打包中…';
      try {
        var zipBlob = await U.makeZip(items);
        U.download(zipBlob, '转换结果-' + items.length + '个文件.zip');
      } catch (e) {
        alert('打包失败：' + e.message);
      }
      el.btnZip.textContent = old;
      el.btnZip.disabled = false;
    });

    setMode('txt2epub');
    refreshDropzone();
    renderResults();
    updateButtons();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
