/* 音乐板块：拖拽/多选/整个文件夹 → 逐文件处理 → 逐条结果 + 总进度 + zip 打包 */
(function () {
  'use strict';

  var U = window.Util;
  var HARD_LIMIT = 200 * 1024 * 1024; // 超过直接拒绝，避免把标签页撑爆
  var SOFT_LIMIT = 50 * 1024 * 1024;  // 超过给提示
  var ACCEPT = ['.ncm', '.mp3', '.flac', '.ogg'];

  var state = {
    files: [],
    results: [],
    usedNames: {},
    busy: false,
    action: 'keep',
    quality: 'high'
  };
  var el = {};
  var coreStatus = { loaded: false, loading: false, source: null, loadedBytes: 0, totalBytes: 0, error: null };

  var ACTION_HINT = {
    keep: '',
    ogg: '',
    mp3: ''
  };

  function extOf(name) { return U.extName(name); }

  function baseOf(name) {
    var b = U.baseName(name);
    return b.replace(/[\\/:*?"<>|]/g, '_').trim() || 'output';
  }

  /* ---------------- 界面 ---------------- */

  function sourceLabel(s) {
    return s === 'cdn' ? 'CDN（jsDelivr）' : '站内';
  }

  function renderCoreStatus() {
    if (!el.coreStatus) return;
    if (coreStatus.loading) {
      el.coreStatus.hidden = false;
      var total = coreStatus.totalBytes || 0;
      var pct = total ? Math.min(100, (coreStatus.loadedBytes / total) * 100) : 0;
      el.coreStatus.innerHTML =
        '<div class="core-text">正在从' + sourceLabel(coreStatus.source) + '加载转码核心：' +
        (coreStatus.loadedBytes / 1048576).toFixed(1) + ' / ' + (total / 1048576).toFixed(1) + ' MB' +
        '（' + pct.toFixed(0) + '%）· 只需要加载一次</div>' +
        '<div class="progress"><div class="progress-bar" style="width:' + pct.toFixed(1) + '%"></div></div>';
      return;
    }
    if (coreStatus.error) {
      el.coreStatus.hidden = false;
      el.coreStatus.innerHTML = '<div class="core-text core-err">核心加载失败：' + U.escapeHtml(coreStatus.error) + '</div>';
      return;
    }
    if (coreStatus.loaded) {
      el.coreStatus.hidden = false;
      el.coreStatus.innerHTML = '<div class="core-text core-ok">转码核心已就绪（单线程 ffmpeg.wasm · ' +
        sourceLabel(coreStatus.source) + '）</div>';
      return;
    }
    el.coreStatus.hidden = true;
  }

  function refreshDropzone() {
    if (!state.files.length) {
      el.dzMain.textContent = '把音频文件或文件夹拖到这里，或点击选择';
      el.dzSub.textContent = '支持 .ncm / .mp3 / .flac / .ogg，可多选，也可以选整个文件夹';
      el.bigNote.hidden = true;
    } else {
      var size = state.files.reduce(function (a, f) { return a + f.size; }, 0);
      el.dzMain.textContent = '已选择 ' + state.files.length + ' 个文件（' + U.fmtSize(size) + '）';
      el.dzSub.textContent = '继续拖入或点击可以追加；清空列表可以重来';
      var big = state.files.filter(function (f) { return f.size > SOFT_LIMIT; });
      if (big.length) {
        el.bigNote.hidden = false;
        el.bigNote.textContent = '注意：有 ' + big.length + ' 个文件超过 50 MB（最大 ' +
          U.fmtSize(Math.max.apply(null, big.map(function (f) { return f.size; }))) +
          '）。浏览器要把整个文件读进内存，转码会很慢，手机上有失败风险；超过 200 MB 会直接拒绝。';
      } else {
        el.bigNote.hidden = true;
      }
    }
    updateButtons();
  }

  function updateButtons() {
    el.btnStart.disabled = state.busy || !state.files.length;
    el.btnClear.disabled = state.busy || !state.files.length;
    el.btnZip.hidden = state.busy || state.results.filter(function (r) { return r.blob; }).length < 2;
  }

  function setProgress(ratio, text) {
    el.progressWrap.hidden = false;
    el.progressBar.style.width = Math.max(0, Math.min(1, ratio)) * 100 + '%';
    if (text != null) el.progressText.textContent = text;
  }

  function pushResult(r) {
    state.results.push(r);
    render();
    return state.results.length - 1;
  }

  function render() {
    el.results.innerHTML = '';
    state.results.forEach(function (r) {
      var li = document.createElement('li');
      li.className = r.status === 'ok' ? 'is-ok' : (r.status === 'err' ? 'is-err' : 'is-work');

      var main = document.createElement('div');
      main.className = 'r-main';
      var name = document.createElement('div');
      name.className = 'r-name';
      name.textContent = r.name;
      main.appendChild(name);

      if (r.status === 'work') {
        var bar = document.createElement('div');
        bar.className = 'r-bar';
        var fill = document.createElement('i');
        fill.style.width = Math.round((r.ratio || 0) * 100) + '%';
        bar.appendChild(fill);
        main.appendChild(bar);
      }

      var meta = document.createElement('div');
      meta.className = 'r-meta ' + (r.status === 'err' ? 'r-err' : (r.warn ? 'r-warn' : ''));
      if (r.message) meta.textContent = r.message;
      main.appendChild(meta);

      if (r.warnings && r.warnings.length) {
        var w = document.createElement('div');
        w.className = 'r-meta r-warn';
        w.textContent = '提示：' + r.warnings.join('；');
        main.appendChild(w);
      }
      li.appendChild(main);

      var side = document.createElement('div');
      side.className = 'r-side';
      if (r.status === 'work') {
        var st = document.createElement('span');
        st.className = 'state';
        st.textContent = Math.round((r.ratio || 0) * 100) + '%';
        side.appendChild(st);
      } else {
        var st2 = document.createElement('span');
        st2.className = 'state';
        st2.textContent = r.status === 'ok' ? '成功' : '失败';
        side.appendChild(st2);
      }
      if (r.blob) {
        var btn = document.createElement('button');
        btn.className = 'btn btn-ghost btn-mini';
        btn.textContent = '下载';
        btn.addEventListener('click', function () { U.download(r.blob, r.outName); });
        side.appendChild(btn);
      }
      (r.extras || []).forEach(function (x) {
        var b2 = document.createElement('button');
        b2.className = 'btn btn-ghost btn-mini';
        b2.textContent = x.label;
        b2.addEventListener('click', function () { U.download(x.blob, x.name); });
        side.appendChild(b2);
      });
      li.appendChild(side);
      el.results.appendChild(li);
    });
  }

  function addFiles(list) {
    var added = 0, skipped = 0;
    Array.prototype.slice.call(list).forEach(function (f) {
      var ext = '.' + extOf(f.name);
      if (ACCEPT.indexOf(ext) < 0) { skipped++; return; }
      var dup = state.files.some(function (x) {
        return x.name === f.name && x.size === f.size && x.lastModified === f.lastModified;
      });
      if (!dup) { state.files.push(f); added++; }
    });
    if (skipped) {
      pushResult({ name: '（已忽略 ' + skipped + ' 个文件）', status: 'err', message: '只接受 .ncm / .mp3 / .flac / .ogg' });
    }
    refreshDropzone();
    return added;
  }

  /* ---------------- 处理流程 ---------------- */

  function reportProgress(rowIndex, ratio, text) {
    var r = state.results[rowIndex];
    if (!r) return;
    r.status = 'work';
    r.ratio = ratio;
    if (text) r.message = text;
    render();
  }

  async function handleNcm(file, action, rowIndex) {
    var dec = await window.Ncm.decryptFile(file, {
      onProgress: function (p, text) { reportProgress(rowIndex, p * 0.6, text); }
    });
    var base = baseOf(file.name);
    var extras = [];
    if (dec.cover) {
      var cExt = dec.cover.mime === 'image/png' ? 'png' : (dec.cover.mime === 'image/gif' ? 'gif' : 'jpg');
      extras.push({
        label: '封面',
        name: base + '.cover.' + cExt,
        blob: new Blob([dec.cover.bytes], { type: dec.cover.mime })
      });
    }
    var warnings = dec.warnings.slice();
    if (dec.meta) {
      warnings.push('歌曲信息：' + dec.meta.title + (dec.meta.artistText ? ' — ' + dec.meta.artistText : '') +
        (dec.meta.album ? '（' + dec.meta.album + '）' : '') +
        (dec.meta.durationMs ? '，' + (dec.meta.durationMs / 1000).toFixed(0) + ' 秒' : ''));
    }

    var target = action;
    if (target === 'mp3' && dec.format === 'mp3') target = 'keep';

    if (target === 'keep') {
      reportProgress(rowIndex, 0.95, '输出原始格式');
      var ext = dec.format === 'bin' ? 'bin' : dec.format;
      return {
        blob: new Blob([dec.audio], { type: dec.format === 'mp3' ? 'audio/mpeg' : (dec.format === 'flac' ? 'audio/flac' : 'application/octet-stream') }),
        suffix: '.' + ext,
        extras: extras,
        warnings: warnings,
        note: '内部格式 ' + dec.format + '，未转码'
      };
    }

    reportProgress(rowIndex, 0.65, '准备转码');
    var out = await window.FFmpegHost.transcode(dec.audio, {
      target: target, quality: state.quality, srcExt: dec.format === 'bin' ? 'mp3' : dec.format
    }, function (p, seconds) {
      reportProgress(rowIndex, 0.65 + p * 0.33, '转码中 ' + Math.round(p * 100) + '%' +
        (seconds ? '（已处理 ' + seconds + ' 秒音频）' : ''));
    });
    return {
      blob: new Blob([out], { type: target === 'ogg' ? 'audio/ogg' : 'audio/mpeg' }),
      suffix: '.' + target,
      extras: extras,
      warnings: warnings.concat([dec.format + ' → ' + target + '（有损重编码）']),
      note: '来自 .ncm（内部 ' + dec.format + '）'
    };
  }

  async function handleAudio(file, action, rowIndex) {
    var srcExt = extOf(file.name);
    var target = action;
    var warnings = [];

    if (target === 'keep' || (target === srcExt)) {
      reportProgress(rowIndex, 0.9, '原样输出');
      var buf0 = await U.readBuffer(file);
      return {
        blob: new Blob([buf0], { type: file.type || 'audio/' + srcExt }),
        suffix: '.' + srcExt,
        extras: [],
        warnings: target === 'keep' ? [] : ['本来就是 ' + srcExt.toUpperCase() + '，已原样输出，没有重复编码'],
        note: '未转码'
      };
    }

    var bytes = new Uint8Array(await U.readBuffer(file));
    reportProgress(rowIndex, 0.05, '读取完成，准备转码');
    var out = await window.FFmpegHost.transcode(bytes, {
      target: target, quality: state.quality, srcExt: srcExt
    }, function (p, seconds) {
      reportProgress(rowIndex, 0.05 + p * 0.93, '转码中 ' + Math.round(p * 100) + '%' +
        (seconds ? '（已处理 ' + seconds + ' 秒音频）' : ''));
    });
    return {
      blob: new Blob([out], { type: target === 'ogg' ? 'audio/ogg' : 'audio/mpeg' }),
      suffix: '.' + target,
      extras: [],
      warnings: warnings.concat([srcExt + ' → ' + target + (target === 'ogg' ? '（libvorbis 有损）' : '（LAME 有损 ≈190 kbps）')]),
      note: '转码完成'
    };
  }

  async function start() {
    if (state.busy || !state.files.length) return;
    state.busy = true;
    updateButtons();
    state.results = [];
    state.usedNames = {};
    render();

    var action = state.action;
    var files = state.files.slice();
    var total = files.length;
    var ok = 0, fail = 0;
    el.progressWrap.hidden = false;

    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      var rowIndex = pushResult({ name: file.name, status: 'work', ratio: 0, message: '准备中…' });
      setProgress(i / total, '第 ' + (i + 1) + ' / ' + total + ' 个：' + file.name);
      await U.tick();

      var t0 = performance.now();
      try {
        if (file.size > HARD_LIMIT) {
          throw new Error('文件 ' + U.fmtSize(file.size) + ' 超过 200 MB，浏览器端无法安全处理，请用桌面工具');
        }
        var res;
        var ext = extOf(file.name);
        if (ext === 'ncm') res = await handleNcm(file, action, rowIndex);
        else res = await handleAudio(file, action, rowIndex);

        var outName = U.uniqueName(baseOf(file.name) + res.suffix, state.usedNames);
        state.usedNames[outName] = true;
        var r = state.results[rowIndex];
        r.status = 'ok';
        r.ratio = 1;
        r.blob = res.blob;
        r.outName = outName;
        r.extras = (res.extras || []).map(function (x) {
          x.name = U.uniqueName(x.name, state.usedNames);
          state.usedNames[x.name] = true;
          return x;
        });
        r.warnings = res.warnings || [];
        var secs = ((performance.now() - t0) / 1000).toFixed(1);
        r.message = U.fmtSize(res.blob.size) + ' · ' + outName + ' · ' + res.note + ' · 用时 ' + secs + ' 秒';
        ok++;
      } catch (err) {
        var rr = state.results[rowIndex];
        rr.status = 'err';
        rr.ratio = 1;
        rr.message = (err && err.message) ? err.message : String(err);
        fail++;
        console.error(err);
      }
      render();
      setProgress((i + 1) / total, '已完成 ' + (i + 1) + ' / ' + total + ' 个');
      await U.tick();
    }

    setProgress(1, '完成：成功 ' + ok + ' 个，失败 ' + fail + ' 个' + (ok ? '' : '，请看下方每一条的原因'));
    state.busy = false;
    updateButtons();
  }

  /* ---------------- 事件 ---------------- */

  /* 格式卡片与 #audio-action 的同步：卡片的 data-action 写回原来的 select，
     再派发 change，复用下面既有的取值 / 显示逻辑，不另写一套状态。 */
  function syncActionCards() {
    if (!el.actionCards) return;
    el.actionCards.forEach(function (card) {
      card.setAttribute('aria-pressed', String(card.getAttribute('data-action') === el.action.value));
    });
  }

  async function bind() {
    el.action = U.$('#audio-action');
    el.qualityWrap = U.$('#audio-quality-wrap');
    el.quality = U.$('#audio-quality');
    el.actionHint = U.$('#audio-action-hint');
    el.dropzone = U.$('#a-dropzone');
    el.dzMain = U.$('#a-dz-main');
    el.dzSub = U.$('#a-dz-sub');
    el.fileInput = U.$('#a-file-input');
    el.folderInput = U.$('#a-folder-input');
    el.btnFolder = U.$('#a-btn-folder');
    el.btnStart = U.$('#a-btn-start');
    el.btnClear = U.$('#a-btn-clear');
    el.btnZip = U.$('#a-btn-zip');
    el.progressWrap = U.$('#a-progress-wrap');
    el.progressBar = U.$('#a-progress-bar');
    el.progressText = U.$('#a-progress-text');
    el.coreStatus = U.$('#a-core-status');
    el.bigNote = U.$('#a-big-note');
    el.results = U.$('#a-results');
    el.actionCards = U.$$('#a-mode-list .mode');
    if (!el.dropzone) return;

    el.action.addEventListener('change', function () {
      state.action = el.action.value;
      el.qualityWrap.hidden = state.action !== 'ogg';
      el.actionHint.textContent = ACTION_HINT[state.action] || '';
      syncActionCards();
    });
    el.quality.addEventListener('change', function () { state.quality = el.quality.value; });
    state.action = el.action.value;
    state.quality = el.quality.value;
    el.qualityWrap.hidden = state.action !== 'ogg';
    el.actionHint.textContent = ACTION_HINT[state.action] || '';
    syncActionCards();

    el.actionCards.forEach(function (card) {
      card.addEventListener('click', function () {
        if (state.busy) return;
        var v = card.getAttribute('data-action');
        if (!v || el.action.value === v) return;
        el.action.value = v;
        el.action.dispatchEvent(new Event('change'));
      });
    });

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
    el.btnFolder.addEventListener('click', function () { el.folderInput.click(); });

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
      var items = Array.prototype.slice.call(dt.items || []);
      var hasDir = items.some(function (it) {
        var en = it.webkitGetAsEntry && it.webkitGetAsEntry();
        return en && en.isDirectory;
      });
      if (!hasDir) { addFiles(dt.files); return; }

      var collected = [];
      async function walk(entry, path) {
        if (entry.isFile) {
          var f = await new Promise(function (res, rej) { entry.file(res, rej); });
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
      for (var i = 0; i < items.length; i++) {
        var en = items[i].webkitGetAsEntry && items[i].webkitGetAsEntry();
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
      render();
      el.progressWrap.hidden = true;
      el.progressBar.style.width = '0';
      updateButtons();
    });
    el.btnZip.addEventListener('click', async function () {
      var items = [];
      state.results.forEach(function (r) {
        if (r.blob) items.push({ name: r.outName || r.name, blob: r.blob });
        (r.extras || []).forEach(function (x) { items.push({ name: x.name, blob: x.blob }); });
      });
      if (!items.length) return;
      el.btnZip.disabled = true;
      var old = el.btnZip.textContent;
      el.btnZip.textContent = '打包中…';
      try {
        // 音频已压缩过，STORE 更快
        var zipBlob = await U.makeZip(items, { compression: 'STORE' });
        U.download(zipBlob, '音频处理结果-' + items.length + '个文件.zip');
      } catch (e) {
        alert('打包失败：' + e.message);
      }
      el.btnZip.textContent = old;
      el.btnZip.disabled = false;
    });

    if (window.FFmpegHost) window.FFmpegHost.onChange(function (s) {
      coreStatus = s;
      renderCoreStatus();
    });

    refreshDropzone();
    render();
    updateButtons();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
