import type { ShotRecord } from '../intelligence/contracts.js';

export type ShotRelationType =
  | 'SAME_EVENT'
  | 'BEFORE_AFTER'
  | 'SAME_SUBJECT'
  | 'ESTABLISH_DETAIL'
  | 'ACTION_REACTION'
  | 'MATCH_ACTION'
  | 'MATCH_DIRECTION'
  | 'MATCH_COMPOSITION'
  | 'MATCH_COLOR'
  | 'AUDIO_BRIDGE'
  | 'CONTRAST'
  | 'DUPLICATE'
  | 'CONTINUITY_RISK';

export interface ShotEdge {
  fromShotId: string;
  toShotId: string;
  relation: ShotRelationType;
  weight: number;
  confirmedByAgent: boolean;
  reasons: string[];
  risks: string[];
}

export interface ShotGraphIndex {
  byId: Map<string, ShotRecord>;
  byAsset: Map<string, ShotRecord[]>;
  byScene: Map<string, ShotRecord[]>;
  bySubject: Map<string, ShotRecord[]>;
  byDate: Map<string, ShotRecord[]>;
  byDirection: Map<string, ShotRecord[]>;
  chronoOrder: ShotRecord[];
}

const SCALE_RANK: Record<string, number> = {
  extreme_wide: 1,
  wide: 2,
  全景: 2,
  远景: 1,
  medium_wide: 3,
  medium: 4,
  中景: 4,
  medium_close: 5,
  近景: 5,
  close: 6,
  特写: 6,
  detail: 7,
  局部: 7,
};

export function scaleRank(scale?: string): number | undefined {
  if (!scale) return undefined;
  const k = scale.trim().toLowerCase();
  for (const [key, val] of Object.entries(SCALE_RANK)) {
    if (k.includes(key)) return val;
  }
  return undefined;
}

export function buildShotGraphIndex(shots: ShotRecord[]): ShotGraphIndex {
  const byId = new Map<string, ShotRecord>();
  const byAsset = new Map<string, ShotRecord[]>();
  const byScene = new Map<string, ShotRecord[]>();
  const bySubject = new Map<string, ShotRecord[]>();
  const byDate = new Map<string, ShotRecord[]>();
  const byDirection = new Map<string, ShotRecord[]>();

  const pushBucket = (map: Map<string, ShotRecord[]>, key: string | undefined, s: ShotRecord) => {
    if (!key) return;
    const norm = key.trim().toLowerCase();
    if (!norm) return;
    let list = map.get(norm);
    if (!list) {
      list = [];
      map.set(norm, list);
    }
    if (list.length < 120) list.push(s);
  };

  const valid = shots.filter((s) => s.kind !== 'audio' && !s.excluded);
  for (const s of valid) {
    byId.set(s.shotId, s);
    pushBucket(byAsset, s.assetId, s);
    pushBucket(byScene, s.scene, s);
    pushBucket(byDate, s.date, s);
    pushBucket(byDirection, s.motionDirection ?? s.quality?.motionDirection, s);
    if (s.status === 'confirmed') {
      for (const sub of s.subjects ?? []) pushBucket(bySubject, sub, s);
    }
  }

  const chronoOrder = [...valid].sort(
    (a, b) =>
      a.captureTime.localeCompare(b.captureTime) ||
      a.sourcePath.localeCompare(b.sourcePath) ||
      a.startMs - b.startMs,
  );

  return { byId, byAsset, byScene, bySubject, byDate, byDirection, chronoOrder };
}

function collectCandidatePool(index: ShotGraphIndex, anchor: ShotRecord, maxCandidates = 64): ShotRecord[] {
  const pool = new Map<string, ShotRecord>();
  const addList = (list?: ShotRecord[]) => {
    if (!list) return;
    for (const s of list) {
      if (s.shotId !== anchor.shotId && !pool.has(s.shotId)) {
        pool.set(s.shotId, s);
        if (pool.size >= maxCandidates) return;
      }
    }
  };

  addList(index.byScene.get((anchor.scene ?? '').toLowerCase()));
  if (anchor.status === 'confirmed') {
    for (const sub of anchor.subjects ?? []) {
      addList(index.bySubject.get(sub.toLowerCase()));
    }
  }
  addList(index.byAsset.get(anchor.assetId.toLowerCase()));
  addList(index.byDirection.get((anchor.motionDirection ?? anchor.quality?.motionDirection ?? '').toLowerCase()));
  addList(index.byDate.get(anchor.date.toLowerCase()));

  // Temporal neighbors in chronological order (local window avoids O(N^2))
  const pos = index.chronoOrder.findIndex((s) => s.shotId === anchor.shotId);
  if (pos >= 0) {
    const start = Math.max(0, pos - 12);
    const end = Math.min(index.chronoOrder.length, pos + 13);
    for (let i = start; i < end; i++) {
      const s = index.chronoOrder[i];
      if (s.shotId !== anchor.shotId && !pool.has(s.shotId)) {
        pool.set(s.shotId, s);
      }
    }
  }

  return [...pool.values()];
}

export function relateTwoShots(a: ShotRecord, b: ShotRecord): ShotEdge[] {
  const edges: ShotEdge[] = [];
  const bothConfirmed = a.status === 'confirmed' && b.status === 'confirmed';

  if (a.duplicateGroupId && a.duplicateGroupId === b.duplicateGroupId) {
    edges.push({
      fromShotId: a.shotId,
      toShotId: b.shotId,
      relation: 'DUPLICATE',
      weight: 0.95,
      confirmedByAgent: bothConfirmed,
      reasons: ['属于同一重复组 ' + a.duplicateGroupId],
      risks: ['相邻摆放会产生重复画面'],
    });
  }

  if (a.assetId === b.assetId && a.endMs <= b.startMs) {
    edges.push({
      fromShotId: a.shotId,
      toShotId: b.shotId,
      relation: 'BEFORE_AFTER',
      weight: 0.72,
      confirmedByAgent: true,
      reasons: ['同一素材先后时间段'],
      risks: b.startMs - a.endMs < 200 ? ['同素材近距切分可能造成跳切'] : [],
    });
  }

  if (bothConfirmed && a.scene && a.scene === b.scene) {
    edges.push({
      fromShotId: a.shotId,
      toShotId: b.shotId,
      relation: 'SAME_EVENT',
      weight: 0.82,
      confirmedByAgent: true,
      reasons: [`同场景/事件：${a.scene}`],
      risks: [],
    });
  }

  if (bothConfirmed && a.subjects?.length && b.subjects?.some((sub) => a.subjects?.includes(sub))) {
    const shared = a.subjects.filter((sub) => b.subjects?.includes(sub));
    edges.push({
      fromShotId: a.shotId,
      toShotId: b.shotId,
      relation: 'SAME_SUBJECT',
      weight: 0.78,
      confirmedByAgent: true,
      reasons: [`共同主体：${shared.join('、')}`],
      risks: [],
    });
  }

  const rA = scaleRank(a.shotScale);
  const rB = scaleRank(b.shotScale);
  if (rA !== undefined && rB !== undefined) {
    if (rB - rA >= 2) {
      edges.push({
        fromShotId: a.shotId,
        toShotId: b.shotId,
        relation: 'ESTABLISH_DETAIL',
        weight: 0.85,
        confirmedByAgent: bothConfirmed,
        reasons: [`景别递进：${a.shotScale} → ${b.shotScale}`],
        risks: [],
      });
    } else if (a.assetId === b.assetId && rA === rB && Math.abs(b.startMs - a.endMs) < 1500) {
      edges.push({
        fromShotId: a.shotId,
        toShotId: b.shotId,
        relation: 'CONTINUITY_RISK',
        weight: 0.6,
        confirmedByAgent: bothConfirmed,
        reasons: ['同素材同景别连续接剪'],
        risks: ['可能违反 30 度规则并产生跳切感'],
      });
    }
  }

  if (bothConfirmed && a.actions?.length && b.emotions?.length) {
    edges.push({
      fromShotId: a.shotId,
      toShotId: b.shotId,
      relation: 'ACTION_REACTION',
      weight: 0.84,
      confirmedByAgent: true,
      reasons: [`动作到反应：${a.actions[0]} → ${b.emotions[0]}`],
      risks: [],
    });
  }

  const dirA = a.motionDirection ?? a.quality?.motionDirection;
  const dirB = b.motionDirection ?? b.quality?.motionDirection;
  if (dirA && dirB && dirA !== 'static' && dirA === dirB) {
    edges.push({
      fromShotId: a.shotId,
      toShotId: b.shotId,
      relation: 'MATCH_DIRECTION',
      weight: 0.74,
      confirmedByAgent: false,
      reasons: [`运动方向一致：${dirA}`],
      risks: [],
    });
  }

  if (bothConfirmed && a.composition && b.composition && a.composition === b.composition) {
    edges.push({
      fromShotId: a.shotId,
      toShotId: b.shotId,
      relation: 'MATCH_COMPOSITION',
      weight: 0.7,
      confirmedByAgent: true,
      reasons: [`相似构图：${a.composition}`],
      risks: [],
    });
  }

  const colorsA = a.dominantColors ?? a.quality?.dominantColors ?? [];
  const colorsB = b.dominantColors ?? b.quality?.dominantColors ?? [];
  if (colorsA.length && colorsB.some((c) => colorsA.includes(c))) {
    edges.push({
      fromShotId: a.shotId,
      toShotId: b.shotId,
      relation: 'MATCH_COLOR',
      weight: 0.65,
      confirmedByAgent: false,
      reasons: ['相近主色调'],
      risks: [],
    });
  }

  if (a.audioFeatures.state !== 'none' && b.audioFeatures.state !== 'none') {
    const diffDb = Math.abs((a.audioFeatures.rmsDb ?? -30) - (b.audioFeatures.rmsDb ?? -30));
    if (diffDb <= 6 && (a.audioFeatures.usable?.length || b.audioFeatures.usable?.length)) {
      edges.push({
        fromShotId: a.shotId,
        toShotId: b.shotId,
        relation: 'AUDIO_BRIDGE',
        weight: 0.68,
        confirmedByAgent: false,
        reasons: ['声场电平接近，适合 J/L Cut 声桥过渡'],
        risks: [],
      });
    }
  }

  const brightDiff = Math.abs((a.quality?.brightness ?? 128) - (b.quality?.brightness ?? 128));
  const motionDiff = Math.abs((a.quality?.motion ?? 0) - (b.quality?.motion ?? 0));
  if (brightDiff > 45 || motionDiff > 18) {
    edges.push({
      fromShotId: a.shotId,
      toShotId: b.shotId,
      relation: 'CONTRAST',
      weight: 0.62,
      confirmedByAgent: false,
      reasons: [
        brightDiff > 45 ? `明暗反差较大 (${Math.round(brightDiff)})` : '动静节奏反差明显',
      ],
      risks: brightDiff > 65 ? ['跨镜亮度跳变明显，需确认是否刻意对比或加调整层'] : [],
    });
  }

  if (bothConfirmed && a.actions?.some((act) => b.actions?.includes(act))) {
    edges.push({
      fromShotId: a.shotId,
      toShotId: b.shotId,
      relation: 'MATCH_ACTION',
      weight: 0.8,
      confirmedByAgent: true,
      reasons: ['延续同一动作'],
      risks: [],
    });
  }

  return edges;
}

export function findRelatedShots(
  shots: ShotRecord[],
  shotId: string,
  options: { relation?: ShotRelationType; limit?: number } = {},
) {
  const index = buildShotGraphIndex(shots);
  const anchor = index.byId.get(shotId);
  if (!anchor) throw Error('镜头不存在：' + shotId);
  const candidates = collectCandidatePool(index, anchor);
  const scored: Array<{
    shotId: string;
    score: number;
    relations: ShotEdge[];
    shot: ShotRecord;
  }> = [];

  for (const cand of candidates) {
    const edges = relateTwoShots(anchor, cand).filter(
      (e) => !options.relation || e.relation === options.relation,
    );
    if (!edges.length) continue;
    const score = edges.reduce((acc, e) => acc + (e.relation === 'CONTINUITY_RISK' ? -0.2 : e.weight), 0);
    scored.push({ shotId: cand.shotId, score: Number(score.toFixed(3)), relations: edges, shot: cand });
  }

  scored.sort((a, b) => b.score - a.score || a.shotId.localeCompare(b.shotId));
  return scored.slice(0, options.limit ?? 8);
}

export function compareShots(shots: ShotRecord[], shotIds: string[]) {
  const index = buildShotGraphIndex(shots);
  const items = shotIds.map((id) => {
    const s = index.byId.get(id);
    if (!s) throw Error('镜头不存在：' + id);
    return {
      shotId: s.shotId,
      assetId: s.assetId,
      durationMs: s.durationMs,
      status: s.status,
      scene: s.scene,
      shotScale: s.shotScale,
      motionDirection: s.motionDirection ?? s.quality?.motionDirection,
      technicalScore: s.technicalScore,
      sharpness: s.quality?.sharpness,
      brightness: s.quality?.brightness,
      motion: s.quality?.motion,
      audioState: s.audioFeatures.state,
      rmsDb: s.audioFeatures.rmsDb,
      bestStableRange: s.bestStableRange,
      bestActionRange: s.bestActionRange ?? s.bestMotionRange,
      bestAudioRange: s.bestAudioRange,
      bestTakeRank: s.bestTakeRank,
      duplicateGroupId: s.duplicateGroupId,
    };
  });

  const pairEdges: ShotEdge[] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = index.byId.get(items[i].shotId)!;
      const b = index.byId.get(items[j].shotId)!;
      pairEdges.push(...relateTwoShots(a, b));
    }
  }
  return { items, relations: pairEdges };
}
