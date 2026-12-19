export const direction =
  '非纯口播按节奏组合运镜、速度和声画衔接。禁止程序、波形、sine 或 anoisesrc 合成配乐；没有真实音乐只用现场声。';
export const treatmentPrompt =
  'Step A：只返回 JSON {treatment:设计稿}，150–300 字。说明音乐情绪、按秒的快慢反差与踩拍、慢动作特写，至少两处运镜/转场/J-L Cut 设计、统一调色、片头与收尾。';
export const structurePrompt =
  'Step B：按设计稿逐处落实，返回 {chapters:[{id,name,title,shotIds}],explanation,globalStyle:{lookPreset,titleStyle},shots:{镜头ID:{motion,speedStyle,transitionOut,transitionSec,audioLeadSec,audioCrossfadeSec}},snapToBeats}。负值下一段声音提前，正值本段延续。禁止重复、捏造或遗漏必选镜头。';
