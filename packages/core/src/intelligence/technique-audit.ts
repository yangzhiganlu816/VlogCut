import type { Clip, ProjectDocument } from '../types.js';
import type { ShotRecord } from './contracts.js';
export function assertMusic(value: unknown) {
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) {
    if (
      /^(sourceKind|sourceType|audioSource|musicSource|origin|provenance|source|bgmSource|synthetic|isSynthetic|src|sourcePath)$/i.test(
        key,
      ) &&
      ((typeof item === 'string' &&
        /(?:^|[\s:/_.-])(synthetic|synthesized|bgm_chill|music-signal-green|procedural|generated|programmatic|waveform|anoisesrc|sine|程序合成|波形合成)(?:$|[\s:=/_.-])/i.test(
          item,
        )) ||
        (item === true && /synthetic/i.test(key)))
    )
      throw Error('SYNTHETIC_BGM_FORBIDDEN');
    if (typeof item === 'object') assertMusic(item);
  }
}
export interface TechniqueAuditOptions {
  plan?: {
    allowStaticCuts?: boolean;
    brief?: { genre?: string; narrativeMode?: string };
    globalStyle?: { intent?: string };
    shots?: Record<string, { intent?: string; naturalSound?: string; protectedAudioRange?: [number, number] }>;
    chapters?: Array<{ id: string; shotIds?: string[]; sequence?: string[]; style?: { intent?: string } }>;
  };
  intentAware?: boolean;
}

export function runTechniqueAudit(
  timeline: Pick<ProjectDocument, 'tracks'>,
  project: ShotRecord[] = [],
  options: TechniqueAuditOptions = {},
) {
  const issues: { at: number; code: string; severity: 'WARNING' | 'ERROR' | 'SUGGESTION'; message: string }[] = [];
  const warn = (code: string, at: number, message: string, severity: 'WARNING' | 'SUGGESTION' = 'WARNING') =>
    issues.push({ at, code, message, severity });
  const tracks = timeline.tracks.filter((t) => !t.hidden),
    all = tracks.flatMap((t) => t.clips.filter((c) => !c.disabled));
  try {
    assertMusic(timeline.tracks);
  } catch {
    issues.push({
      at: 0,
      code: 'SYNTHETIC_BGM_FORBIDDEN',
      severity: 'ERROR',
      message: '请导入真实配乐或保留现场声',
    });
  }
  const layers = all.filter((c) => c.type === 'adjustment'),
    sounds = all.filter((c) => c.type === 'audio' && !c.muted && c.volume > 0);
  const sources = new Map<string, ShotRecord[]>();
  for (const row of project) {
    const list = sources.get(row.sourcePath) ?? [];
    list.push(row);
    sources.set(row.sourcePath, list);
  }
  const atSource = (c: Clip) =>
    sources.get(c.src ?? '')?.find((s) => s.startMs <= c.inPoint * 1000 && s.endMs > c.inPoint * 1000);
  const brightness = (c: Clip) => atSource(c)?.quality?.brightness;

  const hasPlanIntent = Boolean(
    options.intentAware ||
      options.plan?.allowStaticCuts ||
      options.plan?.globalStyle?.intent ||
      Object.values(options.plan?.shots ?? {}).some((s) => s.intent || s.naturalSound) ||
      options.plan?.chapters?.some((c) => c.style?.intent),
  );

  for (const track of tracks.filter((t) => t.kind === 'video')) {
    const raw = track.clips
      .filter((c) => !c.disabled && ['video', 'image'].includes(c.type))
      .sort((a, b) => a.at - b.at);
    const shots: Clip[] = [];
    for (const c of raw) {
      const p = shots.at(-1);
      if (p && c.shotGroup && p.shotGroup === c.shotGroup) {
        p.duration = c.at + c.duration - p.at;
        p.transitionOut = c.transitionOut;
      } else shots.push({ ...c });
    }
    const cut = (c: Clip) => !c.transitionOut || c.transitionOut.type === 'none';

    // Only flag unmotivated flat mechanical cuts when NO editorial intent/plan is declared.
    // Intentional static cuts, hard cuts, natural sound, and breathing room are valid pro choices.
    if (
      !hasPlanIntent &&
      shots.length >= 5 &&
      shots.at(-1)!.at + shots.at(-1)!.duration - shots[0].at >= 15 &&
      raw.every(
        (c) =>
          cut(c) &&
          c.speed === 1 &&
          !c.keyframes?.some(
            (k, _, a) => k.scale !== a[0].scale || k.left !== a[0].left || k.top !== a[0].top,
          ),
      )
    ) {
      warn('FLAT_HARD_CUTS_ONLY', shots[0].at, '连续无变化平切，确认是否为刻意静态叙事或按意图调整节奏');
    }

    // Check over-designed template feel (mechanical stacking of transitions/speed/motion on every shot)
    if (shots.length >= 4) {
      const decorated = shots.filter(
        (c) =>
          !cut(c) &&
          (Math.abs(c.speed - 1) > 0.05 ||
            Boolean(c.keyframes?.some((k, _, a) => k.scale !== a[0].scale || k.left !== a[0].left))),
      ).length;
      if (decorated / shots.length > 0.75) {
        warn('OVER_DESIGNED_TEMPLATE', shots[0].at, '过多镜头同时叠加运镜、变速与转场，易产生模板感，建议适当留白', 'SUGGESTION');
      }
    }

    let monotone = false;
    for (const [i, c] of shots.entries()) {
      const srcShot = atSource(c);
      if (srcShot?.actionTriplets?.length) {
        for (const trip of srcShot.actionTriplets) {
          const prot = trip.protectedRange ?? trip.actionRange;
          if (c.inPoint * 1000 > prot[0] + 50 || c.outPoint * 1000 < prot[1] - 50) {
            warn('ACTION_INTEGRITY_RISK', c.at, `镜头 ${srcShot.shotId} 动作 "${trip.action}" 保护区间被截断`);
          }
        }
      }

      if (i >= 3) {
        const d = shots.slice(i - 3, i + 1).map((x) => x.duration),
          avg = d.reduce((a, b) => a + b) / 4;
        const flat = Math.sqrt(d.reduce((n, x) => n + (x - avg) ** 2, 0) / 4) <= Math.min(0.26, avg * 0.1);
        if (flat && !monotone && !hasPlanIntent) warn('MONOTONOUS_PACING', shots[i - 3].at, '连续四镜等速，拉开长短镜头');
        monotone = flat;
      }
      const p = shots[i - 1];
      if (!p) continue;
      if (
        Math.abs((brightness(c) ?? NaN) - (brightness(p) ?? NaN)) > 45 &&
        !layers.some((l) => l.at <= c.at && l.at + l.duration > c.at)
      )
        warn('MISSING_GLOBAL_LOOK', c.at, '亮度跳变，检查调整层');
      if (
        atSource(c)?.audioFeatures.state === 'none' ||
        atSource(p)?.audioFeatures.state === 'none' ||
        !cut(p) ||
        c.type !== 'video' ||
        p.type !== 'video' ||
        (p.src === c.src && Math.abs(p.outPoint - c.inPoint) < 0.002)
      )
        continue;
      const overlaps = sounds.some(
        (a) =>
          (a.src === p.src || a.src === c.src) && a.at < c.at - 0.002 && a.at + a.duration > c.at + 0.002,
      );
      if (
        !overlaps &&
        !p.fadeOut &&
        !c.fadeIn &&
        !sounds.some((a) => a.fadeIn && Math.abs(a.at - c.at) < 0.01)
      )
        warn('ABRUPT_AUDIO_CUT', c.at, '检查原声衔接，尝试 J/L Cut 或交叉淡化');
    }
  }
  return issues;
}
