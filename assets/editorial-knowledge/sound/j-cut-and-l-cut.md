# J-Cut & L-Cut / Sound Bridge（声画交错与声桥）

- **目的**：用声音先行（J-Cut）或声音延续（L-Cut）平滑连接不同画面，减少硬切的断裂感，增强叙事连贯性。
- **适用场景**：口播接 B-Roll、从室外进入室内、人物对白过渡到空镜、环境声跨场景延续。
- **不适用场景**：需要制造强烈情绪反差或突发静音震撼时；素材末尾无可用余量且强行借用会截断对白时。
- **所需画面证据**：`audio.summary`、`cuts.inspect` 与 `evidence.cut`，确认前后镜环境底噪差异与可用头尾余量。
- **可用 VlogCut 操作**：在 `story.create` / `shots[id]` 中设置 `audioLeadSec`（负值下一镜声音提前，正值本镜声音延续）和 `audioCrossfadeSec`。
- **常见错误**：为了声画交错把本镜未说完的话压没，或借用了素材开头/结尾的杂音与爆音。
- **简洁示例**：上一镜结束前 0.35s 提前切入下一场景键盘声或笑声（`audioLeadSec: -0.35`）。
- **证据级别**：出版声音/剪辑教材与 VlogCut 音频规范整理（`published_craft_literature_and_editorial_synthesis`）
- **来源参考**：Tomlinson Holman *Sound for Film and Television*（Focal Press/Routledge）；Michel Chion *Audio-Vision*（Columbia Univ. Press）；Walter Murch *In the Blink of an Eye*；`packages/core/src/audio/audio-director.ts`。
- **证据边界**：J-Cut / L-Cut 声画交错技法源于影视声音与剪辑经典教材，不含逐帧时间码；`audioLeadSec`、`audioCrossfadeSec` 及 `-0.35s` 示例属 VlogCut 工程参数，须通过 `audio.summary` 与 `evidence.cut` 确认头尾余量。

## 适用条件

适合口播切 B-Roll、室外入室内、对白过渡到空镜与跨场景环境声延续；若刻意追求突发静音震撼，或素材头尾无可用余量（强借会截断对白/带入杂音）时，不适用。

## 反例与禁止

- 禁止为了做声画交错而把本镜未说完的话压没或截断。
- 禁止借用素材开头或结尾处的杂音、呼吸爆音或底噪突变段。
- 禁止在未核查前后镜环境底噪差异时盲目叠加长交错淡化。

## 来源参考

- Tomlinson Holman, *Sound for Film and Television*（Focal Press/Routledge, 1997/2001/2010，声桥与声音过渡技法）。
- Michel Chion, *Audio-Vision*（Columbia Univ. Press, 1994/2019）。
- Walter Murch, *In the Blink of an Eye*（Silman-James Press, 1992/2001）。
- VlogCut 音频接口：`audio.summary`、`cuts.inspect`、`evidence.cut`、`audioLeadSec`、`audioCrossfadeSec`、`packages/core/src/audio/audio-director.ts`。

## 证据边界

教材论证声桥减少硬切突兀感的原理而不绑定固定秒数；`-0.35s` 与引擎中的 `0.5s` 桥接提示属 VlogCut 启发式参考，必须结合实际人耳试听与波形余量决定。
