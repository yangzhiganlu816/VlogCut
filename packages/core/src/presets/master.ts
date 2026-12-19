import type { ColorGradeConfig, TextStyleConfig } from '../types.js';
import type { ShotPlan } from '../intelligence/contracts.js';
type Look = NonNullable<ShotPlan['lookPreset']>;
export const grades: Record<Look, number[]> = {
  campus_fresh: [0.018, 1.035, 1.075, -0.035, 0.025],
  film_warm: [0.008, 1.075, 0.97, 0.12, 0.065],
  japanese_airy: [0.044, 0.945, 0.93, 0.034, 0.018],
  night_cinematic: [-0.014, 1.12, 0.88, -0.12, 0.048],
  natural_clean: [0.006, 1.018, 1.014, 0, 0.009],
};
export function masterGrade(presetId: Look): ColorGradeConfig {
  const [brightness, contrast, saturation, warmth, grain] = grades[presetId];
  return {
    presetId,
    brightness,
    contrast,
    saturation,
    warmth,
    grain,
    lutName: presetId,
    lutPath: 'luts/' + presetId + '.cube',
    lutIntensity: 1,
  };
}
export const titles = {
  minimal_fade: [0.049, 4, '#F5F1E7', '#00000000'],
  cinematic_bar: [0.044, 6, '#F3EADA', '#15191DD9'],
  vlog_chapter_tag: [0.038, 2, '#F2F7EC', '#24413AC9'],
  caption_clean: [0.034, 1, '#F8F6F1', '#10141988'],
} as const;
export function masterTitle(
  presetId: keyof typeof titles,
  content: string,
  width: number,
  height: number,
): TextStyleConfig {
  const [ratio, spacing, color, backgroundColor] = titles[presetId];
  const fontSize = Math.max(
    10,
    Math.floor(
      Math.min(height * ratio, (width * 0.73) / Math.max(1, ...content.split('\n').map((x) => x.length))),
    ),
  );
  return {
    presetId,
    content,
    fontSize,
    fontFamily: 'Microsoft YaHei',
    color,
    backgroundColor,
    letterSpacing: Math.min(spacing, fontSize * 0.08),
    align: presetId === 'vlog_chapter_tag' ? 'left' : 'center',
    animationStyle: 'editorial-fade',
  };
}
