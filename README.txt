================================================================
在线工具站 README
纯静态 · 浏览器内处理 · 可直接上传 Neocities / GitHub Pages
================================================================

一、这是什么
----------------------------------------------------------------
一个不需要任何后端的静态网站。所有转换都由访问者浏览器里的
JavaScript / WebAssembly 完成，文件不会上传到服务器（页面里也有同样说明）。

两个板块，功能都已实现：

  [音乐]
    1) 拆 .ncm           纯 JS 解密，还原内部原本的 mp3 / flac；能读出
                         歌曲信息与封面（封面可单独下载，也随 zip 打包）
    2) mp3 / flac → ogg  用站内自带的 ffmpeg.wasm 单线程核心 + libvorbis
                         可选质量档：标准 ≈112 / 较高 ≈160 / 高 ≈224 / 极高 ≈320 kbps
    3) flac → mp3        LAME VBR q2（约 190 kbps），有损
    4) 批量              多选或整个文件夹，逐条状态 + 总进度，单条失败不中断整批，
                         结果可打包成 zip，同名输出自动加 " (2)" 不覆盖

  [电子书]
    1) TXT  → EPUB       自动分章，识别 UTF-8 / GBK / GB18030 / UTF-16
    2) HTML → EPUB       图片内嵌、CSS 内联，脚本/表单/iframe 会被移除
    3) EPUB → HTML       按 spine 顺序合并成单个 HTML，图片转 data URI
    4) EPUB → TXT        按阅读顺序抽纯文本，保留章节标题
    5) 文字型 PDF → DOCX 用 pdf.js 抽文字层，前端生成 .docx

明确不做的两件事（页面里也标注了）：
  - MOBI / AZW3：需要 Kindle 专有工具链，请用 Calibre 桌面版或 kindlegen
  - 扫描件 OCR：PDF → DOCX 只抽 PDF 自带的文字层，扫描书页是图片，
    需要 OCRmyPDF + Tesseract 这类本地工具


二、目录结构与体积
----------------------------------------------------------------
在线工具站/
  index.html               页面结构（左栏导航 + 右栏内容）
  README.txt               本文件
  css/style.css            全站样式（纸张/工作台质感，含手机端适配）
  js/
    app.js                 电子书板块交互：功能切换、批量队列、进度、下载、zip
    util.js                通用工具：下载、体积格式化、同名改名、zip 打包、data URI
    text-decode.js         TXT 编码识别（BOM / UTF-8 / GBK / GB18030）
    epub-writer.js         EPUB 生成：OPF、nav、ncx、章节 XHTML、图片抽取、CSS 内联
    epub-reader.js         EPUB 解析：OPF/spine 读取、CSS 与图片内联、转 HTML/TXT
    pdf-docx.js            PDF 文字层抽取 + 分段重组 + 生成 DOCX（懒加载 pdf.js/docx）
    audio/
      aes.js               AES-128 解密（纯 JS，用于 .ncm 的密钥区与元数据区）
      ncm.js               .ncm 解析与音频解密（RC4 KSA + 逐字节异或）
      ffmpeg-host.js       ffmpeg.wasm 单线程核心的懒加载与转码封装
      audio-panel.js       音乐板块交互：处理方式、质量档位、队列、进度、zip
  vendor/                 全部第三方库，站内自带，不走 CDN
                          （唯一例外：转码核心的 CDN 兜底，见第七节）
    jszip.min.js           95 KB   ZIP 读写（EPUB 与 zip 打包）
    docx.umd.js            725 KB  生成 .docx（仅在 PDF→DOCX 时加载）
    pdf.min.js             368 KB  pdf.js 主库（仅在 PDF→DOCX 时加载）
    pdf.worker.min.js      1.1 MB  pdf.js 的 Web Worker（同上下载）
    cmaps/                 145 KB  pdf.js 的日中韩字符映射表（29 个 .bcmap）
    ffmpeg/                9.87 MB  ffmpeg.wasm 单线程核心
      ffmpeg.js            @ffmpeg/ffmpeg 的 UMD 加载器（约 4 KB）
      814.ffmpeg.js        加载器的工作线程分块（约 3 KB，必须与上面同目录）
      ffmpeg-core.js       约 110 KB
      ffmpeg-core.wasm.gz  9.8 MB（转码核心，gzip 存放，浏览器内解压后约 30.6 MB）
  _check/                 视觉核对截图（仅用于比对排版，上传前可删除，删了不影响功能）

体积（实测）：
  - 整个站点：12.40 MB / 50 个文件（不含 _check/）
  - 首屏（打开页面就会下载）：约 231 KB / 14 个请求
  - 第一次用 PDF→DOCX：额外 +约 2.2 MB（pdf.js + worker + docx）
  - 第一次音频转码：额外 +9.75 MB（ffmpeg 核心压缩包，只下一次，之后走缓存；
    浏览器内解压后约占 30.6 MB 内存）

为什么核心要懒加载：9.75 MB 的压缩包也不该压在首屏。页面打开时不加载任何 wasm，
只有点了「开始处理」且处理方式不是「拆出原格式」时才下载。


三、本地怎么预览（重要）
----------------------------------------------------------------
必须用本地 HTTP 服务打开，不能双击 index.html：
在 file:// 下浏览器会限制 fetch、Web Worker 与 wasm 加载，
PDF 与音频转码会直接报错。

任选一种方式（都在站点根目录里执行）：

  1) 有 Node.js：
       npx --yes http-server -p 8080 -c-1
     或
       npx --yes serve -l 8080 .

  2) 有 Python 3：
       python -m http.server 8080

  3) VS Code：装 Live Server 插件，右键 index.html → Open with Live Server

然后浏览器打开：http://localhost:8080
停止服务：命令行里按 Ctrl + C。

注意：本站用到的 wasm 核心较大，如果本地服务器不支持范围请求或缓存，
首次转码会重新下载 9.75 MB，属于正常现象（不是 bug）。


四、上传到 Neocities
----------------------------------------------------------------
免费账号即可。免费账号的限制：1 GB 空间、不能绑定自定义域名、
不能自定义响应头（所以任何依赖 COOP/COEP 的功能都用不了——本站刻意
只用不需要这些响应头的实现：ffmpeg 单线程版）。

  1) 注册并登录，进入 Dashboard
  2) 打开「上传 / Upload」，把下列内容原样拖进去（保留目录层级）：
       index.html
       README.txt（可选）
       css/  js/  vendor/
  3) 上传完成后访问 https://你的站点名.neocities.org/
     （index.html 必须在根目录，子目录结构不能改）
  4) 以后更新：重新上传被改动的文件，同名会覆盖

提示：核心文件是 vendor/ffmpeg/ffmpeg-core.wasm.gz（9.75 MB，gzip 存放）。
免费站的文件类型白名单里没有 .wasm；如果 .gz 也被拒，站内就没有核心，页面会
自动改从 CDN 取同一份文件（状态栏会写明「CDN（jsDelivr）」），功能照样可用，
只是第一次转码需要联网。想把核心留在站内，改用命令行工具上传（官方 Ruby CLI
`neocities` 或 `neocities-cli`），或先传其余文件、再单独补这一个。


五、上传到 GitHub Pages
----------------------------------------------------------------
  1) 新建仓库（public），把本站所有文件放到仓库根目录
     （也可以放在 docs/ 目录，后面选对应目录）
  2) 仓库 → Settings → Pages
       Source: Deploy from a branch
       Branch: main / (root) 或 /docs
  3) 保存后等 1～2 分钟，访问 https://你的用户名.github.io/仓库名/
  4) 站内所有路径都是相对路径，放在 /仓库名/ 这种子路径下也能正常工作

注意：核心压缩包 9.75 MB，直接用网页上传器拖进去就行（网页上传单文件上限
25 MB），不需要命令行。GitHub 对单文件本身的上限是 100 MB，本站远低于它。
同一份文件也放在 jsDelivr 上做兜底（见第七节「转码」），
地址是仓库里的 vendor/ffmpeg/ffmpeg-core.wasm.gz。

如果以后新增了以下划线开头的文件或目录，需要在根目录补一个空的
.nojekyll 文件，否则 Jekyll 会忽略它们。当前版本不需要。


六、以后要改哪里
----------------------------------------------------------------
  想改的东西                        改这个文件
  --------------------------------  ------------------------------------
  页面文案、板块结构、按钮          index.html
  颜色、间距、手机端样式            css/style.css
  电子书：新增/调整一个转换功能     js/app.js（MODES 加配置，RUNNERS 加实现，
                                    index.html 的 .mode-grid 加按钮）
  音乐：处理方式 / 质量档位         js/audio/audio-panel.js（ACTION_HINT、
                                    handleNcm、handleAudio）
  .ncm 解析与解密算法               js/audio/ncm.js（AES 在 js/audio/aes.js）
  ffmpeg 参数（码率、编码器）       js/audio/ffmpeg-host.js（buildArgs）
  文件名规则、下载、zip 打包        js/util.js
  TXT 编码识别                      js/text-decode.js
  EPUB 生成规则 / 元数据 / 样式     js/epub-writer.js
  EPUB 解析与抽取规则               js/epub-reader.js
  PDF 分段规则、DOCX 版式           js/pdf-docx.js
  升级第三方库                      替换 vendor/ 下同名文件
                                    （pdf.min.js 与 pdf.worker.min.js 版本必须一致；
                                     ffmpeg.js / 814.ffmpeg.js / ffmpeg-core.* 必须同目录）

常见的小改动举例：
  - TXT 分章规则：js/app.js 里的 CHAPTER_RE 正则
  - EPUB 正文缩进/行距：js/epub-writer.js 里的 BASE_CSS
  - DOCX 字体（默认宋体）：js/pdf-docx.js 里的 FONT 常量
  - 转 ogg 的质量档：js/audio/ffmpeg-host.js 里的 QUALITY_VORBIS，
    界面文案在 index.html 的 #audio-quality
  - 转 mp3 的码率：js/audio/ffmpeg-host.js 的 buildArgs 里
    `-c:a libmp3lame -q:a 2`（数字越小码率越低）


七、音乐功能是怎么实现的
----------------------------------------------------------------
1) .ncm 解密（纯 JS，js/audio/aes.js + js/audio/ncm.js）
   文件结构：
     "CTENFDAM" 头 | 2 字节 | key 长度 + AES 加密的 RC4 密钥 |
     meta 长度 + AES 加密的 JSON | 9 字节 | 封面长度 + 封面 | 逐字节异或的音频
   处理步骤：
     - key 区每个字节异或 0x64，再用 AES-128-ECB 解密，去掉 17 字节前缀，
       得到 RC4 密钥；用 RC4 的 KSA 生成 256 字节 keybox。
     - meta 区每个字节异或 0x63，base64 解码后 AES 解密，去掉 "music:" 前缀，
       得到 JSON（歌名/歌手/专辑/码率/时长/格式）。
     - 跳过 9 字节后读封面长度与封面（JPEG / PNG），剩下的全部是音频。
     - 音频按 256 字节循环异或还原，再用文件头判断真实格式（ID3/0xFFEx → mp3，
       fLaC → flac），不盲信 meta 里的 format。
   速度：10 MB 的文件约 0.05 秒，全程不加载 wasm。

2) 转码（js/audio/ffmpeg-host.js）
   - 核心是 @ffmpeg/core 0.12.x 的 **单线程** 构建，放在 vendor/ffmpeg/。
     多线程版依赖 SharedArrayBuffer，需要 COOP/COEP 响应头，Neocities 与
     GitHub Pages 都给不了，所以不能用。
   - 加载方式：fetch 把 ffmpeg-core.js 与 ffmpeg-core.wasm.gz 读成 ArrayBuffer，
     压缩包用 DecompressionStream 在浏览器里解开（先看魔数，服务器自己压过的
     就直接用），再各自转成 blob: URL 交给 FFmpeg.load({ coreURL, wasmURL })，
     wasm 的 blob 类型固定是 application/wasm。这样部署在子目录或不同域名下
     都不会有路径问题。
   - 为什么压缩存放：裸 wasm 有 30.6 MB，超过 GitHub 网页上传的 25 MB 上限；
     gzip 后 9.75 MB，能直接传上去，浏览器解压只多花约 0.1 秒。
   - 回退：站内取不到核心（404，或解压后不到 20 MB）时，自动改用
     https://cdn.jsdelivr.net/gh/Chujing-freeforit/Thunderous-Change@main/vendor/ffmpeg/
     上的同一份文件（先试 .wasm.gz，再试裸 .wasm），走的还是同一条 blob URL 路径。
     这次用的是站内还是 CDN，会显示在「转码核心已就绪（… · 站内 / CDN）」；
     两个来源都失败时，错误提示会把两边的失败原因分别写出来，不静默跳过。
   - 命令：
       ogg： -i in.mp3 -vn -map_metadata 0 -c:a libvorbis -q:a <3|5|7|9> out.ogg
       mp3： -i in.flac -vn -map_metadata 0 -c:a libmp3lame -q:a 2 out.mp3
     如果核心构建缺少对应编码器，会自动退回 ffmpeg 原生 vorbis / mp3 编码器。
   - 进度来自 ffmpeg 的 progress 事件（按音频时长百分比），逐文件显示。

3) 批量与失败处理
   - 队列串行执行，每条一行状态；某条抛错只标记该行失败，继续下一条。
   - 超过 50 MB 给提示，超过 200 MB 直接拒绝（浏览器内存有限）。
   - 结果按「原文件名 + 新扩展名」输出，重名自动加 " (2)"；
     封面等附加产物也按同样规则命名，并一起进 zip（zip 用 STORE，
     因为音频已经压缩过，再压只是浪费 CPU）。

4) 实测（桌面端 Chromium，真实文件）
   - 拆 .ncm：9.3 MB / 3 分 52 秒 → 0.05～0.1 秒，输出 mp3 与独立脚本逐字节一致
   - mp3(320k) → ogg q5：3 分 52 秒 → 4.0～4.4 秒，8.87 MB → 4.30 MB
   - mp3(320k) → ogg q5：1 分 22 秒 → 1.7 秒
   - flac(15.4 MB) → mp3：1.6～1.8 秒，输出 1.9 MB
   - 与现成 ogg 对比：时长 232.5 秒 = 232.5 秒，波形相关系数 0.993
   - 核心首次加载：9.75 MB（解压后 30.6 MB），本机 0.3～0.4 秒；10 Mbps 宽带约 8 秒

5) 已知限制
   - 手机/低配设备上转码慢 3～10 倍，且可能因内存不足失败
   - 一次只处理一个文件（串行），不能并行抢占内存
   - 只认标准 .ncm 结构；其它私有加密容器会明确报错，不会输出损坏文件
   - 封面只在有内嵌图片时提供；没有元数据时仍能正常解密音频


八、浏览器要求
----------------------------------------------------------------
  - Chrome / Edge 90+、Firefox 113+、Safari 16.4+（不支持 IE）
  - 需要 WebAssembly（音频转码）、Web Worker（PDF/ffmpeg）、
    Blob / URL.createObjectURL（下载）、TextDecoder（GBK 识别）、
    DecompressionStream（解开站内的 ffmpeg-core.wasm.gz）
  - 手机可以正常打开和操作；但大文件（PDF、30 MB 以上的音频）在手机上
    更容易卡顿或失败，建议单个文件 50 MB 以内


九、其它说明与已知限制
----------------------------------------------------------------
  - 隐私：没有后端、没有统计脚本；站内能取到转码核心时不会发出任何第三方请求
    （只有站内核心缺失、回退到 CDN 时才会去 jsDelivr 取那一份 wasm，状态栏会
    写明「CDN（jsDelivr）」）。文件只在当前标签页的内存里处理，结果通过 Blob 下载
  - EPUB 输出可选 EPUB 3（默认）或 EPUB 2：
      EPUB 3 = OPF 3.0 + nav.xhtml，另附 toc.ncx 兼容老阅读器
      EPUB 2 = OPF 2.0，只用 toc.ncx 做目录、不生成 nav.xhtml，
               章节文件用 XHTML 1.1 声明（正文内容与 EPUB 3 版逐字节相同）
    两种版本的正文、样式一致，mimetype 都按规范作为第一个条目且不压缩
  - HTML → EPUB 引用的图片/CSS：与 HTML 同目录时请用「选择整个文件夹」；
    只选单个 HTML 时按文件名匹配，深层子目录可能找不到，页面会提示
    「找不到图片，已移除」而不是整体失败
  - HTML → EPUB 里的 http(s) 外链图片会尝试抓取（需要网络且对方允许跨域），
    失败时保留原链接并提示
  - EPUB → HTML/TXT 会丢复杂排版：分栏、脚注位置、部分 CSS 会降级
  - PDF → DOCX 不做版面还原：不保留分栏、表格线、图片位置，只保留文字顺序
    与分段；扫描件会明确报错提示需要 OCR
  - 音频只做「解密 + 转码」，不写入在线数据库信息，也不修改原始文件

电子书实测（桌面端 Chromium）：
  TXT → EPUB      27 KB / 24 章            约 0.1 秒
  TXT → EPUB      1.7 MB / 400 章          约 0.5 秒
  HTML → EPUB     2 图 + 外部 CSS          约 0.1 秒
  EPUB → HTML     24 章                    约 0.1 秒
  EPUB → TXT      24 章                    约 0.1 秒
  PDF → DOCX      8 页                     约 0.2 秒
  PDF → DOCX      40 页                    约 0.3 秒
  PDF → DOCX      200 页 / 26.8 万字       约 0.7 秒
