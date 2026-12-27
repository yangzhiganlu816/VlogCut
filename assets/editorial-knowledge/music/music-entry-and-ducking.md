# Music Structure & Dialogue Priority（音乐结构与对白优先）

- **目的**：让音乐服务于叙事和情绪起伏，始终保证人声清晰、现场高价值原声不被掩埋。
- **适用场景**：仅当用户明确提供并授权配乐素材时；无配乐时优先做好原声叙事。
- **不适用场景**：沉浸式 ASMR、未经授权下载或程序合成音乐（VlogCut 严格禁止）。
- **所需画面证据**：`audio.structure`（BPM、乐句边界、高潮与自然结尾候选）和 `audio.summary`（对白冲突区间）。
- **可用 VlogCut 操作**：`audio.structure` 分析用户配乐；`audio.summary` 检查对白与音乐冲突；`musicAction: "duck" | "pause"`。
- **常见错误**：每拍机械切镜头导致碎剪；人声刚出现音乐才突然压低；没对齐乐句直接生硬截断。
- **简洁示例**：对白前 180ms 提前压低音乐，关键笑声或环境声段暂停/轻压配乐，句尾对齐音乐自然收束。
- **证据级别**：出版声音教材、技术规范与 VlogCut 音频引擎整理（`standards_and_literature_verified`）
- **来源参考**：Tomlinson Holman *Sound for Film and Television*（Focal Press/Routledge）；Michel Chion *Audio-Vision*（Columbia Univ. Press）；ITU-R BS.1770 / EBU R128；`packages/core/src/audio/audio-director.ts`。
- **证据边界**：人声优先与声画互文原理出自声音设计教材，不含逐帧时间码；180ms/200ms 预压低、400ms 恢复及禁止无授权配乐属 VlogCut 产品宪法与音频引擎参数，须实听验证。

## 适用条件

仅当用户明确提供并授权配乐素材时适用；在沉浸式 ASMR、无授权配乐或现场原声本身更具感染力的段落中，禁止私自下载或程序合成背景音乐。

## 反例与禁止

- 禁止无用户授权时添加或合成背景音乐。
- 禁止机械按每拍硬切镜头，或人声出现后才突兀压低音乐。
- 禁止无视乐句边界生硬截断配乐收尾。

## 来源参考

- Tomlinson Holman, *Sound for Film and Television*（Focal Press/Routledge, 1997/2001/2010，对白可懂度与混音分层）。
- Michel Chion, *Audio-Vision*（Columbia Univ. Press, 1994/2019，声画关系与情绪引导）。
- ITU-R BS.1770-4/-5 & EBU R128（`https://tech.ebu.ch/docs/r/r128.pdf`）。
- VlogCut 音频分析接口：`audio.structure`、`audio.summary`、`packages/core/src/audio/audio-director.ts`。

## 证据边界

经典教材与响度规范不规定具体的毫秒级避让斜率；`180ms` / `200ms` 预压低等数值为 VlogCut 工程实践建议，实际混音效果必须通过真实音频预览试听确认。
