---
id: styles/outdoor-hiking-field
layer: style
stage_drawer: edit_and_craft
overlay_level: L1
subtitle_preset: subtitle-cinema-cn
default_profile: travel-cinematic
openfilm_templates:
  - location-badge
  - timeline-stepper
conflicts_with:
  - styles/knowledge-explainer-clean
  - modules/supplemental-broll-prompting
requires_craft:
  - creators/travel-landscape-craft
  - storytelling/establishing-shot
  - composition/shot-scale-progression
  - sound/ambience-and-broll-restraint
banned_filters:
  - teal-orange
  - black-gold
evidence_level: editorial_synthesis
---

# 户外徒步与山野纪实（L1 空间临场流）

- **目的**：忠实记录徒步路线、海拔爬升、天气变化与身体行进感，用景别递进与真实风声脚步声带观众置身山野。
- **证据级别**：编辑综合与风光纪实原则（`editorial_synthesis`）
- **来源参考**：`creators/travel-landscape-craft`、`composition/shot-scale-progression`、Rabiger *Directing the Documentary*。
- **证据边界**：海拔、里程与地名标注必须来自用户提供信息或镜头内可见路牌，禁止编造地理数值。

## 量化语法规格（LOOK）

- **单镜时长区间**：地形建立全景 `4–8s`，行进中景 `2.5–4.5s`，靴子踩碎石/登山杖/云雾翻涌特写 `2–3.5s`；遵循“全景定坐标 → 中景看行进 → 特写给质感”景别递进。
- **文字与图形介入度**：**`L1`（极简路标式落款）**——仅在山口/营地/登顶节点用极细无框 `location-badge` 标注地名或经核实海拔；多日重装路线可在跨天节点轻用 `timeline-stepper`；现场口播用 `subtitle-cinema-cn` 或 `subtitle-pill-cn`。
- **声音主导权**：风声、碎石脚步声、喘息声与营地煮水声是核心临场感（注意对爆风噪做温和低切而非整轨静音），配乐仅用于开阔远景或登顶呼气段（无授权不合成），`I: -15 ~ -13.5 LUFS`。
- **色彩策略**：`original` 保留真实阴晴雾雪层次，不把阴天强行拉成晴天，绝不套重青橙滤镜。

## 适用条件

适合登山徒步、露营野炊、骑行穿越、自然保护区记录与单日/多日户外路线纪实。

## 反例与禁止（BANNED）

- 禁止打乱真实上下山光影与天气顺序伪造连续行程。
- 禁止满屏运动仪表盘 HUD 覆盖山景主体。
- 禁止将所有风声脚步声一键静音后全片铺满史诗电音。

## 混搭与降级规则

营地静景或云海日出段落可局部降至 `styles/ambient-landscape-immersion`（L0 零文字长镜），行进与讲解段落保持本风格。
