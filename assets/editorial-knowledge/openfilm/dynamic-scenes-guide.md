# OpenFilm 原生动态场景开发指南（HTML / Canvas / SVG / WebGL）

- **目的**：指导外部 Agent 直接编写可编辑、确定性、非破坏性的 OpenFilm 风格动态场景，并与实拍视频混合编排。
- **证据级别**：OpenFilm 上游公开协议与 VlogCut 源码实现核验（`protocol_and_source_verified`）
- **来源参考**：OpenFilm 官方仓库 `https://github.com/openfilm/openfilm`（`README.md`、`SPEC.md`）及 VlogCut 源码（`packages/core/src/types.ts`、`packages/core/src/film-html.ts`、`packages/media/src/scene-rasterizer.ts`、`packages/server/src/intelligence/scenes.ts`）。
- **证据边界**：本条目明确区分 OpenFilm 上游公开规范与 VlogCut 工程扩展能力；所有函数名、属性名及校验行为均核自上述公开仓库协议与当前工程源码，严禁将 VlogCut 专属扩展字段误述为 OpenFilm 上游通用标准。

## 一、OpenFilm 上游公开协议（`https://github.com/openfilm/openfilm`）

依据 OpenFilm 上游 `README.md` 与 `SPEC.md`：
1. **主清单 `film.html` 与 `<section>` 轨道模型**：`<body>` 内的 `<section>` 元素即时间线轨道（最先出现的 `<section>` 叠在最上方），其内包含 `<video>`、`<audio>`、`<img>`、`<iframe>` 与 `<div>`，通过 `src="...#t=in,out"` 与 `at="..."` 控制入出点与定位。
2. **画幅声明 `<meta name="viewport">`**: 通过 `<meta name="viewport" content="width=..., height=...">` 声明舞台 CSS 像素尺寸（上游缺省时默认 `1920 × 1080`，但在 VlogCut 中为必填校验项）。
3. **确定性逐帧接口 `window.film`**：
   ```js
   window.film = {
     // 可选：异步资源准备 Promise；上游 SPEC.md 建议显式调用 document.fonts.load(...)，而非仅依赖 document.fonts.ready
     ready: Promise.all([document.fonts.load('600 48px "Inter"')]),
     // 必填：给定本地时间 t（秒），确定性绘制对应帧（可返回 Promise；上游亦支持 frame(t, how)）
     frame(t) { /* 更新 DOM / Canvas / SVG / WebGL */ }
   };
   ```
4. **禁止非确定性时间源**：严禁使用自由运行的 `requestAnimationFrame`、`Date.now()`、`new Date()`、`Math.random()` 或未受控 CSS 无限循环动画；画面全部状态须是 `t` 的纯函数。
5. **非破坏性 `overrides` 基础字段**：上游协议在 `film.html` 中通过 JSON `overrides` 保存非破坏性修改，包含 `at`（CSS 选择器）、`text`、`style`、`t`（时间区间覆盖）及 `fade`（`[in, out]` 线性淡入淡出）。

## 二、VlogCut 工程扩展（非 OpenFilm 上游原生规范）

依据 VlogCut 源码 `types.ts`、`film-html.ts`、`scene-rasterizer.ts` 与 `scenes.ts`：
1. **强制契约与选择器扩展**：`inspectSceneContract` 校验时要求**必须显式声明** `<meta name="viewport" content="width=..., height=...">` 与 `window.film.frame(...)`（`scene.validate` 与 `scene.create_editable` 均依赖二者），并采集 `#id` 与 VlogCut 扩展属性 `[data-edit-key="..."]`（最多 60 个）作为可编辑锚点。
2. **`ClipOverride` DOM 扩展字段（`types.ts` / `scene-rasterizer.ts`）**：在上游 `at`、`text`、`style`、`t`、`fade` 基础上，VlogCut `buildOverridesScript` 额外支持 `hidden`、`visible`、`transform`、`classAdd`、`classRemove`、`attrs`。
3. **`film.html` 元数据与属性扩展（`film-html.ts`）**：支持 `<meta name="vlogcut-{fps,markers,range,profile,protections,creation-state}">` 与 `data-kind`、`data-role`、`data-origin`、`data-edit-lock`、`data-fade-in`、`data-fade-out` 等工程属性。
4. **渲染、回退与服务端工具链（`scene-rasterizer.ts` / `scenes.ts`）**：
   - `HeadlessSceneRenderer` 通过本地 Chromium CDP（`--headless=new`）加载场景，并行等待 `document.fonts.ready` 与 `window.film.ready`，支持序列渲染与 `rasterizeFrame` 单帧 PNG 预览；设置 `VLOGCUT_NO_BROWSER=1`（或无可用浏览器）时自动回退 FFmpeg `lavfi` RGBA 占位渲染。
   - 服务端提供 `scene.validate`、`scene.create_editable`、`scene.update_overrides`、`scene.preview_frame` 与 `storyboard.preview`，将动态场景以 `<iframe src="scenes/demo.html#t=in,out">` 挂载到叠加轨，修改文本/样式优先写 `overrides` 并抽单帧核查，实拍视频始终保留在 FFmpeg/NVENC 原生视频轨。

## 适用条件

适合需要精确排版、结构化信息图、代码驱动数据可视化或可交互改字标题的叠加场景，并与实拍轨道混合编排。必须能写出纯函数式 `window.film.frame(t)` 与显式 `viewport`；不可用于替代本应原生解码的实拍视频流。

## 反例与禁止

- 禁止使用 `requestAnimationFrame`、`Date.now()`、`Math.random()` 等非确定性时间源。
- 禁止把 `[data-edit-key]`、`visible`、`classAdd`、`scene.preview_frame` 等 VlogCut 扩展误作 OpenFilm 上游标准。
- 禁止用 PPT 卡片套模板或无数据出处绘制图表，禁止提前烘焙不可改字视频或把实拍走浏览器逐帧渲染。

## 来源参考

- OpenFilm 上游公开协议：`https://github.com/openfilm/openfilm`（`README.md`、`SPEC.md`：`film.html`、`<section>` 轨道、`viewport`、`window.film.frame(t)`、`window.film.ready`、`overrides`）。
- VlogCut 本地实现核验：`packages/core/src/types.ts`（`ClipOverride`）、`packages/core/src/film-html.ts`（`vlogcut-*` 元数据与属性）、`packages/media/src/scene-rasterizer.ts`（`inspectSceneContract`、`buildOverridesScript`、`HeadlessSceneRenderer`、`VLOGCUT_NO_BROWSER=1`）、`packages/server/src/intelligence/scenes.ts`（`scene.validate`、`scene.create_editable`、`scene.update_overrides`、`scene.preview_frame`）。

## 证据边界

1. 上游协议条款仅以 `https://github.com/openfilm/openfilm` 公开规范为限；任何扩展属性与工具操作名均严格标注为 VlogCut 工程实现（`protocol_and_source_verified`）。
2. 当环境开启 `VLOGCUT_NO_BROWSER=1` 或缺少 Chromium 时，`HeadlessSceneRenderer` 仅输出 FFmpeg 占位图（`usedBrowser: false`），此时不可将其当作真实前端视觉验收依据。
