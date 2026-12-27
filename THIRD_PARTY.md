# 第三方组件与分发范围

源码包只收录本项目所选源文件、工作区锁文件、配置和文档，不包含 npm 依赖、编译程序、用户工程或系统字体。npm 依赖以 package-lock.json 记录为准；桌面外壳引用见 apps/desktop-win/VlogCut.csproj。

本地 Windows 包包含 Node.js、FFmpeg、FFprobe、.NET、WebView2 相关文件、打包后的前后端依赖及预设。打包会收集部分 npm 声明与 FFmpeg 附件，但这不是完整的再分发材料。公开二进制之前，需逐项确认实际构建版本和对应许可、通知、对应源码或获取方式、图标及 LUT 来源，并确认发布者具有分发权。未完成前只生成内部验证包。不要把 npm 包装器的许可当成它下载的二进制许可。

桌面端原创图标 `apps/desktop-win/vlogcut.ico` 由本项目自带的 `apps/studio/public/logo.svg` 直接渲染生成（MIT）。五个 master-presets 色表与本项目 packages/core/src/lut.ts 的 generateBuiltinCubeLutContent 输出逐一核对一致。

公开便携版与安装程序（`.exe`）均不分发 FFmpeg / FFprobe，首次按用户选择下载上游原包；其他组件声明见安装/解压目录 `licenses`。Windows 安装程序使用 Inno Setup（Inno Setup License，允许免费分发与开源再打包）构建，默认当前用户目录安装且在升级/卸载时保留 `projects/`。详见 [Windows 说明](WINDOWS.md)。

## 开源方法论与技能规范借鉴声明

VlogCut 本地剪辑知识库（`assets/editorial-knowledge/styles/` 与 `modules/`）及防冲突路由架构在严格遵循本地优先、零本地模型与 MIT 开源原则的前提下，独立重编译并吸收了以下开源项目的部分方法论思路（不含上游二进制、付费模块、第三方运行时脚本或框架代码）：

- **`heygen-com/hyperframes`**（Apache License 2.0）：网关式按需路由表、参考片只提炼语法不抄内容的伦理原则、量化外观与 `BANNED` 默认黑名单、H.264 暗部径向防色带经验、人机编辑同步与确定性 `Fix:` 校验提示思路。
- **`0xhughs/director-skills`**（MIT License）：单主多辅（1 Primary + 0–3 Supporting）路由结构、视觉连续性圣经（人物/地点/色调锚点）与缺料补镜三层提示词拆解法。
- **`ConardLi/garden-skills`**（MIT License）：OpenFilm 视觉词典启发、画面与声音双默认坑检查、三方向风格帧预览、长片第 1 章 Anchor 验收、信息图源证据核验以及防二次母带压缩与音效授权台账纪律。
- **`Vincentwei1021/mg-styles-15`**（MIT License）：OpenFilm 视觉语汇扩展、可检验的 `Signature features` 与 `Creative seed` 分离模板、以及制作→独立审片→定向修订闭环。

