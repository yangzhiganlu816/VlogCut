import type { CreativeBrief } from '../intelligence/contracts.js';
import { resolveBrief, strategies } from '../intelligence/story.js';

export interface NormalizedBriefContext {
  brief: CreativeBrief;
  constraints: string[];
  genreName: string;
  storyOutline: string[];
  avoidRule: string;
  hasMusic: boolean;
}

export function normalizeCreativeBrief(
  rawBrief: CreativeBrief,
  extraConstraints: string[] = [],
): NormalizedBriefContext {
  const resolved = resolveBrief(rawBrief);
  const g = strategies[rawBrief.genre] ?? strategies['daily-lifestyle'];
  const constraints = new Set<string>(extraConstraints);

  if (!rawBrief.musicAssetId) {
    constraints.add('无用户授权配乐：严禁添加或合成 BGM，优先保留自然环境声');
  }
  if (rawBrief.genre === 'immersive-asmr') {
    constraints.add('沉浸式 ASMR：保留原声与环境细节，不使用炫技转场或自动配乐');
  }
  if (rawBrief.preserveDialogue) {
    constraints.add('保护完整对白：不得在说话中途硬切或截断语义');
  }
  if (rawBrief.lockedShotIds.length > 0) {
    constraints.add(`必须包含并保护锁定镜头：${rawBrief.lockedShotIds.join(', ')}`);
  }
  if (g.avoid) {
    constraints.add(g.avoid);
  }
  constraints.add('未查看视觉证据的镜头不得编造内容、人物身份或地点');

  return {
    brief: rawBrief,
    constraints: [...constraints],
    genreName: g.name,
    storyOutline: g.story,
    avoidRule: g.avoid,
    hasMusic: Boolean(rawBrief.musicAssetId),
  };
}
