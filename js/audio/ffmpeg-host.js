/* ffmpeg.wasm 单线程内核的加载与调用
   - 站内文件：vendor/ffmpeg/ffmpeg-core.js（114 KB）+ ffmpeg-core.wasm.gz（9.8 MB gzip，
     浏览器解压后约 31 MB）。压缩存放是为了能传上 GitHub（单文件 25 MB 上限）。
   - 站内取不到（404 / 体积不符）时，改从 jsDelivr 上同一个仓库取同一份文件，
     加载路径会通过 getStatus().source 暴露给界面（'local' / 'cdn'），不静默。
   - 两种都失败才报错，错误里带上两条来源各自的原因。
   - 懒加载：只有真正要转码时才会开始下载核心。
   - 只能单线程：Neocities / GitHub Pages 设不了 COOP/COEP，多线程版依赖 SharedArrayBuffer */
(function (global) {
  'use strict';

  var CORE_DIR = 'vendor/ffmpeg/';
  var CDN_DIR = 'https://cdn.jsdelivr.net/gh/Chujing-freeforit/Thunderous-Change@main/vendor/ffmpeg/';
  var CORE_JS = 'ffmpeg-core.js';
  var CORE_GZ = 'ffmpeg-core.wasm.gz';
  var CORE_WASM = 'ffmpeg-core.wasm';

  // 用于进度条预估；实际值按传输量校正
  var CORE_JS_BYTES = 114673;
  var CORE_GZ_BYTES = 10228358;
  var MIN_WASM_BYTES = 20 * 1024 * 1024; // 解压后不到 20 MB 就是残缺文件

  var state = {
    instance: null,
    loading: null,
    error: null,
    source: null,      // 'local' | 'cdn'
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
      source: state.source,
      loadedBytes: state.loadedBytes,
      totalBytes: state.totalBytes,
      error: state.error
    };
  }

  function onChange(fn) {
    state.listeners.push(fn);
    fn(getStatus());
  }

  function blobURL(bytes, mime) {
    return URL.createObjectURL(new Blob([bytes], { type: mime }));
  }

  /* 带进度的 fetch -> Uint8Array */
  async function fetchBytes(url) {
    var resp;
    try {
      resp = await fetch(url, { cache: 'force-cache' });
    } catch (e) {
      throw new Error('网络不可达');
    }
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    if (!resp.body || !resp.body.getReader) {
      var buf = new Uint8Array(await resp.arrayBuffer());
      state.loadedBytes += buf.length;
      emit();
      return buf;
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
      if (state.loadedBytes > state.totalBytes) state.totalBytes = state.loadedBytes;
      emit();
    }
    var all = new Uint8Array(received);
    var pos = 0;
    chunks.forEach(function (c) { all.set(c, pos); pos += c.length; });
    emit();
    return all;
  }

  /* .gz 解开；若服务器自己加了 Content-Encoding: gzip，fetch 已经解压过，按魔数判断 */
  async function maybeGunzip(bytes) {
    if (!(bytes[0] === 0x1f && bytes[1] === 0x8b)) return bytes;
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('这个浏览器不支持 DecompressionStream，解不开 .wasm.gz');
    }
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function checkWasm(bytes) {
    if (!bytes || bytes.length < MIN_WASM_BYTES) {
      throw new Error('体积不符（只有 ' + (bytes ? bytes.length : 0) + ' 字节，可能没传完整）');
    }
    return bytes;
  }

  /* 先站内、后 CDN，拿到可用 wasm 就返回 { bytes, source } */
  async function resolveCoreWasm() {
    var localErr = null;

    state.source = 'local';
    state.loadedBytes = CORE_JS_BYTES;
    state.totalBytes = CORE_JS_BYTES + CORE_GZ_BYTES;
    emit();
    try {
      var gz = await fetchBytes(CORE_DIR + CORE_GZ);
      return { bytes: checkWasm(await maybeGunzip(gz)), source: 'local' };
    } catch (e) {
      localErr = e.message;
    }

    // 站内不可用：改从 CDN 取同一份文件（压缩包优先，也接受裸 wasm）
    state.source = 'cdn';
    state.loadedBytes = CORE_JS_BYTES;
    state.totalBytes = CORE_JS_BYTES + CORE_GZ_BYTES;
    emit();
    var cdnErrs = [];
    var candidates = [CORE_GZ, CORE_WASM];
    for (var i = 0; i < candidates.length; i++) {
      try {
        var raw = await fetchBytes(CDN_DIR + candidates[i]);
        return { bytes: checkWasm(await maybeGunzip(raw)), source: 'cdn' };
      } catch (e2) {
        cdnErrs.push(e2.message);
        state.loadedBytes = CORE_JS_BYTES;
        emit();
      }
    }
    throw new Error('站内 ' + CORE_DIR + CORE_GZ + ' 取不到（' + localErr +
      '），CDN 上的同一份文件也取不到（' + cdnErrs[cdnErrs.length - 1] +
      '）。请检查网络，或把 ffmpeg-core.wasm.gz 放回 vendor/ffmpeg/ 再重试');
  }

  async function load() {
    if (state.instance) return state.instance;
    if (state.loading) return state.loading;
    if (!global.FFmpegWASM || !global.FFmpegWASM.FFmpeg) {
      throw new Error('缺少 vendor/ffmpeg/ffmpeg.js，无法加载转码核心');
    }
    state.error = null;
    state.source = null;
    state.loadedBytes = 0;
    state.totalBytes = CORE_JS_BYTES + CORE_GZ_BYTES;
    emit();

    state.loading = (async function () {
      var ffmpeg = new global.FFmpegWASM.FFmpeg();
      var logs = [];
      ffmpeg.on('log', function (e) {
        logs.push(e && e.message || '');
        if (logs.length > 60) logs.shift();
      });
      ffmpeg.lastLogs = function () { return logs.slice(-12).join('\n'); };

      var coreURL = blobURL(await fetchBytes(CORE_DIR + CORE_JS), 'text/javascript');
      var core = await resolveCoreWasm();
      state.source = core.source;
      var wasmURL = blobURL(core.bytes, 'application/wasm');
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
      throw new Error('转码核心加载失败：' + state.error);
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
