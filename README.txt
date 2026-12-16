================================================================
本地在线工具站 README
纯静态 · 浏览器内处理 · 可直接上传 Neocities / GitHub Pages
================================================================

一、这是什么
----------------------------------------------------------------
一个不需要任何后端的静态网站。所有转换都由访问者浏览器里的
JavaScript 完成，文件不会上传到服务器（页面底部有同样的说明）。

当前版本包含两个板块：

  [音乐]  —— 占位（即将上线），只有说明文字，未接功能，不加载 wasm
  [电子书] —— 已完整可用：
      1) TXT  → EPUB   自动分章，识别 UTF-8 / GBK / GB18030 / UTF-16
      2) HTML → EPUB   图片内嵌、CSS 内联，脚本/表单/iframe 会被移除
      3) EPUB → HTML   按 spine 顺序合并成单个 HTML，图片转 data URI
      4) EPUB → TXT    按阅读顺序抽纯文本，保留章节标题
      5) 文字型 PDF → DOCX  用 pdf.js 抽文字层，前端生成 .docx

明确不做的两件事（页面里也标注了）：
  - MOBI / AZW3：需要 Kindle 专有工具链，请用 Calibre 桌面版或 kindlegen
  - 扫描件 OCR：PDF → DOCX 只抽 PDF 自带的文字层，扫描书页是图片，
    需要 OCRmyPDF + Tesseract 这类本地工具


二、目录结构
----------------------------------------------------------------
在线工具站/
  index.html               页面结构（含音乐占位板块、能力边界说明）
  README.txt               本文件
  css/
    style.css              全站样式（含手机端适配）
  js/
    app.js                 页面交互：板块切换、文件选择、批量队列、进度、下载、zip
    util.js                通用工具：下载、体积格式化、同名改名、zip 打包、data URI
    text-decode.js         TXT 编码识别（BOM / UTF-8 / GBK / GB18030）
    epub-writer.js         EPUB 生成：OPF、nav、ncx、章节 XHTML、图片抽取、CSS 内联
    epub-reader.js         EPUB 解析：OPF/spine 读取、CSS 与图片内联、转 HTML/TXT
    pdf-docx.js            PDF 文字层抽取 + 分行分行合并 + 生成 DOCX
  vendor/                 全部第三方库，站内自带，不走 CDN
    jszip.min.js           ZIP 读写（EPUB 本质是 zip）
    docx.umd.js            生成 .docx
    pdf.min.js             pdf.js 主库（legacy 构建）
    pdf.worker.min.js      pdf.js 的 Web Worker
    cmaps/                 pdf.js 的中日韩字符映射表（29 个 .bcmap，约 145 KB）

总体积约 2.5 MB / 41 个文件，最大单文件是 vendor/pdf.worker.min.js（约 1.1 MB），
远低于 Neocities 的容量与单文件限制。


三、本地怎么预览（重要）
----------------------------------------------------------------
必须用本地 HTTP 服务打开，不能双击 index.html：
在 file:// 下浏览器会限制 fetch、Web Worker 与部分 wasm 加载，
PDF 与 EPUB 相关功能会直接报错。

任选一种方式（都在“在线工具站”这个目录里执行）：

  1) 有 Node.js：
       npx --yes http-server -p 8080 -c-1
     或
       npx --yes serve -l 8080 .

  2) 有 Python 3：
       python -m http.server 8080

  3) VS Code：装 Live Server 插件，右键 index.html → Open with Live Server

然后浏览器打开：http://localhost:8080

停止服务：命令行里按 Ctrl + C。


四、上传到 Neocities
----------------------------------------------------------------
免费账号即可，注意免费账号的限制：1 GB 空间、不能绑定自定义域名、
不能自定义响应头（所以任何依赖 COOP/COEP 的功能都用不了——本站已
刻意只使用不需要这些响应头的实现）。

  1) 注册并登录，进入 Dashboard
  2) 打开 “上传 / Upload”，把下列内容原样拖进去（保留目录层级）：
       index.html
       README.txt（可选，不影响访问）
       css/  js/  vendor/
  3) 上传完成后访问 https://你的站点名.neocities.org/
     （子目录结构不能改，index.html 必须在根目录）
  4) 以后更新：重新上传被改动的文件即可，同名文件会覆盖

提示：vendor/cmaps 里有 29 个小文件，如果网页上传界面一次拖太多，
可以分几次上传，或直接用命令行工具。


五、上传到 GitHub Pages
----------------------------------------------------------------
  1) 新建一个仓库（public），把本站所有文件放到仓库根目录
     （也可以放在 docs/ 目录，后面选对应目录即可）
  2) 仓库 → Settings → Pages
       Source: Deploy from a branch
       Branch: main / (root) 或 /docs
  3) 保存后等 1～2 分钟，访问 https://你的用户名.github.io/仓库名/
  4) 站内所有路径都是相对路径，放在 /仓库名/ 这种子路径下也能正常工作

如果以后新增了以下划线开头的文件或目录，需要在根目录补一个空的
.nojekyll 文件，否则 Jekyll 会忽略它们。当前版本不需要。


六、以后要改哪里
----------------------------------------------------------------
  想改的东西                        改这个文件
  --------------------------------  ------------------------------------
  页面文案、板块结构、按钮          index.html
  颜色、间距、手机端样式            css/style.css
  新增/调整一个转换功能             js/app.js（MODES 里加配置，
                                    RUNNERS 里加实现，index.html 的
                                    .mode-grid 里加一个按钮）
  文件名规则、下载、zip 打包        js/util.js
  TXT 编码识别                      js/text-decode.js
  EPUB 生成的目录/元数据/样式       js/epub-writer.js
  EPUB 解析与抽取规则               js/epub-reader.js
  PDF 分段规则、DOCX 版式           js/pdf-docx.js
  升级第三方库                      直接替换 vendor/ 下的同名文件
                                    （pdf.js 主库与 worker 版本必须一致）

常见的小改动举例：
  - 想改 TXT 分章的规则：js/app.js 里的 CHAPTER_RE 正则
  - 想改「第 N 章」之外还认哪些标题：同上
  - 想改 EPUB 里的正文缩进/行距：js/epub-writer.js 里的 BASE_CSS
  - 想改 DOCX 的字体（默认宋体）：js/pdf-docx.js 里的 FONT 常量


七、音乐功能后续补全（预留说明）
----------------------------------------------------------------
这次音乐板块只做了占位：页面上有说明和「即将上线」标记，但没有加载
任何 wasm，也没有把 ffmpeg 核心放进站点，目的是把站点体积控制在 2.5 MB。

以后要接上，按下面这份清单补：

  1) 放入转码核心（必须单线程版）
       vendor/ffmpeg/ffmpeg-core.js
       vendor/ffmpeg/ffmpeg-core.wasm
     来源：@ffmpeg/core 0.12.x 的单线程构建（约 25～32 MB）。
     不要用多线程版：它依赖 SharedArrayBuffer，而 Neocities 与
     GitHub Pages 都无法设置 COOP/COEP 响应头，多线程版会直接失败。

  2) 放入加载器
       vendor/ffmpeg/ffmpeg.js        （@ffmpeg/ffmpeg 的 UMD 构建）
     加载方式：先用 fetch 把 core.js / core.wasm 取成 ArrayBuffer，
     再转成 blob: URL 传给 FFmpeg 的 load({ coreURL, wasmURL })；
     这样在子目录部署、不同域名下都不会有路径问题。

  3) 新增逻辑文件（建议）
       js/audio/ffmpeg-loader.js      懒加载核心、显示首次下载进度
       js/audio/ncm.js                .ncm 拆包（纯 JS：AES-128-ECB + RC4
                                      密钥盒 + 逐字节异或，输出 mp3/flac）
       js/audio/audio-modes.js        mp3→ogg、批量队列、zip 打包
     然后在 js/app.js 的 MODES / RUNNERS 里注册，按钮加到 index.html。

  4) 页面挂载位置
       index.html 里 <section id="panel-music"> 内的 <div class="card soon">
       —— 把这块占位内容替换成真正的功能区（拖拽区、进度、结果列表），
       说明文字（单线程原因、预计耗时、不支持项）建议保留。
       CSS 里可复用 .card / .dropzone / .results / .progress 这些现成样式。

  5) 记得同步更新本 README 的「总体积」与「速度提示」：
     单线程转码明显慢于本地软件，参考值：一首 4 分钟的歌约 20～60 秒，
     首次使用还要额外下载 25 MB 以上的核心文件。

  6) 批量与命名规则保持不变：逐条显示成功/失败与原因，单条失败不中断整批，
     结果打包成一个 zip，同名输出自动加 " (2)" 不覆盖
     （util.js 里的 uniqueName 已经实现这套规则，可直接复用）。


八、浏览器要求
----------------------------------------------------------------
  - Chrome / Edge 90+、Firefox 90+、Safari 15+（不支持 IE）
  - GBK/GB18030 识别依赖浏览器内置的 TextDecoder，主流浏览器都支持；
    极老的浏览器会退回 UTF-8 容错解码，可能出现乱码
  - 手机可以正常打开和操作；但大文件（尤其 PDF）在手机上更容易卡顿，
    建议单本 50 MB 以内


九、其它说明与已知限制
----------------------------------------------------------------
  - 隐私：没有后端、没有统计脚本、没有第三方请求；文件只在当前标签页
    的内存里处理，结果通过 Blob 下载
  - EPUB 输出是 EPUB 3（同时附带 toc.ncx 兼容老阅读器），mimetype 按规范
    作为第一个条目且不压缩
  - HTML → EPUB 里引用的图片/CSS：与 HTML 同目录或子目录时，请用
    「选择整个文件夹」选进来；只选单个 HTML 时按文件名匹配，深层子目录
    可能找不到，页面会给出「找不到图片，已移除」之类的提示而不是失败
  - HTML → EPUB 里的 http(s) 外链图片会尝试抓取（需要网络且对方允许跨域），
    失败时保留原链接并提示
  - EPUB → HTML/TXT 会丢复杂排版：分栏、脚注位置、部分 CSS 效果会降级为
    纯文字或普通链接
  - PDF → DOCX 不做版面还原：不保留分栏、表格线、图片位置，只保留文字顺序
    与分段；表格会被抽成按行排列的文字
  - 扫描件/图片型 PDF 会明确报错提示需要 OCR，不会假装成功
  - 一次选很多文件时按顺序逐个处理，处理完可以逐个下载，也可以「打包下载
    全部 (zip)」

实测耗时参考（桌面版 Chromium，仅表示量级；手机通常慢 3～10 倍）：
  TXT → EPUB      27 KB / 24 章             约 0.1 秒
  TXT → EPUB      1.7 MB / 400 章           约 0.5 秒
  HTML → EPUB     含 2 张图 + 外部 CSS      约 0.1 秒
  EPUB → HTML     24 章                     约 0.1 秒
  EPUB → TXT      24 章                     约 0.1 秒
  PDF → DOCX      8 页                      约 0.2 秒
  PDF → DOCX      40 页                     约 0.3 秒
  PDF → DOCX      200 页 / 26.8 万字        约 0.7 秒
