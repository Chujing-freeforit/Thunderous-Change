/* ffmpeg.wasm 单线程内核的加载与调用
   - 核心文件放在 vendor/ffmpeg/ 下，运行时用 fetch + blob URL 加载，绝不走 CDN
   - 懒加载：只有真正要转码时才会下载约 31 MB 的核心
   - 只能单线程：Neocities / GitHub Pages 设不了 COOP/COEP，多线程版依赖 SharedArrayBuffer */
(function (global) {
  'use strict';

  var CORE_DIR = 'vendor/ffmpeg/';
  var state = {
    instance: null,
    loading: null,
    error: null,
    loadedBytes: 0,
    totalBytes: 0,
    listeners: []
  };

  function emit() {
    var snapshot = getStatus();
    state.listeners.forEach(function (fn) {
      try { fn(snapshot); } catch (e) { /* 忽略 */ }
    });
  }

  function getStatus() {
    return {
      loaded: !!state.instance,
      loading: !!state.loading,
      loadedBytes: state.loadedBytes,
      totalBytes: state.totalBytes,
      error: state.error
    };
  }

  function onChange(fn) {
    state.listeners.push(fn);
    fn(getStatus());
  }

  /* 带进度的 fetch -> blob URL */
  async function fetchToBlobURL(url, mime) {
    var resp = await fetch(url, { cache: 'force-cache' });
    if (!resp.ok) throw new Error('核心文件下载失败：' + url + '（HTTP ' + resp.status + '）');
    var total = Number(resp.headers.get('content-length') || 0);
    if (!resp.body || !resp.body.getReader) {
      var buf = new Uint8Array(await resp.arrayBuffer());
      state.loadedBytes += buf.length;
      emit();
      return URL.createObjectURL(new Blob([buf], { type: mime }));
    }
    var reader = resp.body.getReader();
    var chunks = [];
    var received = 0;
    while (true) {
      var step = await reader.read();
      if (step.done) break;
      chunks.push(step.value);
      received += step.value.length;
      state.loadedBytes += step.value.length;
      emit();
    }
    var all = new Uint8Array(received);
    var pos = 0;
    chunks.forEach(function (c) { all.set(c, pos); pos += c.length; });
    // 预估值偏小时按实际传输量校正
    if (state.loadedBytes > state.totalBytes) state.totalBytes = state.loadedBytes;
    emit();
    return URL.createObjectURL(new Blob([all], { type: mime }));
  }

  async function load() {
    if (state.instance) return state.instance;
    if (state.loading) return state.loading;
    if (!global.FFmpegWASM || !global.FFmpegWASM.FFmpeg) {
      throw new Error('缺少 vendor/ffmpeg/ffmpeg.js，无法加载转码核心');
    }
    state.error = null;
    state.loadedBytes = 0;
    state.totalBytes = 0;
    // core.js 约 110 KB，wasm 约 30.6 MB
    state.totalBytes = 115000 + 32130697;
    emit();

    state.loading = (async function () {
      var ffmpeg = new global.FFmpegWASM.FFmpeg();
      var logs = [];
      ffmpeg.on('log', function (e) {
        logs.push(e && e.message || '');
        if (logs.length > 60) logs.shift();
      });
      ffmpeg.lastLogs = function () { return logs.slice(-12).join('\n'); };

      var coreURL = await fetchToBlobURL(CORE_DIR + 'ffmpeg-core.js', 'text/javascript');
      var wasmURL = await fetchToBlobURL(CORE_DIR + 'ffmpeg-core.wasm', 'application/wasm');
      emit();
      await ffmpeg.load({ coreURL: coreURL, wasmURL: wasmURL, classWorkerURL: undefined });
      state.instance = ffmpeg;
      state.loading = null;
      emit();
      return ffmpeg;
    })();

    try {
      return await state.loading;
    } catch (e) {
      state.loading = null;
      state.error = e && e.message ? e.message : String(e);
      emit();
      throw new Error('转码核心加载失败：' + state.error +
        '（首次使用需要能访问本站的 vendor/ffmpeg/ffmpeg-core.wasm）');
    }
  }

  var QUALITY_VORBIS = {
    standard: 3,   // ≈112 kbps
    high: 5,       // ≈160 kbps
    higher: 7,     // ≈224 kbps
    max: 9         // ≈320 kbps
  };

  function buildArgs(srcName, outName, opts) {
    var base = ['-hide_banner', '-i', srcName, '-vn', '-map_metadata', '0'];
    if (opts.target === 'ogg') {
      var q = QUALITY_VORBIS[opts.quality];
      if (q == null) q = 5;
      return base.concat(['-c:a', 'libvorbis', '-q:a', String(q), outName]);
    }
    // mp3：LAME VBR q2 ≈ 190 kbps
    return base.concat(['-c:a', 'libmp3lame', '-q:a', '2', outName]);
  }

  function buildFallbackArgs(srcName, outName, opts) {
    var base = ['-hide_banner', '-i', srcName, '-vn', '-c:a'];
    if (opts.target === 'ogg') return base.concat(['vorbis', '-strict', '-2', '-q:a', '5', outName]);
    return base.concat(['mp3', '-q:a', '2', outName]);
  }

  /* 转码：input Uint8Array -> output Uint8Array
     opts: { target: 'ogg'|'mp3', quality: 'standard'|'high'|'higher'|'max', srcExt } */
  async function transcode(inputBytes, opts, onProgress) {
    var ffmpeg = await load();
    var tag = Math.random().toString(36).slice(2, 8);
    var srcExt = opts.srcExt || 'mp3';
    var inName = 'in-' + tag + '.' + srcExt;
    var outName = 'out-' + tag + '.' + opts.target;

    var progressHandler = function (e) {
      if (onProgress && typeof e.progress === 'number') {
        onProgress(Math.max(0, Math.min(1, e.progress)), e.time ? Math.round(e.time / 1000000) : 0);
      }
    };
    ffmpeg.on('progress', progressHandler);

    try {
      await ffmpeg.writeFile(inName, inputBytes);
      var code = await ffmpeg.exec(buildArgs(inName, outName, opts));
      if (code !== 0) {
        // 某些核心构建缺少 libvorbis / libmp3lame 时退到原生编码器
        code = await ffmpeg.exec(buildFallbackArgs(inName, outName, opts));
        if (code !== 0) {
          throw new Error('转码失败（ffmpeg 退出码 ' + code + '）：\n' + (ffmpeg.lastLogs ? ffmpeg.lastLogs() : ''));
        }
      }
      var data = await ffmpeg.readFile(outName);
      if (!data || !data.length) throw new Error('转码没有产生输出文件');
      return data instanceof Uint8Array ? data : new Uint8Array(data);
    } finally {
      try { ffmpeg.off('progress', progressHandler); } catch (e) { /* 忽略 */ }
      try { await ffmpeg.deleteFile(inName); } catch (e) { /* 忽略 */ }
      try { await ffmpeg.deleteFile(outName); } catch (e) { /* 忽略 */ }
    }
  }

  /* 把任意音频转成 flac（仅测试用的辅助能力，页面上不暴露） */
  async function toFlac(inputBytes, srcExt) {
    var ffmpeg = await load();
    var tag = Math.random().toString(36).slice(2, 8);
    var inName = 'x-' + tag + '.' + srcExt;
    var outName = 'x-' + tag + '.flac';
    await ffmpeg.writeFile(inName, inputBytes);
    var code = await ffmpeg.exec(['-hide_banner', '-i', inName, '-vn', '-c:a', 'flac', outName]);
    if (code !== 0) throw new Error('生成 flac 失败：' + (ffmpeg.lastLogs ? ffmpeg.lastLogs() : ''));
    var data = await ffmpeg.readFile(outName);
    try { await ffmpeg.deleteFile(inName); } catch (e) { /* 忽略 */ }
    try { await ffmpeg.deleteFile(outName); } catch (e) { /* 忽略 */ }
    return data;
  }

  global.FFmpegHost = {
    load: load,
    getStatus: getStatus,
    onChange: onChange,
    transcode: transcode,
    toFlac: toFlac,
    QUALITY_VORBIS: QUALITY_VORBIS
  };
})(window);
