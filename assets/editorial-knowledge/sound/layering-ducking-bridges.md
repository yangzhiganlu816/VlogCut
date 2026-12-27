# 声音分层、自动避让与声音桥设计

- **目的**：让声音成为正式剪辑决策维度，而不是导出前的补丁。
- **证据级别**：公开技术标准、行业规范与剪辑教材整理（`standards_and_literature_verified`）
- **来源参考**：ITU-R BS.1770-4 / BS.1770-5、EBU R128（`https://tech.ebu.ch/docs/r/r128.pdf`）、ATSC A/85、AES TD1008（后发展为 AES77）、Tomlinson Holman *Sound for Film and Television*、Michel Chion *Audio-Vision*、Walter Murch *In the Blink of an Eye*，以及 `packages/core/src/audio/audio-director.ts`。
- **证据边界**：国际标准（ITU-R/EBU/ATSC/AES）仅规定响度测量算法与分发目标电平，声音层次与声桥理论来自经典影视教材；文中的避让毫秒数、6 dB 跳变阈值与 0.5s 声桥建议属于 VlogCut `audio-director.ts` 引擎与编辑综合参数，不能替代真实人耳/音频证据试听。

## 一、公开技术标准与经典声音理论（可核查依据）

1. **响度与真峰值测量标准**
   - **ITU-R BS.1770-4（2015-10，已由 ITU-R BS.1770-5 2023-11 替代）**：规定节目响度与真峰值（True Peak）测量算法（含 K 加权滤波、声道加权及 `-70 LUFS/LKFS` 绝对门限）。
   - **广播分发标准**：**EBU R128**（`https://tech.ebu.ch/docs/r/r128.pdf`，v5.0 2023-11）规定广播节目综合响度目标 `-23.0 LUFS`（常见容差 ±0.5–1.0 LU）、最大真峰值 `-1.0 dBTP`；北美 **ATSC A/85**（CALM Act）规定 `-24 LKFS` 目标与常见 `-2 dBTP` 峰值上限。
   - **网络流媒体参考**：**AES TD1008**（2021，后发展为 **AES77**）《网络音频流媒体与点播分发响度建议》给出了面向互联网平台与消费终端的响度指导，流媒体常见综合目标在 `-14` 至 `-16 LUFS` 区间、真峰值控制在 `-1.0 dBTP` 以内。
2. **声音分层与声画关系教材**
   - 依据 **Tomlinson Holman** *Sound for Film and Television*（Focal Press/Routledge, 1997/2001/2010）、**Michel Chion** *Audio-Vision*（Columbia Univ. Press, 1994/2019）与 **Walter Murch** *In the Blink of an Eye*（Silman-James Press, 1992/2001）：对白可懂度享有最高叙事优先级；环境声（Ambience）与拟音（Foley）承担空间真实感与“视听契约”；用声音先行（J-Cut）或声音延续（L-Cut）跨越画面硬切能显著平滑心理连贯性。

## 二、VlogCut 音频引擎六层结构与检测参数（`audio-director.ts` 实现）

1. **六层声音角色（`AudioRole`）**
   - `Dialogue`（现场对白，最高优先级，保护句意与自然换气）
   - `Voiceover`（旁白，仅在信息需要时使用；默认不以机械 TTS 作为高质量成品）
   - `Ambience`（环境声，维持空间连续性；编辑常用 0.3–1.8 秒 J/L-Cut 声桥）
   - `Foley`（拟音/动作原声，脚步、按键、门响等优先保留）
   - `SFX`（提示/过渡音效，极克制使用，避免廉价音效刷屏）
   - `Music`（授权配乐，仅在用户提供或授权时使用；无授权严禁合成或私自添加）
2. **VlogCut `analyzeSoundDesign` 引擎参数**
   - **响度默认值**：`loudnessTarget` 默认参考 `-14 LUFS` / `-1.0 dBTP`（可通过参数覆盖以匹配 EBU R128 `-23.0 LUFS` 或 ATSC A/85 `-24 LKFS`）。
   - **自动避让包络（`duckingPlans`）**：检测到音乐与对白/旁白重叠时，建议在对白前 `200ms` 提前压低音乐（缩放至 `0.28x`，最低不低于 `0.08`），并在对白结束后 `400ms` 恢复（`summarizeProjectAudio` 暂停区间标记为前 `200ms` 至后 `250ms`）。
   - **切点与连续性检查**：相邻同轨片段增益跳变 `>= 6 dB` 触发 `volume_jump` 告警；同轨静音间隔 `> 1500ms` 触发 `silence_gap` 核查；相邻环境/拟音切点建议 `0.5s`（`500ms`）J-Cut 或 L-Cut 声桥（视实际听感决定）。
3. **防二次压缩与免费音效授权规范（提纯自 `sound-studio` MIT 工程纪律）**
   - **防二次母带压缩**：单个音效/配乐素材导入时间轴前仅控制峰值防削波，**不做提前响度母带压限**，把最终响度标准化统一交给 VlogCut 渲染链的 `loudnessTarget` 一次完成，避免连压两次导致听感发闷失真。
   - **免费音频授权台账**：若外部 Agent 在用户授权下引入 Pixabay / Freesound / Mixkit 等免版税音效或配乐，须在项目说明或剪辑记录中保留来源链接与署名要求，严禁冒充无来源素材。
   - **测量达标 ≠ 听感自然**：LUFS / True Peak 测量仅验证工程合规，不能替代 `review.inspect_audio` 真实试听与人耳确认。

## 适用条件

适合所有含现场对白、旁白、环境声、拟音或用户授权配乐的剪辑与混音决策阶段。使用前应区分交付目标（网络流媒体 `-14` 至 `-16 LUFS` vs 广播电视 `-23.0 LUFS` / `-24 LKFS`），且所有混音建议必须经真实音频片段核听确认。

## 反例与禁止

- 禁止未实际试听（`audioEvidenceInspected: false`）或仅看响度数值达标就宣称声音自然。
- 禁止无用户授权时私自添加或程序合成配乐，或以机械 TTS 充当默认高品质旁白。
- 禁止为填补“安静”强行铺满无意义的 BGM、罐头音效或生硬截断现场呼吸声。
- 禁止将 VlogCut 引擎的 `200ms/400ms`、`6 dB` 等启发式阈值误称为国际强制标准。

## 来源参考

- ITU-R BS.1770-4 (10/2015) / ITU-R BS.1770-5 (11/2023), *Algorithms to measure audio programme loudness and true-peak audio level*.
- EBU R128 (`https://tech.ebu.ch/docs/r/r128.pdf`, v5.0 11/2023); ATSC A/85 (CALM Act); AES TD1008 (2021, later AES77).
- Tomlinson Holman, *Sound for Film and Television*（Focal Press/Routledge, 1997/2001/2010）; Michel Chion, *Audio-Vision*（Columbia Univ. Press, 1994/2019）; Walter Murch, *In the Blink of an Eye*（Silman-James Press, 1992/2001）.
- VlogCut 音频分析源码：`packages/core/src/audio/audio-director.ts`（`summarizeProjectAudio`、`analyzeSoundDesign`）。

## 证据边界

1. 上述国际标准与教材可独立核验（`standards_and_literature_verified`），但它们本身并不决定具体艺术取舍。
2. `200ms` 预压低、`400ms` 恢复、`>= 6 dB` 跳变、`> 1500ms` 静音检测与 `0.5s` 声桥均属 VlogCut `audio-director.ts` 的工程启发式参数；响度数字合规不等于人耳听感自然，审美审片中 `sound_naturalness` 仍须基于真实音频证据核验。
