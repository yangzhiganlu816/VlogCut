---
id: modules/reference-style-learner
layer: module
stage_drawer: observe_and_route
overlay_level: L1
subtitle_preset: none
openfilm_templates: []
conflicts_with: []
requires_craft:
  - storytelling/take-comparison-and-authenticity
  - visual/typography-color-hierarchy
banned_filters: []
evidence_level: methodology_distilled_apache2
---

# 参考片语法学习器（纯本地免费提炼风格卡）

- **目的**：当用户提供一支或多支参考视频/截图时，指导外部 AI Agent 仅提取其剪辑语法（时长分布、文字介入度、版式留白、声画逻辑与色温策略），并沉淀成可复用的纯本地风格卡（`knowledge-packs/custom/styles/<slug>.md`），绝不照搬原作者内容。
- **证据级别**：方法论提纯与 VlogCut 本地执行规范（`methodology_distilled_apache2`）
- **来源参考**：吸收并本地化重写自 `heygen-com/hyperframes`（Apache-2.0，`look.md` 与参考片语法提取伦理边界），彻底剥离云端付费与遥测逻辑，完全改用 VlogCut 原生工具。
- **证据边界**：任何参考片都只提供“可测量的剪辑语法”，不提供可复用的内容资产；必须把“客观实测数据”和“主观观感归纳”分开记录。

## 触发条件（平时休眠）

仅当用户明确给出参考视频文件、参考截图或要求“学习这个视频的剪辑风格 / 举一反三成新风格卡”时加载；普通剪辑任务保持休眠。

## 四步本地提取流水线（零本地模型）

1. **客观技术实测（Measured，不可靠猜）**
   - 对参考视频调用 `style.extract`（带 `reference`）或本地 `ffprobe` 切镜/响度统计，记录精确客观值：分辨率、帧率、切镜总数、单镜均值与中位数、切镜分布区间、综合响度（LUFS）与动态范围（LRA）。
2. **多时段真实抽帧观看（Observed）**
   - 调用 `evidence.observe` / `vlog_capture_frame` 获取 16 宫格总览及开场、中段、高潮、尾声高清抽帧；必要时对关键文字/缩框转场补抽连续帧，观察：
     - 文字介入级（`L0` 零文字 / `L1` 极简无框 / `L2` 纪录片角落落款 / `L3` 结构化轻目录）；
     - 画幅与留白手法（全画幅、物理前景框、局部缩框停顿、安全边距）；
     - 色彩基调与光影策略（原色直出 vs 天气影调统一 vs 克制颗粒）；
     - 隐私与主体处理（柔焦模糊 vs 自然实拍）。
3. **语法沉淀与反例固化（Written）**
   - 按 VlogCut 统一 YAML Frontmatter 格式写出新风格卡（存入本地 `custom/styles/<slug>.md`），必须包含：
     - **量化语法规格（LOOK）**：全部形容词落成数字与具体预设；
     - **反例黑名单（BANNED）**：明确列出违背该风格气质的默认套路；
     - **互斥与配套声明（`conflicts_with` / `requires_craft`）**：确保入库后不与现有风格左右脑互搏。
4. **同时间戳并排自查（Side-by-Side Check）**
   - 将新风格应用到用户自己的实拍素材后，用 `review.inspect_frame` / `scene.preview_frame` 抽帧与参考片构图、留白比例与文字克制度对照（比较的是语法密度，而非复制构图内容）。

## 伦理与版权红线（绝对禁止）

- **严禁复用**参考片原作者的人脸、声音、实拍镜头、品牌 Logo、片头图标或栏目名称。
- **严禁把猜想写成实测**：凡未测量的音频响度、字体名称或切点秒数，一律明确标注为推断/估算。
- **严禁覆盖出厂风格**：新学到的风格优先写入用户 `custom/` 隔离目录，与出厂库和官方更新包物理隔离。
