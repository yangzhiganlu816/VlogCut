# 第三方组件与分发范围

源码包只收录本项目所选源文件、工作区锁文件、配置和文档，不包含 npm 依赖、编译程序、用户工程或系统字体。npm 依赖以 package-lock.json 记录为准；桌面外壳引用见 apps/desktop-win/VlogCut.csproj。

本地 Windows 包包含 Node.js、FFmpeg、FFprobe、.NET、WebView2 相关文件、打包后的前后端依赖及预设。打包会收集部分 npm 声明与 FFmpeg 附件，但这不是完整的再分发材料。公开二进制之前，需逐项确认实际构建版本和对应许可、通知、对应源码或获取方式、图标及 LUT 来源，并确认发布者具有分发权。未完成前只生成内部验证包。不要把 npm 包装器的许可当成它下载的二进制许可。

本次源码发布不含旧桌面 ICO。五个 master-presets 色表与本项目 packages/core/src/lut.ts 的 generateBuiltinCubeLutContent 输出逐一核对一致。

公开便携版与本地构建包不同：不分发 FFmpeg / FFprobe，首次按用户选择下载上游原包；其他组件声明见解压目录 licenses。详见 [Windows 说明](WINDOWS.md)。
