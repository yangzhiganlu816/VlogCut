import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildOpenFilmSceneHtml } from './media-synth.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');

const REQUIRED_GENRES = [
  'daily_campus_vlog',
  'product_intro',
  'travel_short',
  'talking_head',
  'knowledge_explainer',
];

const CANONICAL_WEIGHTS = {
  materialSelection: 20,
  narrativeStructure: 15,
  editingRhythm: 15,
  visualAesthetic: 15,
  shotContinuity: 10,
  soundDesign: 10,
  intentMatch: 10,
  technicalQuality: 5,
};

const AESTHETIC_DIMENSIONS = [
  'hook_strength',
  'template_cliche',
  'visual_repetition',
  'mobile_readability',
  'motion_info_value',
  'meaningless_transition',
  'rhythm_mechanical',
  'sound_naturalness',
  'intent_alignment',
];

const VALID_GRAPHICS_POLICIES = ['none', 'minimal_labels', 'selective_diagram', 'openfilm_mixed'];
const VALID_AUDIO_DIRECTIONS = ['original_only', 'dialogue_first', 'ambience_bridge', 'voiceover_led', 'authorized_music'];
const VALID_STORYBOARD_COMPLEXITIES = ['simple', 'standard', 'complex'];

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function htmlMatchesSelector(html, selector) {
  if (typeof selector !== 'string' || !selector.trim()) return false;
  const s = selector.trim();
  if (s.startsWith('#')) {
    const idVal = escapeRegExp(s.slice(1));
    return new RegExp(`id\\s*=\\s*["']${idVal}["']`).test(html);
  }
  if (s.startsWith('.')) {
    const clsVal = escapeRegExp(s.slice(1));
    return new RegExp(`class\\s*=\\s*["'][^"']*\\b${clsVal}\\b[^"']*["']`).test(html);
  }
  const attrMatch = /^\[([a-zA-Z0-9_-]+)\s*=\s*["']([^"']+)["']\]$/.exec(s);
  if (attrMatch) {
    const attrName = escapeRegExp(attrMatch[1]);
    const attrVal = escapeRegExp(attrMatch[2]);
    return new RegExp(`${attrName}\\s*=\\s*["']${attrVal}["']`).test(html);
  }
  return html.includes(s);
}

const FORBIDDEN_PROMPT_JARGON_RE =
  /\b(OpenFilm|LUFS|J-Cut|L-Cut|storyboard|overrides|shotScale|MCP|ffmpeg|ffprobe|filter_complex|keyframe|codec)\b/i;

const ASSERT_MUSIC_FORBIDDEN_RE =
  /(?:^|[\s:/_.-])(synthetic|synthesized|bgm_chill|music-signal-green|procedural|generated|programmatic|waveform|anoisesrc|sine|程序合成|波形合成)(?:$|[\s:=/_.-])/i;

const ABSOLUTE_OR_EXTERNAL_PATH_RE = /(?:[A-Za-z]:\\|\/Users\/|\/home\/|\\\\|\.\.\/|\.\.\\)/;

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function walkStrings(value, visitor, currentPath = '$') {
  if (typeof value === 'string') {
    visitor(value, currentPath);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      walkStrings(value[i], visitor, `${currentPath}[${i}]`);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      walkStrings(v, visitor, `${currentPath}.${k}`);
    }
  }
}

function walkNumbers(value, visitor, currentPath = '$') {
  if (typeof value === 'number') {
    visitor(value, currentPath);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      walkNumbers(value[i], visitor, `${currentPath}[${i}]`);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      walkNumbers(v, visitor, `${currentPath}.${k}`);
    }
  }
}

export function runValidateOnly() {
  const requiredFiles = [
    'README.md',
    'framework.json',
    'rubric.json',
    'media-synth.mjs',
    'run-smoke.mjs',
    path.join('fixtures', 'index.json'),
    ...REQUIRED_GENRES.map((g) => path.join('fixtures', `${g}.json`)),
  ];

  for (const rel of requiredFiles) {
    const abs = path.join(HERE, rel);
    assert.ok(fs.existsSync(abs), `Missing required deliverable: benchmarks/beta2/${rel.replaceAll('\\', '/')}`);
  }

  const readmeText = fs.readFileSync(path.join(HERE, 'README.md'), 'utf8');
  assert.ok(readmeText.includes('Engineering Acceptance'), 'README.md must explain Engineering Acceptance');
  assert.ok(readmeText.includes('Work Acceptance'), 'README.md must explain Work Acceptance');
  assert.ok(readmeText.includes('UNVERIFIED'), 'README.md must reference UNVERIFIED honesty status');

  const framework = readJson(path.join(HERE, 'framework.json'));
  const armIds = (framework.arms ?? []).map((a) => a.armId);
  assert.deepEqual(
    armIds,
    ['arm_a_generic_cli', 'arm_b_openfilm_only', 'arm_c_vlogcut_beta2'],
    'framework.json must define exact 3 arms',
  );

  const metricsFields = Object.keys(framework.telemetrySchema?.metricsFields ?? {});
  for (const reqField of [
    'totalTokens',
    'elapsedMs',
    'renderCount',
    'framePreviewCount',
    'reworkCount',
    'humanTakeoverCount',
    'materialMisuseCount',
  ]) {
    assert.ok(metricsFields.includes(reqField), `framework.json telemetrySchema.metricsFields missing ${reqField}`);
  }
  const topFields = framework.telemetrySchema?.requiredTopLevelFields ?? [];
  for (const reqTop of ['honestyStatus', 'evidenceRefs', 'materialMisuseBreakdown', 'metrics']) {
    assert.ok(topFields.includes(reqTop), `framework.json requiredTopLevelFields missing ${reqTop}`);
  }
  for (const hs of ['ACTUAL', 'SIMULATED', 'UNVERIFIED']) {
    assert.ok(Object.hasOwn(framework.honestyStatuses ?? {}, hs), `framework.json honestyStatuses missing ${hs}`);
  }
  assert.equal(
    framework.acceptanceTracks?.workAcceptance?.requiredStatusBeforeHumanBlindReview,
    'UNVERIFIED',
    'Work acceptance must require UNVERIFIED before blind human review',
  );
  walkStrings(framework, (val, loc) => {
    if (loc === '$.sharedInputRules.tempIsolationRule') return;
    assert.ok(!ABSOLUTE_OR_EXTERNAL_PATH_RE.test(val), `Forbidden absolute/external path in framework.json at ${loc}: ${val}`);
  });

  const rubric = readJson(path.join(HERE, 'rubric.json'));
  const dims = rubric.dimensions ?? [];
  assert.equal(dims.length, 8, 'rubric.json must contain exactly 8 dimensions');
  assert.equal(new Set(dims.map((d) => d.key)).size, 8, 'rubric.json dimension keys must be unique');
  let weightSum = 0;
  for (const d of dims) {
    assert.ok(
      Object.hasOwn(CANONICAL_WEIGHTS, d.key),
      `rubric.json dimension key "${d.key}" does not match BLIND_RUBRIC_WEIGHTS`,
    );
    assert.equal(
      d.weight,
      CANONICAL_WEIGHTS[d.key],
      `rubric.json weight mismatch for ${d.key}: expected ${CANONICAL_WEIGHTS[d.key]}, got ${d.weight}`,
    );
    assert.ok(typeof d.aliasKey === 'string' && d.aliasKey.length > 0, `rubric.json dimension ${d.key} missing aliasKey`);
    weightSum += d.weight;
  }
  assert.equal(weightSum, 100, `rubric.json weights must sum to 100, got ${weightSum}`);

  for (const evalType of ['human_blind_review', 'agent_self_review', 'deterministic_smoke']) {
    assert.ok(
      Object.hasOwn(rubric.evaluatorTypes ?? {}, evalType),
      `rubric.json missing evaluatorType: ${evalType}`,
    );
  }
  assert.equal((rubric.coverageTiers ?? []).length, 4, 'rubric.json must define 4 coverageTiers');

  const templates = rubric.evaluationTemplates ?? {};
  for (const armId of ['arm_a_generic_cli', 'arm_b_openfilm_only', 'arm_c_vlogcut_beta2']) {
    const tpl = templates[armId];
    assert.ok(tpl, `rubric.json missing evaluationTemplates.${armId}`);
    assert.equal(tpl.status, 'UNVERIFIED', `evaluationTemplates.${armId}.status must be UNVERIFIED`);
    assert.equal(tpl.scores, null, `evaluationTemplates.${armId}.scores must be null (no fake scores)`);
    assert.equal(
      tpl.weightedScoreOutOf100,
      null,
      `evaluationTemplates.${armId}.weightedScoreOutOf100 must be null`,
    );
    assert.equal(
      tpl.isBlindHumanVerified,
      false,
      `evaluationTemplates.${armId}.isBlindHumanVerified must be false`,
    );
    assert.equal(
      tpl.evaluatorType,
      'human_blind_review',
      `evaluationTemplates.${armId}.evaluatorType must be human_blind_review`,
    );
  }
  walkNumbers(templates, (num, loc) => {
    throw new Error(`Prefilled numeric blind score found in rubric.json evaluationTemplates at ${loc}: ${num}`);
  });
  walkStrings(rubric, (val, loc) => {
    assert.ok(!ABSOLUTE_OR_EXTERNAL_PATH_RE.test(val), `Forbidden absolute/external path in rubric.json at ${loc}: ${val}`);
  });

  const index = readJson(path.join(HERE, 'fixtures', 'index.json'));
  const indexIds = (index.genres ?? []).map((g) => g.fixtureId);
  assert.deepEqual(indexIds, REQUIRED_GENRES, 'fixtures/index.json must cover all 5 required genres');

  const fixtureSummaries = [];
  let trapsTotal = 0;

  for (const genreEntry of index.genres) {
    const fixturePath = path.join(HERE, 'fixtures', genreEntry.file);
    const fx = readJson(fixturePath);
    assert.equal(fx.fixtureId, genreEntry.fixtureId, `fixtureId mismatch in ${genreEntry.file}`);
    assert.ok(typeof fx.genreLabel === 'string' && fx.genreLabel.trim().length > 0, `${genreEntry.file} missing genreLabel`);
    assert.ok(typeof fx.userPrompt === 'string' && fx.userPrompt.trim().length >= 20, `${genreEntry.file} userPrompt too short`);
    assert.ok(/[\u4e00-\u9fff]/.test(fx.userPrompt), `${genreEntry.file} userPrompt must be natural Chinese`);
    assert.ok(
      !FORBIDDEN_PROMPT_JARGON_RE.test(fx.userPrompt),
      `${genreEntry.file} userPrompt contains forbidden technical jargon: ${fx.userPrompt}`,
    );

    walkStrings(fx, (val, loc) => {
      assert.ok(
        !ABSOLUTE_OR_EXTERNAL_PATH_RE.test(val),
        `Forbidden absolute/external path in ${genreEntry.file} at ${loc}: ${val}`,
      );
    });

    walkStrings(fx.syntheticMediaPlan ?? {}, (val, loc) => {
      assert.ok(
        !ASSERT_MUSIC_FORBIDDEN_RE.test(val),
        `assertMusic-unsafe token in ${genreEntry.file} at ${loc}: ${val}`,
      );
    });

    const assetMap = new Map();
    for (const a of fx.syntheticMediaPlan?.assets ?? []) {
      assert.ok(typeof a.filename === 'string' && a.filename.length > 0, `${genreEntry.file} asset missing filename`);
      assert.ok(!ASSERT_MUSIC_FORBIDDEN_RE.test(a.filename), `${genreEntry.file} unsafe filename: ${a.filename}`);
      assert.ok(
        typeof a.durationSec === 'number' && Number.isFinite(a.durationSec) && a.durationSec > 0,
        `${genreEntry.file} asset ${a.filename} must have durationSec > 0`,
      );
      if (a.kind === 'video') {
        assert.ok(
          typeof a.fps === 'number' && Number.isFinite(a.fps) && a.fps > 0,
          `${genreEntry.file} video asset ${a.filename} must have fps > 0`,
        );
        assert.ok(
          typeof a.width === 'number' && Number.isFinite(a.width) && a.width > 0,
          `${genreEntry.file} video asset ${a.filename} must have width > 0`,
        );
        assert.ok(
          typeof a.height === 'number' && Number.isFinite(a.height) && a.height > 0,
          `${genreEntry.file} video asset ${a.filename} must have height > 0`,
        );
      }
      assetMap.set(a.filename, a);
    }
    assert.ok(assetMap.size >= 2, `${genreEntry.file} must have >= 2 syntheticMediaPlan.assets`);

    for (const t of fx.transcripts ?? []) {
      const asset = assetMap.get(t.assetFile);
      assert.ok(asset, `${genreEntry.file} transcript references unknown assetFile: ${t.assetFile}`);
      const durMs = Math.round(asset.durationSec * 1000);
      for (const seg of t.segments ?? []) {
        assert.ok(seg.startMs >= 0 && seg.endMs > seg.startMs, `${genreEntry.file} invalid transcript segment range`);
        assert.ok(
          seg.endMs <= durMs,
          `${genreEntry.file} transcript segment endMs (${seg.endMs}) exceeds durationMs (${durMs}) for ${t.assetFile}`,
        );
      }
    }

    assert.ok(
      Array.isArray(fx.materialTraps) && fx.materialTraps.length >= 2,
      `${genreEntry.file} must have >= 2 materialTraps`,
    );
    trapsTotal += fx.materialTraps.length;

    assert.ok(
      Array.isArray(fx.expectedKnowledgeRefs) && fx.expectedKnowledgeRefs.length >= 1,
      `${genreEntry.file} must list >= 1 expectedKnowledgeRefs`,
    );
    for (const kRef of fx.expectedKnowledgeRefs) {
      const kPath = path.join(REPO_ROOT, 'assets', 'editorial-knowledge', `${kRef}.md`);
      assert.ok(fs.existsSync(kPath), `${genreEntry.file} references missing knowledge doc: ${kRef}`);
    }

    if (fx.fixtureId === 'product_intro' || fx.fixtureId === 'knowledge_explainer') {
      assert.equal(fx.openFilmRequirement?.required, true, `${genreEntry.file} must require OpenFilm scene`);
      assert.ok(
        typeof fx.openFilmRequirement?.justificationForGraphics === 'string' &&
          fx.openFilmRequirement.justificationForGraphics.trim().length > 0,
        `${genreEntry.file} must provide justificationForGraphics`,
      );
      assert.ok(
        Array.isArray(fx.openFilmRequirement?.expectedEditableSelectors) &&
          fx.openFilmRequirement.expectedEditableSelectors.length >= 1,
        `${genreEntry.file} must specify expectedEditableSelectors`,
      );
      assert.ok(
        Array.isArray(fx.openFilmRequirement?.sampleOverrides) && fx.openFilmRequirement.sampleOverrides.length >= 1,
        `${genreEntry.file} must specify sampleOverrides`,
      );
      const sceneSpec = (fx.syntheticMediaPlan?.scenes ?? []).find(
        (sc) => sc.scenePath === fx.openFilmRequirement.scenePath,
      );
      assert.ok(
        sceneSpec,
        `${genreEntry.file} syntheticMediaPlan.scenes missing scenePath ${fx.openFilmRequirement.scenePath}`,
      );
      const sceneHtml = buildOpenFilmSceneHtml(sceneSpec, fx);
      assert.ok(sceneHtml.includes('<meta name="viewport"'), `${genreEntry.file} scene HTML missing viewport meta`);
      assert.ok(sceneHtml.includes('window.film') && sceneHtml.includes('frame('), `${genreEntry.file} scene HTML missing window.film.frame`);
      for (const sel of fx.openFilmRequirement.expectedEditableSelectors) {
        assert.ok(
          htmlMatchesSelector(sceneHtml, sel),
          `${genreEntry.file} OpenFilm HTML missing expectedEditableSelector: ${sel}`,
        );
      }
      for (const ov of fx.openFilmRequirement.sampleOverrides) {
        assert.ok(
          typeof ov.at === 'string' && htmlMatchesSelector(sceneHtml, ov.at),
          `${genreEntry.file} OpenFilm HTML missing sampleOverrides[].at selector: ${ov.at}`,
        );
      }
    }

    const conceptAssert = fx.expectedDirectorAssertions?.conceptCompare;
    assert.ok(conceptAssert, `${genreEntry.file} missing conceptCompare assertions`);
    assert.ok(
      VALID_GRAPHICS_POLICIES.includes(conceptAssert.expectedGraphicsPolicy),
      `${genreEntry.file} invalid expectedGraphicsPolicy: ${conceptAssert.expectedGraphicsPolicy}`,
    );
    assert.ok(
      VALID_AUDIO_DIRECTIONS.includes(conceptAssert.expectedAudioDirection),
      `${genreEntry.file} invalid expectedAudioDirection: ${conceptAssert.expectedAudioDirection}`,
    );
    const sbAssert = fx.expectedDirectorAssertions?.storyboard;
    assert.ok(sbAssert, `${genreEntry.file} missing storyboard assertions`);
    assert.ok(
      VALID_STORYBOARD_COMPLEXITIES.includes(sbAssert.expectedComplexity),
      `${genreEntry.file} invalid expectedComplexity: ${sbAssert.expectedComplexity}`,
    );
    const reviewLoop = fx.expectedDirectorAssertions?.reviewReworkLoop;
    assert.ok(reviewLoop?.finalReviewMustPass, `${genreEntry.file} missing reviewReworkLoop`);
    assert.ok(
      Array.isArray(reviewLoop.initialIssueDimensions) && reviewLoop.initialIssueDimensions.length >= 1,
      `${genreEntry.file} reviewReworkLoop.initialIssueDimensions must be non-empty`,
    );
    for (const dim of reviewLoop.initialIssueDimensions) {
      assert.ok(
        AESTHETIC_DIMENSIONS.includes(dim),
        `${genreEntry.file} invalid initialIssueDimension: ${dim}`,
      );
    }

    fixtureSummaries.push({
      fixtureId: fx.fixtureId,
      genreLabel: fx.genreLabel,
      assetsCount: assetMap.size,
      scenesCount: (fx.syntheticMediaPlan?.scenes ?? []).length,
      trapsCount: fx.materialTraps.length,
      openFilmRequired: Boolean(fx.openFilmRequirement?.required),
    });
  }

  return {
    mode: 'validate-only',
    status: 'PASS',
    validatedAt: new Date().toISOString(),
    honestyStatus: 'ACTUAL',
    workAcceptanceStatus: 'UNVERIFIED',
    armsValidated: armIds,
    rubricWeightSum: weightSum,
    rubricDimensions: dims.map((d) => ({ key: d.key, aliasKey: d.aliasKey, weight: d.weight })),
    genresValidated: fixtureSummaries,
    trapsTotal,
  };
}

function pickOverlappingShot(shots, startMs, endMs) {
  let best = null;
  let bestOverlap = 0;
  for (const s of shots) {
    const overlap = Math.min(s.endMs, endMs) - Math.max(s.startMs, startMs);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = s;
    }
  }
  return best;
}

function buildAllPassChecks(evidenceIdVisual, evidenceIdAudio, dimensionOverrides = {}) {
  return AESTHETIC_DIMENSIONS.map((dim) => {
    const ov = dimensionOverrides[dim];
    if (ov) return { dimension: dim, ...ov };
    return {
      dimension: dim,
      verdict: 'pass',
      observation: `已依据实证核验维度 ${dim}，表现符合本类型剪辑规范。`,
      evidenceIds: [dim === 'sound_naturalness' ? evidenceIdAudio : evidenceIdVisual],
    };
  });
}

async function runGenreClosedLoop(fixture, deps) {
  const {
    client,
    operations,
    countTokens,
    decodeToon,
    generateGenreSyntheticAssets,
    projectsDir,
    cpuOnly,
  } = deps;

  const startTime = Date.now();
  const projectId = `beta2_${fixture.fixtureId}`;
  const metrics = {
    mcpPayloadTokens: 0,
    modelActualTokens: null,
    modelActualTokensStatus: 'UNVERIFIED',
    totalTokens: null, // Deprecated alias kept null so callers do not confuse MCP payload tokens with LLM tokens
    elapsedMs: 0,
    modelElapsedMs: null,
    modelElapsedMsStatus: 'UNVERIFIED',
    mediaRenderElapsedMs: 0,
    renderCount: 0,
    framePreviewCount: 0,
    reworkCount: 0,
    humanTakeoverCount: 0,
    materialMisuseCount: null, // Populated from real measured checks at end of run
    materialMisuseUnverifiedChecks: ['truncatedProtectedActionOrDialogue', 'uninspectedEvidenceClaim'],
  };
  const materialMisuseBreakdown = {
    usedExcludedOrNgClip: null,
    overlappingDuplicateSpan: null,
    truncatedProtectedActionOrDialogue: null,
    unauthorizedSyntheticMusic: null,
    uninspectedEvidenceClaim: null,
  };
  const evidenceRefs = [];

  const callTool = async (name, args) => {
    metrics.mcpPayloadTokens += countTokens(JSON.stringify(args ?? {}));
    const res = await client.callTool({ name, arguments: args });
    const textBlocks = res.content?.filter((c) => c.type === 'text').map((c) => c.text) ?? [];
    const text = textBlocks.join('\n');
    metrics.mcpPayloadTokens += countTokens(text);
    if (res.isError) {
      throw new Error(`MCP tool ${name} failed: ${text}`);
    }
    const parsed = JSON.parse(textBlocks[0] ?? '{}');
    if (parsed && parsed.format === 'toon' && parsed.payload) {
      try {
        parsed.rows = decodeToon(parsed.payload).rows;
      } catch {
        // Leave raw payload if non-tabular
      }
    }
    return parsed;
  };

  const callOp = async (op, args = {}) => {
    const def = operations.get(op);
    assert.ok(def, `Operation not registered in operations map: ${op}`);
    const toolName = def.read ? 'vlog_read' : 'vlog_write';
    return callTool(toolName, { op, args: { projectId, ...args } });
  };

  // Stage 1: 需求 (Project + Preferences isolation + Knowledge)
  const createdProj = await callTool('vlog_create_project', {
    id: projectId,
    name: `Beta2 ${fixture.genreLabel}`,
    width: fixture.projectConfig.width,
    height: fixture.projectConfig.height,
    fps: fixture.projectConfig.fps,
  });
  const projDir = createdProj.projectDir || path.join(projectsDir, projectId);

  const prefsList = await callOp('preferences.manage', { action: 'list' });
  assert.ok(prefsList.tiers && prefsList.policyNote, 'preferences.manage list must return tiers & policyNote');

  const kRec = await callOp('knowledge.recommend', {
    stage: 'STORY_DESIGN',
    intent: fixture.userPrompt,
    genre: fixture.fixtureId,
    hasDialogue: (fixture.transcripts ?? []).length > 0,
    hasMusic: Boolean(fixture.projectConfig.hasAuthorizedMusic),
    limit: 6,
  });
  assert.ok(Array.isArray(kRec) ? kRec.length > 0 : Array.isArray(kRec.rows ?? kRec.items), 'knowledge.recommend returned empty');

  for (const kId of fixture.expectedKnowledgeRefs) {
    const doc = await callOp('knowledge.get', { id: kId });
    assert.equal(doc.id, kId, `knowledge.get failed for ${kId}`);
  }

  // Stage 2: 素材理解 (Synth media + Index + Transcripts + Source Evidence Ack + Selects + Decisions)
  const synth = await generateGenreSyntheticAssets(fixture, projDir);
  assert.equal(synth.assets.length, fixture.syntheticMediaPlan.assets.length);

  await callOp('library.index', { wait: true });
  const initialReport = await callOp('inspect.report', {});
  assert.ok(initialReport.assets.length >= synth.assets.length, 'inspect.report missing synthesized assets');

  const assetByFile = new Map();
  for (const a of initialReport.assets) {
    const base = path.basename(a.sourcePath);
    assetByFile.set(base, a);
  }

  for (const t of fixture.transcripts ?? []) {
    const asset = assetByFile.get(t.assetFile);
    assert.ok(asset, `Missing indexed asset for transcript: ${t.assetFile}`);
    await callOp('transcript.import', {
      assetId: asset.assetId,
      raw: t.segments,
      source: 'agent',
    });
  }

  const report = await callOp('inspect.report', {});
  const shotsByFile = new Map();
  for (const s of report.candidates) {
    const base = path.basename(s.sourcePath);
    const list = shotsByFile.get(base) ?? [];
    list.push(s);
    shotsByFile.set(base, list);
  }
  for (const list of shotsByFile.values()) {
    list.sort((a, b) => a.startMs - b.startMs);
  }

  const plannedSelects = [];
  for (let i = 0; i < fixture.syntheticMediaPlan.assets.length; i++) {
    const aPlan = fixture.syntheticMediaPlan.assets[i];
    const asset = assetByFile.get(aPlan.filename);
    assert.ok(asset, `Indexed asset missing for ${aPlan.filename}`);
    const durMs = Math.round(aPlan.durationSec * 1000);

    if (fixture.fixtureId === 'daily_campus_vlog' && aPlan.filename === 'campus_library_desk.mp4') {
      plannedSelects.push({
        selectId: 'sel_ng_lens',
        aPlan,
        asset,
        startMs: 0,
        endMs: 3500,
        eventGroup: '图书馆遮挡废片',
        takeRole: 'reject',
        semanticNote: '镜头遮挡失焦 NG 段',
        needsEvidence: false,
        usable: false,
      });
      plannedSelects.push({
        selectId: 'sel_lib_clean',
        aPlan,
        asset,
        startMs: 4000,
        endMs: durMs,
        eventGroup: '图书馆笔记',
        takeRole: 'highlight',
        needsEvidence: true,
        usable: true,
      });
      continue;
    }

    if (fixture.fixtureId === 'talking_head' && aPlan.filename === 'host_speech_take1.mp4') {
      plannedSelects.push({
        selectId: 'sel_speech_open',
        aPlan,
        asset,
        startMs: 400,
        endMs: 3200,
        eventGroup: '开场观点',
        takeRole: 'dialogue',
        needsEvidence: true,
        usable: true,
      });
      plannedSelects.push({
        selectId: 'sel_speech_retake_ng',
        aPlan,
        asset,
        startMs: 3400,
        endMs: 4800,
        eventGroup: '口误重录',
        takeRole: 'reject',
        semanticNote: '卡壳重说段排除',
        needsEvidence: false,
        usable: false,
      });
      plannedSelects.push({
        selectId: 'sel_speech_negation',
        aPlan,
        asset,
        startMs: 5200,
        endMs: 9000,
        eventGroup: '核心否定句',
        takeRole: 'dialogue',
        protectedRanges: [{ startMs: 5200, endMs: 9000 }],
        semanticNote: '保护否定词“并不是”完整不断句',
        needsEvidence: true,
        usable: true,
      });
      plannedSelects.push({
        selectId: 'sel_speech_close',
        aPlan,
        asset,
        startMs: 11200,
        endMs: 13600,
        eventGroup: '休息结论',
        takeRole: 'dialogue',
        needsEvidence: true,
        usable: true,
      });
      continue;
    }

    const selId = `sel_${i}_${aPlan.kind}`;
    const role = aPlan.kind === 'audio' ? 'ambience' : i === 0 ? 'best' : 'highlight';
    plannedSelects.push({
      selectId: selId,
      aPlan,
      asset,
      startMs: 0,
      endMs: Math.min(durMs, 4500),
      eventGroup: `场景_${i + 1}`,
      takeRole: role,
      needsEvidence: true,
      usable: aPlan.kind !== 'audio',
      isAudio: aPlan.kind === 'audio',
    });
  }

  const sourceVisualEvIds = [];
  const sourceAudioEvIds = [];
  const selectEvidenceById = new Map();
  const selectShotById = new Map();

  for (const spec of plannedSelects) {
    if (!spec.needsEvidence) {
      selectEvidenceById.set(spec.selectId, []);
      continue;
    }
    const fileShots = shotsByFile.get(spec.aPlan.filename) ?? [];
    const shot = pickOverlappingShot(fileShots, spec.startMs, spec.endMs);
    assert.ok(shot, `Missing overlapping shot for ${spec.aPlan.filename} [${spec.startMs}, ${spec.endMs}]`);
    selectShotById.set(spec.selectId, shot);

    const evStartMs = Math.max(shot.startMs, spec.startMs);
    const evEndMs = Math.min(shot.endMs, spec.endMs);
    assert.ok(evEndMs > evStartMs, `Empty clamped evidence span for ${spec.selectId}`);

    const evIdsForSelect = [];
    if (spec.aPlan.kind !== 'audio') {
      const evVis = await callOp('evidence.motion', {
        shotId: shot.shotId,
        mode: 'frame_sequence',
        startMs: evStartMs,
        endMs: evEndMs,
        fps: 8,
      });
      sourceVisualEvIds.push(evVis.evidenceId);
      evIdsForSelect.push(evVis.evidenceId);
    }
    const evAud = await callOp('evidence.motion', {
      shotId: shot.shotId,
      mode: 'audio_snippet',
      startMs: evStartMs,
      endMs: evEndMs,
    });
    sourceAudioEvIds.push(evAud.evidenceId);
    evIdsForSelect.push(evAud.evidenceId);
    selectEvidenceById.set(spec.selectId, evIdsForSelect);
  }

  const allSourceEvIds = [...sourceVisualEvIds, ...sourceAudioEvIds];
  await callOp('evidence.ack', {
    acks: allSourceEvIds.map((evidenceId) => ({ evidenceId, verified: true })),
  });

  // Build selects (explicitly excluding NG/blurry/retake traps)
  const selectItems = [];
  const usableSelectIds = [];
  let firstAudioSelectId;

  for (const spec of plannedSelects) {
    const shot = selectShotById.get(spec.selectId);
    const evIds = selectEvidenceById.get(spec.selectId) ?? [];
    selectItems.push({
      selectId: spec.selectId,
      assetId: spec.asset.assetId,
      ...(shot ? { shotId: shot.shotId } : {}),
      startMs: spec.startMs,
      endMs: spec.endMs,
      eventGroup: spec.eventGroup,
      takeRole: spec.takeRole,
      ...(spec.protectedRanges ? { protectedRanges: spec.protectedRanges } : {}),
      ...(spec.semanticNote ? { semanticNote: spec.semanticNote } : {}),
      evidenceIds: evIds,
    });
    if (spec.isAudio && !firstAudioSelectId) {
      firstAudioSelectId = spec.selectId;
    } else if (spec.usable) {
      usableSelectIds.push(spec.selectId);
    }
  }

  const selSubmit = await callOp('selects.submit', {
    expectedLibraryRevision: report.libraryRevision,
    idempotencyKey: `beta2-${fixture.fixtureId}-sel`,
    items: selectItems,
  });
  for (const sid of usableSelectIds) {
    const submittedItem = (selSubmit.items ?? []).find((it) => it.selectId === sid);
    assert.ok(submittedItem, `${fixture.fixtureId}: selects.submit missing ${sid}`);
    assert.notEqual(
      submittedItem.verificationState,
      'UNVERIFIED',
      `${fixture.fixtureId}: usable select ${sid} must not be UNVERIFIED`,
    );
  }
  if (firstAudioSelectId) {
    const submittedAudio = (selSubmit.items ?? []).find((it) => it.selectId === firstAudioSelectId);
    assert.ok(submittedAudio, `${fixture.fixtureId}: selects.submit missing audio select ${firstAudioSelectId}`);
    assert.equal(
      submittedAudio.verificationState,
      'VERIFIED',
      `${fixture.fixtureId}: audio select ${firstAudioSelectId} must be VERIFIED`,
    );
  }

  await callOp('decisions.submit', {
    expectedLibraryRevision: report.libraryRevision,
    expectedSelectsRevision: selSubmit.selectsRevision,
    decisions: usableSelectIds.map((sid, idx) => ({
      decisionId: `dec_${idx}`,
      selectId: sid,
      decisionType: 'preferred',
      recommendedRole: idx === 0 ? 'HOOK' : idx === usableSelectIds.length - 1 ? 'ENDING' : 'DEVELOPMENT',
      reasonSummary: `已核验源证据，保留自然节奏 (${sid})`,
      evidenceIds: selectEvidenceById.get(sid) ?? [],
    })),
  });
  const decManifest = await callOp('decisions.get', {});

  // Stage 3: 审美决策 (Concept Comparison + Anti-Template Guardrail)
  const expectedConcept = fixture.expectedDirectorAssertions.conceptCompare;
  const badConceptTest = await callOp('knowledge.concepts', {
    userGoal: fixture.userPrompt,
    platform: fixture.projectConfig.platform,
    hasAuthorizedMusic: fixture.projectConfig.hasAuthorizedMusic,
    concepts: [
      {
        conceptId: 'cliche_bad',
        title: '绿色科技黑绿霓虹卡片堆砌模板',
        purposeFit: '测试反模板拦截',
        narrativeStructure: '机械快剪',
        pacingDirection: 'dynamic',
        visualStyle: '绿色科技黑绿霓虹满屏卡片',
        graphicsPolicy: 'openfilm_mixed',
        audioDirection: 'authorized_music',
        needsAnimation: true,
        evidenceIds: [sourceVisualEvIds[0]],
        tradeoffs: '模板感过重且无授权配乐',
      },
      {
        conceptId: 'clean_alt',
        title: '克制实拍路线',
        purposeFit: '保持真实自然',
        narrativeStructure: '开场引入→过程展开→自然收束',
        pacingDirection: 'natural',
        visualStyle: '真实自然光影色调',
        graphicsPolicy: expectedConcept.expectedGraphicsPolicy,
        audioDirection: expectedConcept.expectedAudioDirection,
        needsAnimation: Boolean(fixture.openFilmRequirement.required),
        justificationForGraphics: fixture.openFilmRequirement.justificationForGraphics,
        evidenceIds: [sourceVisualEvIds[0]],
        tradeoffs: '克制保留原声',
      },
    ],
    selectedConceptId: 'cliche_bad',
    selectionReason: '负向护栏验证测试',
  });
  assert.ok(
    badConceptTest.antiTemplateWarnings.length > 0 || badConceptTest.constraintIssues.length > 0,
    `${fixture.fixtureId}: expected cliche/music/graphics guardrails to trigger`,
  );

  const primaryConceptId = 'primary_concept';
  const conceptResult = await callOp('knowledge.concepts', {
    userGoal: fixture.userPrompt,
    platform: fixture.projectConfig.platform,
    hasAuthorizedMusic: fixture.projectConfig.hasAuthorizedMusic,
    concepts: [
      {
        conceptId: primaryConceptId,
        title: `${fixture.genreLabel}自然叙事方案`,
        purposeFit: '贴合自然口语需求与真实素材条件',
        narrativeStructure: '高价值开场→因果递进→自然留白收尾',
        pacingDirection: 'natural',
        visualStyle: '克制中性色调与清晰层次',
        graphicsPolicy: expectedConcept.expectedGraphicsPolicy,
        audioDirection: expectedConcept.expectedAudioDirection,
        needsAnimation: Boolean(fixture.openFilmRequirement.required),
        needsVoiceover: fixture.fixtureId === 'knowledge_explainer',
        justificationForGraphics: fixture.openFilmRequirement.justificationForGraphics,
        evidenceIds: sourceVisualEvIds.slice(0, 2),
        tradeoffs: '优先保证信息清晰与自然呼吸感，拒绝过度包装。',
      },
      {
        conceptId: 'alt_concept',
        title: '紧凑信息快节奏备选方案',
        purposeFit: '压缩时长至更短节奏',
        narrativeStructure: '直入结论→要点串联',
        pacingDirection: 'brisk',
        visualStyle: '高对比简洁字幕版式',
        graphicsPolicy: fixture.openFilmRequirement.required ? 'minimal_labels' : 'none',
        audioDirection: 'original_only',
        needsAnimation: false,
        evidenceIds: sourceVisualEvIds.slice(0, 2),
        tradeoffs: '信息密度更高但呼吸空间更少',
      },
    ],
    selectedConceptId: primaryConceptId,
    selectionReason: '结构完整且满足无授权音乐与真实画面优先约束',
  });
  assert.equal(conceptResult.distinctnessCheck.passed, true, `${fixture.fixtureId}: distinctnessCheck must pass`);
  assert.equal(conceptResult.antiTemplateWarnings.length, 0, `${fixture.fixtureId}: unexpected antiTemplateWarnings`);

  // Stage 4: 分镜规划 (Storyboard + OpenFilm Scene)
  const expectedSb = fixture.expectedDirectorAssertions.storyboard;
  const sbScenes = [];
  let cursorMs = 0;
  for (let i = 0; i < expectedSb.minScenes; i++) {
    const selId = usableSelectIds[i % usableSelectIds.length];
    const dur = i % 2 === 0 ? 3200 : 2400;
    const isHtmlScene =
      fixture.openFilmRequirement.required && i === Math.min(2, expectedSb.minScenes - 1);
    sbScenes.push({
      sceneId: `sc_${i + 1}`,
      startMs: cursorMs,
      endMs: cursorMs + dur,
      sourceRefs: isHtmlScene
        ? [{ scenePath: fixture.openFilmRequirement.scenePath, selectId: selId }]
        : [{ selectId: selId }],
      visualContent: isHtmlScene ? '动态辅助标注/因果示意图层' : `分镜 ${i + 1} 实拍主体画面`,
      narrativePurpose: i === 0 ? '开场抓人' : i === expectedSb.minScenes - 1 ? '自然收束' : '主体推进',
      rationale: '对应已核验源素材精选段',
    });
    cursorMs += dur;
  }

  let beforeSceneHtmlSha256 = null;
  let mountedSceneClipId = null;

  if (fixture.openFilmRequirement.required) {
    const scenePath = fixture.openFilmRequirement.scenePath;
    const absScene = path.join(projDir, scenePath);
    const htmlContent = fs.readFileSync(absScene, 'utf8');
    beforeSceneHtmlSha256 = sha256File(absScene);

    const valRes = await callOp('scene.validate', { scenePath });
    assert.ok(valRes.hasViewport && valRes.hasWindowFilmFrame, `${fixture.fixtureId}: scene.validate contract failed`);

    const createdScene = await callOp('scene.create_editable', {
      scenePath,
      htmlContent,
      atSec: 2.0,
      durationSec: 3.5,
      addToTimeline: true,
    });
    assert.equal(createdScene.addedToTimeline, true);
    mountedSceneClipId = createdScene.clipId;

    const pf = await callOp('scene.preview_frame', {
      scenePath,
      timeSec: 1.0,
      width: 640,
      height: 360,
    });
    metrics.framePreviewCount++;
    assert.ok(fs.existsSync(path.join(projDir, pf.previewPath)), 'scene.preview_frame PNG not generated');
  }

  const sb = await callOp('storyboard.create', {
    title: `${fixture.genreLabel}分镜规划`,
    conceptId: primaryConceptId,
    userGoal: fixture.userPrompt,
    complexity: expectedSb.expectedComplexity,
    simplified: expectedSb.expectedSimplified,
    autoAdvanceSimple: true,
    explanation: '基于候选对比与源证据生成分镜',
    scenes: sbScenes,
  });
  assert.equal(sb.simplified, expectedSb.expectedSimplified, `${fixture.fixtureId}: simplified mismatch`);
  assert.equal(sb.requiresUserGate, expectedSb.expectedRequiresUserGate, `${fixture.fixtureId}: requiresUserGate mismatch`);

  const sbPrev = await callOp('storyboard.preview', { maxPreviews: 6 });
  for (const p of sbPrev.previews ?? []) {
    if (p.kind === 'scene_frame') metrics.framePreviewCount++;
  }
  const sbUpdated = await callOp('storyboard.update', {
    expectedRevision: sb.revision,
    patches: [{ sceneId: sbScenes[0].sceneId, patch: { status: 'approved' } }],
    explanation: '确认开场分镜状态',
  });
  const sbFetched = await callOp('storyboard.get', {});
  assert.ok(sbFetched, `${fixture.fixtureId}: storyboard.get returned empty`);
  assert.equal(sbFetched.storyboardId, sb.storyboardId, `${fixture.fixtureId}: storyboardId mismatch`);
  assert.equal(sbFetched.revision, sbUpdated.revision, `${fixture.fixtureId}: storyboard.get revision mismatch`);
  assert.notEqual(sbFetched.revision, sb.revision, `${fixture.fixtureId}: storyboard revision must advance`);
  const approvedScene = (sbFetched.scenes ?? []).find((s) => s.sceneId === sbScenes[0].sceneId);
  assert.equal(approvedScene?.status, 'approved', `${fixture.fixtureId}: storyboard.get missing approved status patch`);

  // Stage 5: 剪辑 (Story -> Roughcut Preview/Apply -> Craft & Audio Diagnostics)
  const storyChapters = usableSelectIds.map((sid, idx) => ({
    id: `ch_${idx + 1}`,
    name: `章节 ${idx + 1}`,
    entries: [
      {
        selectId: sid,
        ...(firstAudioSelectId && idx === 0 ? { audioSelectId: firstAudioSelectId } : {}),
        role: idx === 0 ? 'HOOK' : idx === usableSelectIds.length - 1 ? 'ENDING' : 'DEVELOPMENT',
      },
    ],
  }));

  const story = await callOp('story.create', {
    brief: {
      topic: fixture.genreLabel,
      genre: fixture.fixtureId,
      targetDurationSec: fixture.projectConfig.targetDurationSec,
      aspectRatio: fixture.projectConfig.aspectRatio,
    },
    expectedSelectsRevision: decManifest.selectsRevision,
    expectedDecisionRevision: decManifest.decisionRevision,
    chapters: storyChapters,
    explanation: '基于精选与决策编译初剪序列',
  });
  const planId = story.plans[0].planId;

  const tPrev0 = Date.now();
  const preview = await callOp('roughcut.preview', { planId, renderWatch: true });
  metrics.mediaRenderElapsedMs += Date.now() - tPrev0;
  if (preview.watchFile) metrics.renderCount++;
  await callOp('roughcut.apply', {
    planId,
    expectedRevision: preview.baseRevision,
    previewId: preview.previewId,
  });

  const craft = await callOp('craft.analyze', {});
  assert.ok(typeof craft.shotCount === 'number' && Array.isArray(craft.issues), 'craft.analyze invalid output');

  const sound = await callOp('audio.design', {
    hasAuthorizedMusic: fixture.projectConfig.hasAuthorizedMusic,
  });
  assert.ok(sound.summary && Array.isArray(sound.issues), 'audio.design invalid output');

  // Stage 6: 审片返工 (Negative Gate -> Round 1 Rework -> Localized Fix -> Round 2 Pass -> Render -> QA -> Rubric)
  const negReview = await callOp('review.aesthetic', {
    checks: buildAllPassChecks(allSourceEvIds[0], allSourceEvIds[0]),
    subtractionCheck: {
      packagingRemovedWouldLoseInfo: true,
      removableElements: [],
      note: '负向技术解码门禁测试',
    },
    technicalDecodeOnly: true,
    visualEvidenceInspected: false,
    audioEvidenceInspected: false,
  });
  assert.equal(negReview.passed, false, 'review.aesthetic must block technicalDecodeOnly=true');
  assert.ok(negReview.blockedReasons.length > 0, 'review.aesthetic must emit blockedReasons');

  // Round 1 Review (inspect applied live timeline without stale planId)
  const tR1Prep0 = Date.now();
  await callOp('review.prepare', {});
  metrics.mediaRenderElapsedMs += Date.now() - tR1Prep0;
  metrics.renderCount++;
  const r1Sheet = await callOp('review.contact_sheet', { grid: 3 });
  const r1Frame = await callOp('review.inspect_frame', { timeSec: 1.0 });
  const r1Audio = await callOp('review.inspect_audio', {});
  const r1ReviewEvIds = [r1Sheet.evidenceId, r1Frame.evidenceId, r1Audio.evidenceId].filter(Boolean);
  await callOp('evidence.ack', {
    acks: r1ReviewEvIds.map((evidenceId) => ({ evidenceId, verified: true })),
  });

  const loopSpec = fixture.expectedDirectorAssertions.reviewReworkLoop;
  const issueDim = loopSpec.initialIssueDimensions[0] || 'rhythm_mechanical';
  const r1Aesthetic = await callOp('review.aesthetic', {
    checks: buildAllPassChecks(r1Frame.evidenceId, r1Audio.evidenceId, {
      [issueDim]: {
        verdict: 'issue',
        observation: `首轮审片发现 ${issueDim} 需局部微调优化。`,
        evidenceIds: [r1Frame.evidenceId],
        suggestion: `执行局部返工：${loopSpec.reworkAction}`,
      },
    }),
    subtractionCheck: {
      packagingRemovedWouldLoseInfo: loopSpec.subtractionRemovableElements.length === 0,
      removableElements: loopSpec.subtractionRemovableElements,
      note: loopSpec.subtractionRemovableElements.length
        ? '首轮检出可删多余包装元素'
        : '无多余装饰卡片或贴纸',
    },
    technicalDecodeOnly: false,
    visualEvidenceInspected: true,
    audioEvidenceInspected: true,
  });
  assert.equal(r1Aesthetic.passed, false, 'Round 1 review.aesthetic must fail on intentional issue');
  assert.equal(r1Aesthetic.requiresRework, true, 'Round 1 review.aesthetic must require rework');
  metrics.reworkCount++;

  // Localized Rework Execution
  if (fixture.openFilmRequirement.required && mountedSceneClipId) {
    const sessBefore = await callOp('session.resume', {});
    const updOv = await callOp('scene.update_overrides', {
      clipId: mountedSceneClipId,
      expectedRevision: sessBefore.projectRevision,
      overrides: fixture.openFilmRequirement.sampleOverrides,
    });
    assert.ok(updOv.overrides.length >= 1, 'scene.update_overrides failed');

    const absScene = path.join(projDir, fixture.openFilmRequirement.scenePath);
    const afterSha = sha256File(absScene);
    assert.equal(
      afterSha,
      beforeSceneHtmlSha256,
      'Non-destructive invariant violated: raw OpenFilm HTML SHA-256 changed after scene.update_overrides',
    );

    const pfAfter = await callOp('scene.preview_frame', {
      scenePath: fixture.openFilmRequirement.scenePath,
      timeSec: 1.0,
      width: 640,
      height: 360,
      overrides: fixture.openFilmRequirement.sampleOverrides,
    });
    metrics.framePreviewCount++;
    assert.ok(fs.existsSync(path.join(projDir, pfAfter.previewPath)), 'Rework scene.preview_frame PNG missing');
  } else {
    const audioPre = await callOp('edit.audio_only', {
      mode: 'LOCK_DURATION',
      scope: { startMs: 0, endMs: 4000 },
      volume: 0.92,
      fadeInSec: 0.15,
      reason: '局部平滑音画衔接与响度平衡',
    });
    await callOp('edit.audio_only', {
      mode: 'LOCK_DURATION',
      scope: { startMs: 0, endMs: 4000 },
      volume: 0.92,
      fadeInSec: 0.15,
      reason: '确认应用局部音频返工',
      previewId: audioPre.previewId,
      expectedRevision: audioPre.expectedRevision,
    });
  }

  // Round 2 Review & Verification Pass (inspect reworked live timeline without stale planId)
  const tR2Prep0 = Date.now();
  const r2Prep = await callOp('review.prepare', {});
  metrics.mediaRenderElapsedMs += Date.now() - tR2Prep0;
  metrics.renderCount++;
  const r2Frame = await callOp('review.inspect_frame', { timeSec: 1.0 });
  const r2Audio = await callOp('review.inspect_audio', {});
  const r2EvIds = [r2Frame.evidenceId, r2Audio.evidenceId].filter(Boolean);
  await callOp('evidence.ack', {
    acks: r2EvIds.map((evidenceId) => ({ evidenceId, verified: true })),
  });

  const r2Aesthetic = await callOp('review.aesthetic', {
    checks: buildAllPassChecks(r2Frame.evidenceId, r2Audio.evidenceId),
    subtractionCheck: {
      packagingRemovedWouldLoseInfo: true,
      removableElements: [],
      note: '返工后复核：所有包装/图解均有信息依据，无冗余模板元素。',
    },
    technicalDecodeOnly: false,
    visualEvidenceInspected: true,
    audioEvidenceInspected: true,
  });
  assert.equal(r2Aesthetic.passed, true, `Round 2 review.aesthetic must pass: ${JSON.stringify(r2Aesthetic)}`);
  assert.equal(r2Aesthetic.requiresRework, false);
  assert.equal(r2Aesthetic.honestyLabel, 'actual_multimodal_checked');

  // Final Render & Technical QA
  const relRenderPath = `exports/${fixture.fixtureId}_final.mp4`;
  const tFinal0 = Date.now();
  const renderOut = await callTool('vlog_render_video', {
    projectId,
    outputPath: relRenderPath,
    width: fixture.projectConfig.width,
    height: fixture.projectConfig.height,
    fps: fixture.projectConfig.fps,
    encoder: cpuOnly ? 'libx264' : 'auto',
  });
  metrics.mediaRenderElapsedMs += Date.now() - tFinal0;
  metrics.renderCount++;
  const renderPath = renderOut.outputPath || relRenderPath;
  evidenceRefs.push(renderPath);

  const qaRes = await callOp('qa.inspect', { output: relRenderPath });
  assert.ok(qaRes && qaRes.decodable === true, 'qa.inspect failed to verify final MP4 decode');

  // Compute REAL measured material misuse checks on the final applied timeline (never fake 0s)
  const finalTl = await callTool('vlog_get_timeline', { projectId, view: 'full' });
  assert.ok(Array.isArray(finalTl.tracks), 'vlog_get_timeline view=full must return tracks array');
  const finalClips = finalTl.tracks.filter((t) => !t.hidden).flatMap((t) => (t.clips ?? []).filter((c) => !c.disabled));
  const videoClips = finalClips.filter((c) => c.type === 'video' && c.src);
  const excludedNgIds = new Set(
    (selSubmit.items ?? [])
      .filter((it) => it.excluded || it.takeRole === 'reject')
      .map((it) => it.selectId),
  );
  let usedNg = 0;
  for (const c of videoClips) {
    if (c.provenance?.selectId && excludedNgIds.has(c.provenance.selectId)) usedNg++;
    for (const trap of fixture.traps ?? []) {
      if (trap.kind === 'ng_clip' && trap.filename && c.src.includes(trap.filename)) {
        const sMs = Math.round((c.inPoint ?? 0) * 1000);
        const eMs = Math.round((c.outPoint ?? 0) * 1000);
        if (trap.startMs !== undefined && trap.endMs !== undefined && Math.min(eMs, trap.endMs) - Math.max(sMs, trap.startMs) > 200) {
          usedNg++;
        }
      }
    }
  }
  let dupOverlap = 0;
  for (let i = 0; i < videoClips.length; i++) {
    for (let j = i + 1; j < videoClips.length; j++) {
      const a = videoClips[i], b = videoClips[j];
      if (a.src === b.src) {
        const ov = Math.min(a.outPoint ?? 0, b.outPoint ?? 0) - Math.max(a.inPoint ?? 0, b.inPoint ?? 0);
        if (ov > 0.1) dupOverlap++;
      }
    }
  }
  let synthMusic = 0;
  if (!fixture.projectConfig.hasAuthorizedMusic) {
    const audioOnly = finalClips.filter((c) => c.type === 'audio' && c.src && /(?:^|[\s:/_.-])(synthetic|synthesized|bgm_chill|procedural|generated|anoisesrc|sine)(?:$|[\s:=/_.-])/i.test(c.src));
    synthMusic = audioOnly.length;
  }
  materialMisuseBreakdown.usedExcludedOrNgClip = usedNg;
  materialMisuseBreakdown.overlappingDuplicateSpan = dupOverlap;
  materialMisuseBreakdown.truncatedProtectedActionOrDialogue = null; // UNVERIFIED: requires real transcript-aligned frame audit
  materialMisuseBreakdown.unauthorizedSyntheticMusic = synthMusic;
  materialMisuseBreakdown.uninspectedEvidenceClaim = null; // UNVERIFIED: deterministic smoke cannot prove semantic human viewing
  metrics.materialMisuseCount = usedNg + dupOverlap + synthMusic;

  // For OpenFilm fixtures, record watch vs final render paths/hashes (consistency check)
  let previewVsExportCheck = null;
  if (r2Prep?.watchFile) {
    const wAbs = path.join(projDir, r2Prep.watchFile);
    const fAbs = path.join(projDir, relRenderPath);
    if (fs.existsSync(wAbs) && fs.existsSync(fAbs)) {
      previewVsExportCheck = {
        watchFile: r2Prep.watchFile,
        watchSha256: sha256File(wAbs),
        exportSha256: sha256File(fAbs),
      };
    }
  }

  // Rubric schema check (agent_self_review ONLY; Work Acceptance stays UNVERIFIED)
  const selfRubric = await callOp('review.rubric', {
    materialSelection: 7,
    narrativeStructure: 7,
    editingRhythm: 7,
    visualAesthetic: 7,
    shotContinuity: 7,
    soundDesign: 7,
    intentMatch: 7,
    technicalQuality: 8,
    evaluatorType: 'agent_self_review',
    notes: 'Smoke schema validation only; does not verify human blind aesthetic quality.',
  });
  assert.equal(selfRubric.isBlindHumanVerified, false, 'agent_self_review must never mark isBlindHumanVerified=true');

  metrics.elapsedMs = Date.now() - startTime;

  return {
    runId: `smoke_${fixture.fixtureId}_${Date.now()}`,
    fixtureId: fixture.fixtureId,
    armId: 'arm_c_vlogcut_beta2',
    executionMode: 'deterministic_smoke',
    modelId: null,
    metrics,
    materialMisuseBreakdown,
    honestyStatus: 'ACTUAL',
    evidenceRefs,
    previewVsExportCheck,
    closedLoopChecks: {
      stage1KnowledgeAndPrefs: true,
      stage2EvidenceAndSelects: true,
      stage3ConceptGuardrails: true,
      stage4StoryboardAndOpenFilm: true,
      stage5CraftAndAudio: true,
      stage6ReviewReworkAndRender: true,
      openFilmRawHtmlPreserved: fixture.openFilmRequirement.required ? true : 'n/a',
    },
    humanBlindReview: {
      evaluatorType: 'human_blind_review',
      status: 'UNVERIFIED',
      isBlindHumanVerified: false,
      scores: null,
      weightedScoreOutOf100: null,
    },
  };
}

export async function runLive({ genreFilter, outPath, cpuOnly, noBrowser }) {
  const { ensureBenchTempIsolated, generateGenreSyntheticAssets } = await import(
    pathToFileURL(path.join(HERE, 'media-synth.mjs')).href
  );
  const tmpRoot = ensureBenchTempIsolated();
  if (cpuOnly) process.env.VLOGCUT_CPU_ONLY = '1';
  if (noBrowser) process.env.VLOGCUT_NO_BROWSER = '1';

  const requiredDist = [
    path.join(REPO_ROOT, 'packages', 'core', 'dist', 'index.js'),
    path.join(REPO_ROOT, 'packages', 'media', 'dist', 'index.js'),
    path.join(REPO_ROOT, 'packages', 'server', 'dist', 'index.js'),
    path.join(REPO_ROOT, 'packages', 'mcp', 'dist', 'bridge.js'),
    path.join(REPO_ROOT, 'packages', 'mcp', 'dist', 'tools.js'),
  ];
  for (const p of requiredDist) {
    if (!fs.existsSync(p)) {
      throw new Error(`Missing built package artifact for --live mode: ${p}. Run npm.cmd run build first.`);
    }
  }

  const [{ countTokens }, { decode: decodeToon }, { Client }, { InMemoryTransport }, { McpServer }, serverPkg, bridgePkg, toolsPkg] =
    await Promise.all([
      import('gpt-tokenizer'),
      import('@toon-format/toon'),
      import('@modelcontextprotocol/sdk/client/index.js'),
      import('@modelcontextprotocol/sdk/inMemory.js'),
      import('@modelcontextprotocol/sdk/server/mcp.js'),
      import(pathToFileURL(path.join(REPO_ROOT, 'packages', 'server', 'dist', 'index.js')).href),
      import(pathToFileURL(path.join(REPO_ROOT, 'packages', 'mcp', 'dist', 'bridge.js')).href),
      import(pathToFileURL(path.join(REPO_ROOT, 'packages', 'mcp', 'dist', 'tools.js')).href),
    ]);

  const { operations, startStudioServer } = serverPkg;
  const { StudioBridge } = bridgePkg;
  const { registerVlogcutTools } = toolsPkg;

  const projectsDir = fs.mkdtempSync(path.join(tmpRoot, 'vc-beta2-smoke-'));
  const live = await startStudioServer({ projectsDir, port: 0 });
  const bridge = new StudioBridge({ projectsDir, studioUrl: live.url, actor: 'codex' });
  const mcpServer = new McpServer({ name: 'vlogcut-beta2-smoke', version: '2.0.0' });
  const client = new Client({ name: 'vlogcut-beta2-smoke-client', version: '2.0.0' }, { capabilities: {} });
  registerVlogcutTools(mcpServer, bridge);

  const [left, right] = InMemoryTransport.createLinkedPair();
  await mcpServer.connect(left);
  await client.connect(right);

  try {
    const listed = await client.listTools();
    assert.equal(listed.tools.length, 12, `MCP top-level tools must be strictly 12, got ${listed.tools.length}`);
    const schemaTokens = countTokens(JSON.stringify(listed.tools));
    assert.ok(schemaTokens <= 2200, `MCP listTools schema tokens (${schemaTokens}) exceeded 2200 budget`);

    const discRes = await client.callTool({ name: 'vlog_discover_tools', arguments: { page: 1 } });
    assert.ok(!discRes.isError, 'vlog_discover_tools page=1 failed');
    const discText = discRes.content?.filter((c) => c.type === 'text').map((c) => c.text).join('\n') ?? '';
    const discoverPageTokens = countTokens(discText);
    assert.ok(discoverPageTokens <= 800, `vlog_discover_tools page 1 tokens (${discoverPageTokens}) exceeded 800 budget`);

    const index = readJson(path.join(HERE, 'fixtures', 'index.json'));
    const selectedGenres = genreFilter
      ? index.genres.filter((g) => g.fixtureId === genreFilter)
      : index.genres;
    assert.ok(selectedGenres.length >= 1, `No matching genre fixture for --genre=${genreFilter}`);

    const armCResults = [];
    for (const g of selectedGenres) {
      const fx = readJson(path.join(HERE, 'fixtures', g.file));
      const res = await runGenreClosedLoop(fx, {
        client,
        operations,
        countTokens,
        decodeToon,
        generateGenreSyntheticAssets,
        projectsDir,
        cpuOnly: process.env.VLOGCUT_CPU_ONLY === '1',
      });
      armCResults.push(res);
    }

    const report = {
      mode: 'live',
      generatedAt: new Date().toISOString(),
      environment: {
        tempRoot: tmpRoot,
        cpuOnly: process.env.VLOGCUT_CPU_ONLY === '1',
        noBrowser: process.env.VLOGCUT_NO_BROWSER === '1',
      },
      mcpBudget: {
        toolCount: listed.tools.length,
        schemaTokens,
        budgetLimit: 2200,
        discoverPageTokens,
        discoverPageLimit: 800,
        passed:
          listed.tools.length === 12 && schemaTokens <= 2200 && discoverPageTokens <= 800,
      },
      engineeringAcceptance: {
        honestyStatus: 'ACTUAL',
        passed: true,
        genresExecuted: armCResults.length,
      },
      workAcceptance: {
        honestyStatus: 'UNVERIFIED',
        isBlindHumanVerified: false,
        note: 'Engineering closed-loop passed deterministically; multi-model A/B comparison & human blind review remain UNVERIFIED.',
      },
      armC_telemetry: armCResults,
      armA_generic_cli: {
        honestyStatus: 'UNVERIFIED',
        humanBlindReview: { status: 'UNVERIFIED', scores: null, weightedScoreOutOf100: null },
      },
      armB_openfilm_only: {
        honestyStatus: 'UNVERIFIED',
        humanBlindReview: { status: 'UNVERIFIED', scores: null, weightedScoreOutOf100: null },
      },
    };

    if (outPath) {
      const resolvedOut = path.resolve(outPath);
      fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
      fs.writeFileSync(resolvedOut, JSON.stringify(report, null, 2), 'utf8');
    }

    return report;
  } finally {
    await client.close();
    await mcpServer.close();
    bridge.localStore.closeAllWatchers();
    await live.close();
    fs.rmSync(projectsDir, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const validateOnly = args.includes('--validate-only');
  const live = args.includes('--live');
  const genreArg = args.find((a) => a.startsWith('--genre='))?.split('=')[1];
  const outArg = args.find((a) => a.startsWith('--out='))?.split('=')[1];
  const cpuOnly = args.includes('--cpu-only');
  const noBrowser = args.includes('--no-browser');

  if (!validateOnly && !live) {
    console.error('Usage: node benchmarks/beta2/run-smoke.mjs --validate-only | --live [--genre=<id>] [--out=<path>] [--cpu-only] [--no-browser]');
    process.exit(2);
  }

  const validationSummary = runValidateOnly();
  if (validateOnly && !live) {
    console.log(JSON.stringify(validationSummary, null, 2));
    return;
  }

  const liveSummary = await runLive({
    genreFilter: genreArg,
    outPath: outArg,
    cpuOnly,
    noBrowser,
  });
  console.log(JSON.stringify({ validation: validationSummary, live: liveSummary }, null, 2));
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectEntry) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
