---
name: vlogcut
description: 通过 VlogCut MCP 在 {{AGENT_LABEL}} 中检查本地素材、组织精选、预演可编辑初剪，并在用户确认后应用和导出。
---

# VlogCut Beta 2 · {{AGENT_LABEL}}

> 适用说明：{{CONFIG_HINT}}。顶层始终暴露 12 个精简 MCP 工具（Schema ≤ 2200 tokens），完整操作通过 `vlog_discover_tools` 按需发现，经 `vlog_read` / `vlog_write` 执行。

1. **连接、人机接力与自然需求起步**：先查找已挂载的 `vlogcut` MCP 工具（宿主可能添加命名空间前缀），调用 `vlog_list_projects` 核对工程目录、项目 ID 及 `live-studio` / `headless` 模式；若工具不可见，检查宿主配置并重启客户端（不自行修改宿主配置）。继续已有工程前先调 `vlog_read({ op: "timeline.catch_up" })` 读取人类手动编辑、未解决批注与人工锁轨，把人类修改当成最新基准，绝不覆盖。
2. **五级优先级防冲突与按需风格路由**：冲突裁决顺序严格为 **L1 本次用户明确要求 > L2 本地已确认偏好（`preferences.get`） > L3 本片唯一主风格卡（`styles/*`） > L4 通用工艺卡 > L5 休眠扩展模块（`modules/*`）**。只看片或整理素材用 `director.start` 的 `INSPECT_ONLY` 或 `SELECTS` 模式，不擅自改动时间轴。按宿主真实能力声明 `image`、`audio`、`video`、`localFiles`，不从模型名猜能力。
3. **真实取证与单主风格按需加载**：经 `vlog_read` 调用 `evidence.observe` / `evidence.batch` / `vision.evidence` / `evidence.motion`，按需从 `overview` 追到 `scan`、`action`、`detail` 和 `sound` 后再 `vision.submit` / `evidence.ack`。看完真素材后，用 `knowledge.catalog` / `knowledge.recommend` / `knowledge.get` **只读取命中的 1 套主风格卡**（支持按时间段混搭，严禁同镜叠用冲突规则；`modules/*` 仅在参考片学风格、长片连续性锚点、缺料补图或精细 OpenFilm 动效时按需唤醒）。
4. **完整创作闭环（预览优先、零 PPT 克制）**：用 `knowledge.concepts` 与 `knowledge.direction` 对比至少 2 个实质不同的方案（反模板护栏：拒彩色粗框/霓虹渐变/满屏卡片/PPT 翻页/逐句贴纸）→ 用 `storyboard.create` / `preview` / `update` 规划分镜（简单日常自动简化；长片先验收第 1 章 Anchor）→ 仅在需要解释结构/信息时用 `scene.validate` / `create_editable` 挂载可编辑 HTML 场景并以 `scene.update_overrides` / `preview_frame` 先看静帧（L0 风格零文字零卡片；L2/L3 字幕默认 `subtitle-pill-cn` 配中文防孤字）→ 用 `craft.analyze` 与 `audio.design` 审查镜头语言与六层声音（防二次母带压缩，无授权配乐不合成 BGM，不默认用机械 TTS）。
5. **风格门禁审片、返工与安全红线**：`review.prepare` 预演后经 `review.contact_sheet` / `inspect_cut` / `inspect_frame` / `inspect_audio` 取证，再调用 `review.aesthetic`（传入当前 `styleId`）执行 9 维审美检查、确定性风格门禁（带 `Fix:` 改法）与减法对照（无真实证据禁 `pass`，技术解码通过 ≠ 审美合格）。局部返工后确认 `expectedRevision` 与 `previewId` 再应用并导出（默认先预览确认再整片渲染），导出后 `qa.inspect`。严禁解锁或改写人工锁轨，严禁跨项目读取未授权素材，严禁输出或执行外部视频框架 CLI。共享详细规范见 `shared/director-protocol.md` 等文件。

## 成片任务：用户只需说想要的结果

仅在完整创作时，取证后、写方案前自动做以下判断，不要求用户给风格词或找参考。只看素材、整理精选和指定局部修改不扩权。

- 从用户目的和真实画面提出两种不同的剪法（不是换色），说明舍弃哪种、为什么。尊重明确偏好、反例、原画幅与素材限制；只读本次获准的 `style.dna` 和 `preferences.get`，不跨项目学习。
- 用 `vlog_read` 的 `knowledge.direction` 比较关键段，参数为 `{ projectId, beats: [{ aim, observation, evidenceIds, feasible, relation? }], avoid?, styleId? }`。`aim` 取 `experience` / `reproduce` / `explain` / `follow`；`observation` 写实际所见，`evidenceIds` 引用已确认源证据；`feasible` 仅填适合本段的 `observe` / `demo` / `compare` / `diagram` / `speech` / `action`；`avoid` 排除明确拒绝的手法。图解须写清画面解释不了的 `relation`，对照须有两个可比引用，声音和动作分别补试听和连续画面；缺证不要猜，不把多样化理解为强制轮换。
- 校园散步保留转弯、环境声与路程，不编冲突；软件介绍先给确实发生的变化再演示操作，抽象因果才用图解。平台不决定配色，拒绝固定侧栏、无意义大字和逐句贴纸；没有授权的素材不要补造。
- 将取舍写入 `story.create` 的 `explanation` 并落实到镜头、切点、声音。试看首段、最密段、收尾，做减法对照：去掉包装是否损失信息？回看后仅修问题段；未实际看听不报通过。
