import { z } from 'zod';
import { ratio, styleSettings, type StyleSettings } from './contracts.js';

export type PreferenceOrigin = 'computed' | 'confirmed' | 'inferred';

export interface StylePreferenceEntry<T = unknown> {
  value: T;
  confidence: number;
  evidenceCount: number;
  source: PreferenceOrigin;
  updatedAt: number;
  applicableGenres: string[];
  note?: string;
}

export interface StyleDnaProfile {
  id: string;
  name: string;
  revision: string;
  source: string;
  settings: StyleSettings;
  computed: Record<string, StylePreferenceEntry>;
  confirmed: Record<string, StylePreferenceEntry>;
  inferred: Record<string, StylePreferenceEntry>;
  rejectedTechniques: Record<string, { count: number; lastReason?: string; updatedAt: number }>;
  authorizedProjectIds: string[];
  metrics?: Record<string, unknown>;
  feedback?: Record<string, number>;
  updatedAt: number;
}

export const stylePreferencePatchSchema = z
  .object({
    key: z.string().min(1),
    value: z.unknown(),
    source: z.enum(['confirmed', 'inferred']).default('confirmed'),
    confidence: ratio.default(0.95),
    applicableGenres: z.array(z.string().min(1)).default(['*']),
    note: z.string().optional(),
  })
  .strict();

export function createStyleDnaProfile(input: {
  id: string;
  name: string;
  revision: string;
  source: string;
  settings: StyleSettings;
  metrics?: Record<string, unknown>;
  feedback?: Record<string, number>;
  authorizedProjectIds?: string[];
  now?: number;
}): StyleDnaProfile {
  const now = input.now ?? Date.now();
  const computed: Record<string, StylePreferenceEntry> = {};
  for (const [k, v] of Object.entries(input.settings)) {
    if (v === undefined) continue;
    computed[k] = {
      value: v,
      confidence: 0.7,
      evidenceCount: 1,
      source: 'computed',
      updatedAt: now,
      applicableGenres: ['*'],
    };
  }
  return {
    id: input.id,
    name: input.name,
    revision: input.revision,
    source: input.source,
    settings: styleSettings.parse(input.settings),
    computed,
    confirmed: {},
    inferred: {},
    rejectedTechniques: {},
    authorizedProjectIds: input.authorizedProjectIds ?? [],
    metrics: input.metrics,
    feedback: input.feedback,
    updatedAt: now,
  };
}

export function resolveEffectiveStyle(
  profile: StyleDnaProfile,
  genre: string,
  briefOverrides: Partial<StyleSettings> = {},
): StyleSettings {
  const pick = <K extends keyof StyleSettings>(key: K): StyleSettings[K] | undefined => {
    if (briefOverrides[key] !== undefined) return briefOverrides[key];
    const matchesGenre = (entry?: StylePreferenceEntry) =>
      entry && (entry.applicableGenres.includes('*') || entry.applicableGenres.includes(genre));
    if (matchesGenre(profile.confirmed[key])) return profile.confirmed[key].value as StyleSettings[K];
    if (matchesGenre(profile.inferred[key]) && profile.inferred[key].confidence >= 0.65)
      return profile.inferred[key].value as StyleSettings[K];
    if (matchesGenre(profile.computed[key])) return profile.computed[key].value as StyleSettings[K];
    return profile.settings[key];
  };
  return {
    rhythm: pick('rhythm'),
    naturalSoundRatio: pick('naturalSoundRatio'),
    subtitleDensity: pick('subtitleDensity'),
    musicIntensity: pick('musicIntensity'),
    medianSec: pick('medianSec'),
    matchBroll: pick('matchBroll'),
  };
}
