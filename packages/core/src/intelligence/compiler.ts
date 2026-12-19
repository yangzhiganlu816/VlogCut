import { defaultClipForDoc, getProjectDuration } from '../timeline-ops.js';
import { TEXT_PRESETS } from '../presets.js';
import type { ProjectDocument, Track, Clip } from '../types.js';
import type { EditPlan, ShotIntentPlan, ShotRecord, Segment, StyleSettings } from './contracts.js';
import { normalizeDirective } from './contracts.js';
import { brollFor, resolveBrief } from './story.js';
import { description } from './search.js';
import { expandShot, rates } from './editplan-compiler.js';
import { masterGrade, masterTitle } from '../presets/master.js';
import { assertMusic } from './technique-audit.js';
export interface Decision {
  chapterId: string;
  shotId: string;
  clipId: string;
  atMs: number;
  durationMs: number;
  startMs: number;
  endMs: number;
  role: string;
  intent?: string;
  reason: string;
  kind: 'added' | 'changed' | 'removed' | 'audio' | 'overlay';
}
interface Context {
  segments?: Segment[];
  style?: StyleSettings;
  beats?: number[];
  selection?: string[];
  music?: { sourceKind?: string; sourcePath: string; durationMs: number };
}
const ms = (s: number) => Math.round(s * 1000);
export function compilePlan(base: ProjectDocument, rawPlan: EditPlan, rows: ShotRecord[], ctx: Context = {}) {
  const plan = { ...rawPlan, ...normalizeDirective(rawPlan) };
  if (ctx.music) assertMusic(ctx.music);
  const b = resolveBrief(plan.brief, ctx.style),
    g = b.genreRules,
    offset = ms(getProjectDuration(base)),
    pid = plan.planId;
  const index = new Map(rows.map((s) => [s.shotId, s])),
    seen = new Set<string>();
  const warnings = [...plan.warnings];
  if (base.id !== plan.projectId) throw Error('计划不属于该工程');
  if (b.aspectRatio && b.aspectRatio !== base.aspectRatio && offset > 0)
    throw Error('已有时间轴画幅不同，请在空工程生成或手动调整画幅');
  const doc = { ...base, tracks: [...base.tracks], markers: [...(base.markers ?? [])] };
  if (!offset && b.aspectRatio && b.aspectRatio !== 'custom' && doc.aspectRatio !== b.aspectRatio) {
    doc.aspectRatio = b.aspectRatio;
    doc.width = b.aspectRatio === '16:9' ? 1920 : b.aspectRatio === '4:3' ? 1440 : 1080;
    doc.height = b.aspectRatio === '9:16' ? 1920 : 1080;
  }
  const make = (role: string, kind: Track['kind']): Track => ({
    id: `${pid}-${role}`,
    name: `AI · ${role}`,
    kind,
    clips: [],
  });
  const grade = make('Look', 'overlay');
  const main = make('A-Roll', 'video'),
    over = make('B-Roll', 'overlay'),
    sub = make('字幕', 'text'),
    music = make('Music', 'audio');
  const voices = make('Dialogue', 'audio'),
    ambience = make('Ambience', 'audio'),
    voiceover = make('Voiceover', 'audio');
  const decisions: Decision[] = [];
  const target = ms(b.targetDurationSec),
    tier =
      target <= 60000
        ? 0.7
        : target <= 180000
          ? 0.88
          : target <= 600000
            ? 1
            : target <= 1800000
              ? 1.25
              : 1.55;
  if (plan.chapters.some((c) => c.shotIds.includes(c.id))) throw Error('章节 ID 不得与镜头 ID 相同');
  const ids = new Set(plan.chapters.map((c) => c.id));
  if (ids.size !== plan.chapters.length) throw Error('章节 ID 重复');
  const segments = new Map<string, Segment[]>();
  for (const line of ctx.segments ?? []) {
    const list = segments.get(line.assetId) ?? [];
    list.push(line);
    segments.set(line.assetId, list);
  }
  for (const ch of plan.chapters)
    if (Object.keys(ch.ranges ?? {}).some((k) => !ch.shotIds.includes(k)))
      throw Error('章节范围不属于所选镜头');
  const choices = plan.chapters.flatMap((ch) =>
    ch.shotIds.map((id, i) => {
      const source = index.get(id),
        range = ch.ranges?.[id];
      if (range && (!source || range.startMs < source.startMs || range.endMs > source.endMs))
        throw Error('指定源范围越界');
      if (
        range &&
        source &&
        (source.protected || source.favorite || b.lockedShotIds.includes(id)) &&
        (range.startMs !== source.startMs || range.endMs !== source.endMs)
      )
        throw Error('不能裁短保护镜头');
      if (!source) throw Error('镜头不存在：' + id);
      let s = source && range ? { ...source, ...range, durationMs: range.endMs - range.startMs } : source;
      if (
        !s ||
        s.kind === 'audio' ||
        s.excluded ||
        s.durationMs < 100 ||
        s.startMs < 0 ||
        s.endMs <= s.startMs ||
        s.durationMs !== s.endMs - s.startMs
      )
        throw Error('镜头不存在、禁用或长度无效：' + id);
      if (seen.has(id)) throw Error('不能重复填充同一镜头');
      seen.add(id);
      if (b.mustAvoid.some((k) => id === k || description(s).includes(k.toLowerCase())))
        throw Error('命中排除规则：' + id);
      const important =
        s.protected ||
        s.favorite ||
        b.lockedShotIds.includes(id) ||
        b.mustInclude.some((k) => id === k || description(s).includes(k.toLowerCase()));
      const dialogue = (segments.get(s.assetId) ?? []).filter(
        (l) => l.endMs > s.startMs && l.startMs < s.endMs,
      );
      if (
        range &&
        (segments.get(s.assetId) ?? []).some(
          (l) =>
            l.locked &&
            l.startMs < source!.endMs &&
            l.endMs > source!.startMs &&
            (l.startMs < range.startMs || l.endMs > range.endMs),
        )
      )
        throw Error('指定范围会裁掉锁定句段');
      const mergedStyle: ShotIntentPlan = { ...plan.globalStyle, ...ch.style, ...plan.shots?.[id] };
      const actionProt = s.actionTriplets?.[0]?.protectedRange
        ? { startMs: s.actionTriplets[0].protectedRange[0], endMs: s.actionTriplets[0].protectedRange[1] }
        : s.userProtectedRange;
      const audioProt = mergedStyle.protectedAudioRange
        ? { startMs: mergedStyle.protectedAudioRange[0], endMs: mergedStyle.protectedAudioRange[1] }
        : undefined;
      const protectedSpan = actionProt ?? audioProt;
      const preserve =
        dialogue.some((l) => l.locked) ||
        ((ch.rules?.preserveDialogue ?? b.preserveDialogue) && dialogue.length > 0) ||
        Boolean(protectedSpan);
      const intent = mergedStyle.intent;
      const pickMoment = () => {
        if (intent === 'highlight_action' || intent === 'accelerate_pace' || intent === 'build_anticipation')
          return s.bestActionRange ?? s.bestMotionRange ?? s.bestStableRange;
        if (intent === 'establish_place' || intent === 'breathing_room')
          return s.bestOpeningRange ?? s.bestStableRange;
        if (intent === 'closing_reflection')
          return s.bestClosingRange ?? s.bestStableRange;
        if (intent === 'preserve_authenticity' || intent === 'emotional_pause')
          return s.bestAudioRange ?? s.bestDialogueRange ?? s.bestStableRange;
        const tripletPref = s.actionTriplets?.[0]?.preferredRange;
        if (tripletPref) return { startMs: tripletPref[0], endMs: tripletPref[1] };
        if (s.bestRange && !s.uncertain) return s.bestRange;
        return s.bestActionRange ?? s.bestMotionRange ?? s.bestStableRange;
      };
      const chosenMoment = pickMoment();
      if (!range && !important && !preserve && s.kind === 'video' && s.quality?.motionWindows?.length) {
        // Pick the usable range containing the chosen moment (or longest usable range) so we exclude
        // unusable shake/black windows without starving timeline duration around a short peak.
        const containing = chosenMoment
          ? s.quality.stableRanges?.find(
              (r) => r.endMs - r.startMs >= 100 && r.startMs <= chosenMoment.startMs && r.endMs >= chosenMoment.endMs,
            )
          : undefined;
        const safe =
          containing ??
          s.quality.stableRanges
            ?.filter((r) => r.endMs - r.startMs >= 100)
            .sort((a, b) => b.endMs - b.startMs - (a.endMs - a.startMs))[0];
        if (safe) {
          s = { ...s, startMs: safe.startMs, endMs: safe.endMs, durationMs: safe.endMs - safe.startMs };
        } else if (chosenMoment && chosenMoment.endMs - chosenMoment.startMs >= 100) {
          s = {
            ...s,
            startMs: chosenMoment.startMs,
            endMs: chosenMoment.endMs,
            durationMs: chosenMoment.endMs - chosenMoment.startMs,
          };
        } else {
          warnings.push('无稳定区间，未采用 ' + id);
          s = { ...s, durationMs: 0 };
        }
      }
      const pattern = g.seconds[i % g.seconds.length];
      const seconds = b.medianSec ? pattern * (1 - b.styleStrength) + b.medianSec * b.styleStrength : pattern;
      // 长镜头分布饱和时，B 版在细节与停留间交替，C 版优先紧凑保留动作主体。
      const factor = plan.variant === 'B' ? (i % 3 === 1 ? 0.48 : 1.35) : plan.variant === 'C' ? 0.66 : 1;
      const explicitPrefSec = mergedStyle.preferredDurationSec ?? mergedStyle.duration;
      const weight = explicitPrefSec ?? tier * seconds * (1.5 - (ch.rules?.rhythm ?? b.rhythm)) * factor;
      const min = important || preserve || range ? s.durationMs : Math.min(400, s.durationMs);
      const cap = explicitPrefSec ? 1 : plan.variant === 'C' ? 0.76 : plan.variant === 'B' && i % 3 === 1 ? 0.68 : 1;
      const ideal = Math.min(
        s.durationMs,
        Math.max(min, Math.min(Math.round(s.durationMs * cap), ms(weight))),
      );
      return { ch, s, important, preserve, fixed: !!range, protectedSpan, chosenMoment, dialogue, min, ideal, len: 0 };
    }),
  );
  for (const id of [
    ...b.lockedShotIds,
    ...rows.filter((s) => s.kind !== 'audio' && (s.protected || s.favorite)).map((s) => s.shotId),
  ])
    if (!seen.has(id)) throw Error('计划遗漏保护镜头：' + id);
  for (const k of b.mustInclude)
    if (!choices.some(({ s }) => s.shotId === k || description(s).includes(k.toLowerCase())))
      throw Error('计划遗漏必选项：' + k);
  for (const id of Object.keys(plan.shots ?? {})) if (!seen.has(id)) throw Error('手法引用未知镜头 ' + id);
  let remaining = target;
  for (const item of choices)
    if (item.important || item.preserve || item.fixed) {
      item.len = item.min;
      remaining -= item.len;
    }
  if (remaining < 0) warnings.push('指定范围、保护镜头或完整对白超过目标时长，已保留，需人工确认');
  const chaptersWithLimits = plan.chapters.length > 1;
  function fill(set: typeof choices, budget: number) {
    for (const item of set) {
      if (item.len || budget < item.min) continue;
      item.len = Math.min(item.ideal, budget);
      budget -= item.len;
      remaining -= item.len;
    }
    for (const item of set) {
      if (budget <= 0) break;
      const extra = Math.min(item.s.durationMs - item.len, budget);
      if (!item.len && extra < 100) continue;
      item.len += extra;
      budget -= extra;
      remaining -= extra;
    }
  }
  if (chaptersWithLimits)
    for (const ch of plan.chapters) {
      const set = choices.filter((c) => c.ch.id === ch.id);
      fill(
        set,
        Math.min(
          remaining,
          ms(ch.targetDurationSec ?? b.targetDurationSec / plan.chapters.length) -
            set.reduce((n, i) => n + i.len, 0),
        ),
      );
    }
  if (remaining > 0) fill(choices, remaining);
  if (remaining > 0) warnings.push(`可用素材不足，短缺 ${(remaining / 1000).toFixed(3)} 秒；未循环填充`);
  if (ctx.selection?.length) {
    if (ctx.selection.some((k) => !ids.has(k) && !seen.has(k))) throw Error('局部选择已过期');
    for (const x of choices)
      if (!ctx.selection.includes(x.ch.id) && !ctx.selection.includes(x.s.shotId)) {
        if (x.important) throw Error('局部接受不能遗漏保护内容');
        x.len = 0;
      }
  }
  const used = new Set(choices.filter((c) => c.len).map((c) => c.s.shotId));
  let at = offset;
  const list = choices.filter((c) => c.len);
  if (!list.length) throw Error('当前选择无有效画面');
  const marked = new Set<string>();
  const cutBeats = (plan.snapToBeats === false ? [] : (ctx.beats ?? [])).map(ms);
  const styles = list.map(({ s, ch }) => ({ ...plan.globalStyle, ...ch.style, ...plan.shots?.[s.shotId] }));
  // 将变速与叠化造成的时长差补偿到仍有余量的镜头，保留固定范围和受保护对白。
  const speeds = (i: number, n: number) =>
    rates(list[i].preserve || list[i].dialogue.length || list[i].s.kind !== 'video' ? {} : styles[i], n);
  const ratioFor = (i: number, n: number) =>
    speeds(i, n).reduce((sum, x, _, all) => sum + 1 / x / all.length, 0);
  if (
    !ctx.selection?.length &&
    styles.some(
      (s) => (s.speedStyle && s.speedStyle !== 'normal') || (s.transitionOut && s.transitionOut !== 'cut'),
    )
  ) {
    let delta =
      target -
      list.reduce((sum, item, i) => {
        const style = styles[i],
          next = list[i + 1],
          r = speeds(i, item.len),
          overlap = ms(style.transitionSec ?? 0.35);
        const canBlend =
          next &&
          style.transitionOut &&
          style.transitionOut !== 'cut' &&
          item.len / r.length / r.at(-1)! > overlap &&
          next.len / speeds(i + 1, next.len).length / speeds(i + 1, next.len)[0] > overlap;
        return sum + Math.round(item.len * ratioFor(i, item.len)) - (canBlend ? overlap : 0);
      }, 0);
    for (let i = list.length - 1; i >= 0 && delta; i--) {
      const x = list[i];
      if (x.fixed || x.important || x.preserve) continue;
      const ratio = ratioFor(i, x.len),
        change = Math.max(x.min - x.len, Math.min(x.s.durationMs - x.len, Math.round(delta / ratio)));
      x.len += change;
      delta -= Math.round(change * ratio);
    }
  }
  let incoming = 0;
  let beatIndex = 0,
    captionCredit = 1;
  for (let i = 0; i < list.length; i++) {
    const item = list[i],
      next = list[i + 1],
      { s, ch } = item;
    const style = styles[i];
    const factor = ratioFor(i, item.len);
    const transition = style.transitionOut ?? 'cut';
    const overlap = next && transition !== 'cut' ? ms(style.transitionSec ?? 0.35) : 0;
    if (
      next &&
      !item.fixed &&
      !next.fixed &&
      !item.preserve &&
      !next.preserve &&
      !item.important &&
      !next.important &&
      cutBeats.length
    ) {
      const goal = at - offset + Math.round(item.len * factor) - overlap;
      const tolerance = plan.snapToBeats ? 250 : 120;
      while (beatIndex < cutBeats.length && cutBeats[beatIndex] < goal - tolerance) beatIndex++;
      let nearest = cutBeats[beatIndex];
      for (let j = beatIndex + 1; j < cutBeats.length && cutBeats[j] <= goal + tolerance; j++)
        if (Math.abs(cutBeats[j] - goal) < Math.abs(nearest - goal)) nearest = cutBeats[j];
      const shift = Math.round((nearest - goal) / factor);
      if (
        Math.abs(nearest - goal) <= tolerance &&
        item.len + shift >= item.min &&
        item.len + shift <= s.durationMs &&
        next.len - shift >= next.min &&
        next.len - shift <= next.s.durationMs
      ) {
        item.len += shift;
        next.len -= shift;
      }
    }
    const chapterStart = !marked.has(ch.id);
    if (chapterStart) {
      doc.markers.push({ id: `${pid}-m${i}`, time: at / 1000, label: ch.name });
      marked.add(ch.id);
    }
    const len = item.len,
      center = item.protectedSpan
        ? (item.protectedSpan.startMs + item.protectedSpan.endMs) / 2
        : item.chosenMoment && item.chosenMoment.startMs >= s.startMs && item.chosenMoment.endMs <= s.endMs
          ? (item.chosenMoment.startMs + item.chosenMoment.endMs) / 2
          : s.bestRange && !s.uncertain
            ? (s.bestRange.startMs + s.bestRange.endMs) / 2
            : s.startMs + s.durationMs * (plan.variant === 'B' ? 0.56 : plan.variant === 'C' ? 0.38 : 0.5);
    let start = Math.max(s.startMs, Math.min(s.endMs - len, Math.round(center - len / 2))),
      end = start + len;
    if (item.protectedSpan) {
      start = Math.max(s.startMs, Math.min(start, item.protectedSpan.startMs));
      end = Math.min(s.endMs, Math.max(end, item.protectedSpan.endMs));
      if (end - start < len && end < s.endMs) end = Math.min(s.endMs, start + len);
      if (end - start < len && start > s.startMs) start = Math.max(s.startMs, end - len);
    }
    if (start < s.startMs || end > s.endMs || end - start < 100) throw Error('源范围越界：' + s.shotId);
    if ((s.quality?.blackRatio ?? 0) >= 0.99) warnings.push('近全黑镜头，需确认意图：' + s.shotId);
    if (s.status === 'review') warnings.push('待复核：' + s.shotId);
    const voice =
      item.dialogue.length > 0 ||
      (s.status === 'confirmed' && (s.audioRole === 'dialogue' || s.audioRole === 'voiceover'));
    const intentStyle = style as ShotIntentPlan;
    const volume =
      intentStyle.naturalSound === 'mute'
        ? 0
        : intentStyle.naturalSound === 'reduce'
          ? Math.min(0.45, b.naturalSoundRatio)
          : intentStyle.naturalSound === 'preserve' || voice || ch.rules?.preferNaturalSound
            ? 1
            : b.naturalSoundRatio;
    const clip = defaultClipForDoc(doc, {
      id: `${pid}-a${i}`,
      type: s.kind === 'image' ? 'image' : 'video',
      name: ch.name + ' · ' + s.shotId,
      src: s.sourcePath,
      inPoint: start / 1000,
      outPoint: end / 1000,
      at: at / 1000,
      volume,
      audioEq: voice && b.musicAssetId ? 'clear-voice' : 'flat',
    });
    const { pieces, durationMs } = expandShot(clip, style, speeds(i, len));
    const last = pieces.at(-1)!;
    const out =
      overlap &&
      next &&
      overlap < ms(last.duration) &&
      overlap + incoming < durationMs &&
      overlap < Math.floor(next.len / speeds(i + 1, next.len).length / speeds(i + 1, next.len)[0])
        ? overlap
        : 0;
    if (out)
      last.transitionOut = {
        type:
          transition === 'fade_black' ? 'fade-black' : transition === 'whip_blur' ? 'whip_blur' : 'dissolve',
        duration: out / 1000,
      };
    else if (overlap) warnings.push('转场余量不足，保留硬切 ' + s.shotId);
    const visible = durationMs - out;
    const look = style.lookPreset;
    if (look) {
      const prev = grade.clips.at(-1);
      if (prev?.filter.presetId === look && ms(prev.at + prev.duration) === at) {
        prev.duration = prev.outPoint = (ms(prev.duration) + visible) / 1000;
      } else
        grade.clips.push(
          defaultClipForDoc(doc, {
            type: 'adjustment',
            name: look,
            id: pid + '-look' + i,
            at: at / 1000,
            duration: visible / 1000,
            filter: masterGrade(look),
          }),
        );
    }
    if (chapterStart && ch.title)
      sub.clips.push(
        defaultClipForDoc(doc, {
          id: pid + '-title' + i,
          type: 'text',
          at: at / 1000,
          duration: Math.min(2.6, visible / 1000),
          text: masterTitle(style.titleStyle ?? 'minimal_fade', ch.title, doc.width, doc.height),
        }),
      );
    // 出点的负值作用于下一镜头。只借用同一镜头内的余量，不越过原片或裁掉对白。
    if (
      s.kind === 'video' &&
      s.audioFeatures.state !== 'none' &&
      volume > 0 &&
      (voice || list.length > 1 || b.audioOverlapMs || pieces.length > 1)
    ) {
      const cross = (j: number) =>
        ms(
          styles[j]?.audioCrossfadeSec ??
            (b.audioOverlapMs
              ? b.audioOverlapMs / 500
              : list[j]?.s.assetId !== list[j + 1]?.s.assetId
                ? 0.32
                : 0),
        );
      const requested = (j: number, sign: number) =>
        Math.max(0, sign * ms(styles[j]?.audioLeadSec ?? 0), b.audioOverlapMs);
      const before = i ? Math.max(incoming, cross(i - 1)) : 0,
        after = next ? Math.max(out, cross(i)) : 0;
      const lead =
        i && !voice
          ? Math.min(
              at - offset,
              Math.floor((start - s.startMs) / pieces[0].speed),
              Math.max(requested(i - 1, -1), Math.ceil((before - incoming) / 2)),
            )
          : 0;
      const tail =
        next && !voice
          ? Math.min(
              Math.floor(next.len / 4),
              Math.floor((s.endMs - end) / last.speed),
              Math.max(requested(i, 1), Math.ceil((after - out) / 2)),
            )
          : 0;
      const track = voice ? (s.audioRole === 'voiceover' ? voiceover : voices) : ambience;
      for (const [k, p] of pieces.entries()) {
        const pre = k ? 0 : lead,
          post = p === last ? tail : 0;
        const audio = defaultClipForDoc(doc, {
          type: 'audio',
          shotGroup: clip.id,
          id: pid + '-sound' + i + (k ? '-' + k : ''),
          src: s.sourcePath,
          at: p.at - pre / 1000,
          inPoint: (ms(p.inPoint) - Math.floor(pre * p.speed)) / 1000,
          outPoint: (ms(p.outPoint) + Math.floor(post * p.speed)) / 1000,
          speed: p.speed,
          volume,
          audioEq: clip.audioEq,
          fadeIn: k ? 0 : Math.min(p.duration * 0.9, Math.max(pre, before) / 1000),
          fadeOut: p === last ? Math.min(p.duration * 0.9, Math.max(post, after) / 1000) : 0,
        });
        track.clips.push(audio);
        p.muted = true;
        if (voice || b.audioOverlapMs || plan.globalStyle || plan.shots || ch.style)
          decisions.push({
            chapterId: ch.id,
            shotId: s.shotId,
            clipId: audio.id,
            role: voice ? (s.audioRole === 'voiceover' ? 'Voiceover' : 'Dialogue') : 'Ambience',
            atMs: ms(audio.at),
            startMs: ms(audio.inPoint),
            endMs: ms(audio.outPoint),
            durationMs: ms(audio.duration),
            reason: voice ? '独立对白' : '原声 J ' + pre + 'ms / L ' + post + 'ms',
            kind: 'audio',
          });
      }
    }
    incoming = out;
    main.clips.push(...pieces);
    for (const piece of pieces)
      decisions.push({
        chapterId: ch.id,
        shotId: s.shotId,
        clipId: piece.id,
        atMs: ms(piece.at),
        durationMs: ms(piece.duration),
        startMs: ms(piece.inPoint),
        endMs: ms(piece.outPoint),
        role: intentStyle.role ?? 'A-Roll',
        intent: intentStyle.intent,
        kind: 'added',
        reason: [
          intentStyle.reason,
          item.important
            ? '保护内容'
            : item.preserve
              ? '完整对白/动作保护'
              : s.bestRange && !s.uncertain
                ? '语义推荐区间'
                : `按${g.name}节奏取景`,
          s.bestTakeRank ? `Take ${s.bestTakeRank}` : '',
          volume === 1 ? '保留原声' : `原声 ${Math.round(volume * 100)}%`,
        ]
          .filter(Boolean)
          .join(' · '),
      });
    let lastOverlay = at;
    for (const line of item.dialogue) {
      const begin = Math.max(start, line.startMs),
        finish = Math.min(end, line.endMs);
      if (finish - begin < 100) continue;
      const pos = at + begin - start;
      const subtitle = b.subtitleDensity > 0 && (line.locked || captionCredit >= 1);
      captionCredit = Math.min(1, captionCredit - (subtitle && !line.locked ? 1 : 0) + b.subtitleDensity);
      if (subtitle) {
        const caption = defaultClipForDoc(doc, {
          id: `${pid}-t${sub.clips.length}`,
          type: 'subtitle',
          at: pos / 1000,
          duration: (finish - begin) / 1000,
          text: style.titleStyle
            ? masterTitle(style.titleStyle, line.text, doc.width, doc.height)
            : { ...TEXT_PRESETS[0].style, content: line.text },
        });
        sub.clips.push(caption);
        decisions.push({
          chapterId: ch.id,
          shotId: s.shotId,
          clipId: caption.id,
          atMs: pos,
          durationMs: finish - begin,
          startMs: begin,
          endMs: finish,
          role: 'Subtitle',
          kind: 'overlay',
          reason: '来自转写 ' + line.segmentId,
        });
      }
      if (b.matchBroll && pos >= lastOverlay && !s.emotions?.length && finish - begin >= 1100) {
        const match = brollFor(
          line.text,
          rows.filter(
            (r) =>
              seen.has(r.shotId) &&
              !used.has(r.shotId) &&
              (!ctx.selection?.length ||
                ctx.selection.includes(r.shotId) ||
                (ctx.selection.includes(ch.id) && ch.shotIds.includes(r.shotId))) &&
              r.durationMs >= 600,
          ),
        );
        if (match) {
          const o = match.shot,
            d = Math.min(o.durationMs, finish - begin - 400, 3500);
          used.add(o.shotId);
          lastOverlay = pos + 200 + d;
          const overlay = defaultClipForDoc(doc, {
            id: `${pid}-b${i}-${over.clips.length}`,
            type: o.kind === 'image' ? 'image' : 'video',
            at: (pos + 200) / 1000,
            src: o.sourcePath,
            inPoint: o.startMs / 1000,
            outPoint: (o.startMs + d) / 1000,
            muted: true,
          });
          over.clips.push(overlay);
          decisions.push({
            chapterId: ch.id,
            shotId: o.shotId,
            clipId: overlay.id,
            atMs: pos + 200,
            durationMs: d,
            startMs: o.startMs,
            endMs: o.startMs + d,
            role: 'B-Roll',
            kind: 'overlay',
            reason: match.reason + '，保留 A-Roll 人声',
          });
        }
      }
    }
    at += visible;
  }
  // 按独立音轨实际重叠长度配对淡入淡出；没有可借用余量的硬切只保留防爆音短坡。
  const audioEdges = new Map<string, Clip[]>();
  for (const track of [voices, voiceover, ambience])
    for (const a of track.clips) {
      const group = audioEdges.get(a.shotGroup!) ?? [];
      group.push(a);
      audioEdges.set(a.shotGroup!, group);
    }
  for (let i = 1; i < list.length; i++) {
    const left = audioEdges.get(pid + '-a' + (i - 1))?.at(-1),
      right = audioEdges.get(pid + '-a' + i)?.[0];
    if (!left || !right || (!left.fadeOut && !right.fadeIn)) continue;
    const overlap = Math.max(0.008, left.at + left.duration - right.at);
    left.fadeOut = right.fadeIn = Math.min(overlap, left.duration * 0.95, right.duration * 0.95);
  }
  if (ctx.music && b.musicIntensity > 0) {
    const length = Math.min(at - offset, ctx.music.durationMs);
    if (length >= 100)
      music.clips.push(
        defaultClipForDoc(doc, {
          type: 'audio',
          id: pid + '-music',
          at: offset / 1000,
          src: ctx.music.sourcePath,
          duration: length / 1000,
          volume: b.musicIntensity,
          audioEq: 'auto-duck',
          fadeIn: 0.1,
          fadeOut: Math.min(0.5, length / 2000),
        }),
      );
  }
  if (music.clips.length) {
    const c = music.clips[0];
    decisions.push({
      chapterId: 'music',
      shotId: b.musicAssetId!,
      clipId: c.id,
      atMs: offset,
      durationMs: ms(c.duration),
      startMs: 0,
      endMs: ms(c.duration),
      role: 'Music',
      kind: 'audio',
      reason: '用户指定配乐，对白侧链闪避',
    });
  }
  const tracks = [grade, sub, over, main, voices, voiceover, ambience, music].filter((t) => t.clips.length);
  if (tracks.some((t) => base.tracks.some((old) => old.id === t.id))) throw Error('该计划轨道已存在，请刷新');
  doc.tracks = [...tracks, ...doc.tracks];
  if (offset) warnings.push('非空工程：在末尾追加新轨，不替换原有剪辑');
  return {
    doc,
    decisions,
    warnings,
    durationMs: at - offset,
    offsetMs: offset,
    trackCount: tracks.length,
    added: tracks.reduce((n, t) => n + t.clips.length, 0),
    unused: choices.filter((c) => !used.has(c.s.shotId)).map((c) => c.s.shotId),
  };
}
