# VlogCut Beta 2 Benchmark & E2E Smoke Suite (`benchmarks/beta2`)

This directory provides a reproducible, opaque-box evaluation and smoke-testing framework for **VlogCut Beta 2 (`VC-BETA2`)**.

## 1. Three-Arm A/B/C Comparison Protocol (`framework.json`)

All three arms receive the **identical** natural, non-jargon Chinese `userPrompt`, identical raw media assets, and identical transcript/music-authorization state per fixture (and the same foundation model tier when running live multi-model host comparisons):

| Arm ID | Description | Purpose |
|---|---|---|
| `arm_a_generic_cli` | **Arm A — Generic FFmpeg / CLI** (`shell`, `ffprobe`, `ffmpeg`, ad-hoc scripts) | Measures raw CLI friction, `filter_complex` errors, uninspected material misuse, and full-recompose rework cost. |
| `arm_b_openfilm_only` | **Arm B — OpenFilm `film.html` Baseline** (declarative scenes, `window.film.frame(t)`, `overrides`, FFmpeg export without Beta 2 intelligence) | Isolates the value of Beta 2 director, craft, audio, and evidence-gated aesthetic review over raw OpenFilm composition. |
| `arm_c_vlogcut_beta2` | **Arm C — VlogCut Beta 2 MCP** (`12` top-level tools `<= 2200` schema tokens, `130` ops including all `14` Beta 2 ops) | Verifies the full 6-stage creative closed loop: `需求 → 素材理解 → 审美决策 → 分镜规划 → 剪辑 → 审片返工`. |

### Deterministic Operational & Failure Telemetry

Every arm or smoke execution records:
- `totalTokens` (`gpt-tokenizer` payload tokens; `null` + `UNVERIFIED` if external host tokens are unreported)
- `elapsedMs` (wall-clock ms)
- `renderCount` (full/preview MP4 video renders only)
- `framePreviewCount` (tracked separately from `renderCount`: single-frame `scene.preview_frame` / `storyboard.preview` rasterizations)
- `reworkCount` (revisions triggered by `craft.analyze`, `audio.design`, or `review.aesthetic`)
- `humanTakeoverCount` (manual interventions / unrecoverable failures)
- `materialMisuseCount` & `materialMisuseBreakdown` (`usedExcludedOrNgClip`, `overlappingDuplicateSpan`, `truncatedProtectedActionOrDialogue`, `unauthorizedSyntheticMusic`, `uninspectedEvidenceClaim`)
- `honestyStatus`: `"ACTUAL" | "SIMULATED" | "UNVERIFIED"`
- `evidenceRefs`: verifiable log/artifact paths

## 2. Dual-Track Acceptance & Honesty Rules

- **Engineering Acceptance (`ACTUAL` / `SIMULATED`)**: Proves system correctness, MCP budget (`12` tools, `<= 2200` tokens), deterministic closed-loop execution, trap detection, evidence gating, and non-destructive OpenFilm `overrides`.
- **Work Acceptance (`UNVERIFIED` until `human_blind_review`)**: Evaluates final rendered film aesthetics across Arm A vs B vs C using independent human blind reviewers.

**Strict Rule**: Even if 100% of Engineering Acceptance checks pass with `ACTUAL`, **Work Acceptance remains `UNVERIFIED`** until real blind human evaluation (`evaluatorType: "human_blind_review"`) is completed. Zero blind scores may be prefilled or fabricated, and superiority claims over direct Agent + FFmpeg are prohibited while Work Acceptance is `UNVERIFIED`.

## 3. 8-Dimension Weighted Quality Rubric (`rubric.json`)

Aligned 1:1 with `BLIND_RUBRIC_WEIGHTS` in `packages/core/src/director/aesthetic-review.ts`:

| Canonical Key | Alias (`SCOPE.md`) | Label | Weight |
|---|---|---|---|
| `materialSelection` | `material_selection` | 素材理解与选择 | 20% |
| `narrativeStructure` | `narrative_structure` | 叙事结构 | 15% |
| `editingRhythm` | `editing_pacing` | 剪辑节奏 | 15% |
| `visualAesthetic` | `visual_aesthetics` | 视觉审美 | 15% |
| `shotContinuity` | `shot_transitions` | 镜头衔接 | 10% |
| `soundDesign` | `sound_design` | 声音设计 | 10% |
| `intentMatch` | `requirement_match` | 用户需求匹配 | 10% |
| `technicalQuality` | `technical_quality` | 技术质量 | 5% |

## 4. Five Non-Jargon Genre Fixtures (`fixtures/`)

1. `daily_campus_vlog` (日常校园 Vlog) — NG blurry lens-cap exclusion, no-BGM restraint (`hasAuthorizedMusic: false`), cliché subtraction check, J/L-cut opportunity.
2. `product_intro` (产品介绍视频) — Adjacent `direction_conflict`, anti-template cliché rejection (`green_tech` / `card_spam`), OpenFilm callout scene + `mobile_readability` rework.
3. `travel_short` (旅行短片) — Overlapping span (`repeated_info`), mechanical pacing / `scale_monotony` rework, J/L-cut ambience bridges.
4. `talking_head` (人物口播) — NG retake removal + negation preservation (`并不是` / `dialogue_cut_risk`), `silence_gap` (`>1500ms`), `volume_jump` (`>=6dB`) rework.
5. `knowledge_explainer` (知识科普视频) — OpenFilm causal diagram with mandatory `justificationForGraphics`, voiceover ducking/noise floor, non-destructive `scene.update_overrides` rework.

## 5. CLI Usage

**Important (disk hygiene)**: Set `VLOGCUT_BENCH_TMP` (e.g. `$env:VLOGCUT_BENCH_TMP = '.\.tmp-bench'`) if you want temporary benchmark media and render caches stored on a specific drive.

### Offline Structural & Honesty Validation (Zero `dist/` Dependency)
```powershell
node benchmarks/beta2/run-smoke.mjs --validate-only
```

### Live 6-Stage Closed-Loop Smoke Test (Requires Built `packages/*/dist`)
```powershell
# Default GPU / browser mode (all 5 genres)
node benchmarks/beta2/run-smoke.mjs --live

# Single genre, CPU fallback & no-browser mode, custom report path
node benchmarks/beta2/run-smoke.mjs --live --genre=product_intro --cpu-only --no-browser --out=./benchmarks/reports/beta2-smoke.json
```
