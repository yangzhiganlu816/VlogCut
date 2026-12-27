export const VLOGCUT_MCP_INSTRUCTIONS = [
  'VlogCut 3.1 本地优先剪辑路由网关（无本地模型，纯外部 Agent 决策 + 本地确定性执行）：',
  '1. 五级裁决金字塔（防左右脑互搏）：L1 本次用户明确指令 > L2 本地已确认偏好(preferences.get) > L3 本片唯一主风格卡(styles/*) > L4 通用工艺卡 > L5 休眠扩展模块(modules/*)。',
  '2. 人机接力与先看后剪：修改已有工程前先调 vlog_read(timeline.catch_up) 读取人类手改、批注与锁轨，绝不覆盖人工改动；新剪辑先 evidence.observe / vlog_perceive 看真帧听原声，再按需 knowledge.get 读取唯一命中的 1 套主风格卡（混搭须按时间段隔离，严禁同镜叠用冲突风格）。',
  '3. 本地风格索引（按需加载，勿全量塞入上下文；完整目录查 knowledge.catalog）：',
  '   - L0 零文字：styles/ambient-landscape-immersion（雨景/空镜氛围）、styles/study-work-companion（书桌专注）、styles/city-night-walk（城市夜游）',
  '   - L1 极简无框：styles/authentic-campus-daily（校园日常，柔焦护隐私）、styles/solo-cozy-slowlife（独居慢日常）、styles/food-street-warmth（探店烟火）、styles/outdoor-hiking-field（户外徒步）、styles/friends-gathering-candid（朋友聚会）、styles/event-live-energy（演出赛事）',
  '   - L2 纪录片落款（叠层<=15%，默认 subtitle-pill-cn）：styles/travel-documentary-cinematic（旅行风光）、styles/portrait-biography-essay（人物志传记）',
  '   - L3 克制图解：styles/knowledge-explainer-clean（科普/软件评测，长片第1章Anchor先行）',
  '4. 休眠按需模块（平时不加载，仅明确需求触发）：modules/reference-style-learner（参考片只学语法）、modules/visual-continuity-bible（长片画风锚点）、modules/supplemental-broll-prompting（缺料补图提示词，纯实拍禁触）、modules/openfilm-motion-dictionary（OpenFilm 动态视觉词典）。',
  '5. 预览优先与风格门禁：先 scene.preview_frame / review.prepare 抽帧确认再整片渲染；调用 review.aesthetic 传入当前 styleId 跑确定性风格与反 PPT 门禁；严禁调用外部视频框架 CLI。',
].join('\n');
