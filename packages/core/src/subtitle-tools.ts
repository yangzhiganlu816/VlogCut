export interface ParsedSrtCue {
  index: number;
  start: number;
  end: number;
  text: string;
}

export interface NarrationLineInput {
  id?: string;
  text: string;
  gapAfterSec?: number;
}

export interface NarrationClause {
  spoken: string;
  pauseAfterSec: number;
}

export interface PreparedNarrationLine {
  id: string;
  subtitle: string;
  wrappedSubtitle: string;
  clauses: NarrationClause[];
  gapAfterSec: number;
}

const CJK_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]/;
const LATIN_WORD_CHAR = /[A-Za-z0-9._'-]/;
const STRONG_BREAK_PUNCT = new Set(['，', '；', '：', '。', '！', '？', '、', ',', ';', ':']);
const OPENING_PUNCT = new Set(['“', '‘', '（', '《', '「', '【', '(', '[']);
const CLOSING_PUNCT = new Set(['”', '’', '）', '》', '」', '】', ')', ']', '，', '。', '！', '？', '；', '：', '、', '.', ',', '!', '?']);

/**
 * Estimates CJK-equivalent display width of a string (1 CJK char = 1.0, ASCII = 0.56).
 */
export function measureSubtitleUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    if (CJK_RE.test(ch)) units += 1.0;
    else if (ch === ' ') units += 0.34;
    else units += 0.56;
  }
  return units;
}

function splitSubtitleOnce(line: string, maxUnits: number): [string, string] | null {
  const chars = Array.from(line);
  const total = measureSubtitleUnits(line);
  if (total <= maxUnits || chars.length < 6) return null;

  const target = total <= maxUnits * 1.92 ? total / 2 : maxUnits * 0.92;
  const minSideUnits = Math.min(3.2, total * 0.28);

  let cumUnits = 0;
  let bestPunctIdx = -1;
  let bestPunctScore = Number.POSITIVE_INFINITY;
  let bestAnyIdx = -1;
  let bestAnyScore = Number.POSITIVE_INFINITY;

  for (let i = 1; i < chars.length - 1; i++) {
    const prev = chars[i - 1]!;
    const cur = chars[i]!;
    cumUnits += CJK_RE.test(prev) ? 1.0 : prev === ' ' ? 0.34 : 0.56;
    const rightUnits = total - cumUnits;

    // Never leave a tiny 1–2 char orphan on either side
    if (cumUnits < minSideUnits || rightUnits < minSideUnits) continue;
    // Never break inside a Latin word/number or between paired em-dashes
    if (LATIN_WORD_CHAR.test(prev) && LATIN_WORD_CHAR.test(cur)) continue;
    if (prev === '—' && cur === '—') continue;
    // Do not end a line with an opening quote/bracket or start next line with closing punctuation
    if (OPENING_PUNCT.has(prev) || CLOSING_PUNCT.has(cur)) continue;

    const dist = Math.abs(cumUnits - target);
    const overPenalty = cumUnits > maxUnits ? (cumUnits - maxUnits) * 4 : 0;
    const score = dist + overPenalty;

    const isStrongPunct = STRONG_BREAK_PUNCT.has(prev) || (prev === '—' && cur !== '—');
    if (isStrongPunct && score < bestPunctScore) {
      bestPunctScore = score;
      bestPunctIdx = i;
    }
    if (score < bestAnyScore) {
      bestAnyScore = score;
      bestAnyIdx = i;
    }
  }

  const cut = bestPunctIdx >= 0 ? bestPunctIdx : bestAnyIdx;
  if (cut < 0) return null;
  const left = chars.slice(0, cut).join('').trim();
  const right = chars.slice(cut).join('').trim();
  if (!left || !right) return null;
  return [left, right];
}

/**
 * Smart CJK/bilingual subtitle wrapper:
 * - Respects explicit line breaks
 * - Prefers breaking after Chinese/English punctuation and em-dashes
 * - Never leaves single-character orphans (e.g. "构。" / "投资。")
 * - Never splits inside English words/acronyms (e.g. ChatGPT, OpenAI, WWDC)
 */
export function wrapCjkSubtitle(text: string, maxUnitsPerLine = 26, maxLines = 3): string {
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';
  if (normalized.includes('\n')) {
    return normalized
      .split('\n')
      .map((seg) => seg.trim())
      .filter(Boolean)
      .join('\n');
  }

  const limit = Math.max(10, maxUnitsPerLine);
  const out: string[] = [];
  let rest = normalized;
  while (out.length < maxLines - 1 && measureSubtitleUnits(rest) > limit) {
    const split = splitSubtitleOnce(rest, limit);
    if (!split) break;
    out.push(split[0]);
    rest = split[1];
  }
  out.push(rest);
  return out.join('\n');
}

function parseSrtTimestamp(raw: string): number {
  const m = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/.exec(raw.trim());
  if (!m) return Number.NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3]);
  const ms = Number(m[4]!.padEnd(3, '0'));
  return h * 3600 + min * 60 + sec + ms / 1000;
}

/**
 * Parses standard .srt subtitle text into timed cues (strips BOM and simple HTML tags).
 */
export function parseSrtSubtitles(srtContent: string): ParsedSrtCue[] {
  const clean = srtContent.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!clean) return [];
  const blocks = clean.split(/\n{2,}/);
  const cues: ParsedSrtCue[] = [];
  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;
    let timeLineIdx = 0;
    if (/^\d+$/.test(lines[0]!) && lines[1]?.includes('-->')) {
      timeLineIdx = 1;
    }
    const timeLine = lines[timeLineIdx];
    if (!timeLine || !timeLine.includes('-->')) continue;
    const [rawStart, rawEndPart] = timeLine.split('-->');
    const rawEnd = rawEndPart?.trim().split(/\s+/)[0] ?? '';
    const start = parseSrtTimestamp(rawStart ?? '');
    const end = parseSrtTimestamp(rawEnd);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const text = lines
      .slice(timeLineIdx + 1)
      .join('\n')
      .replace(/<\/?[a-z][^>]*>/gi, '')
      .trim();
    if (!text) continue;
    cues.push({
      index: cues.length + 1,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      text,
    });
  }
  return cues.sort((a, b) => a.start - b.start);
}

/**
 * Normalizes a Chinese/English voiceover clause for smoother TTS pronunciation:
 * - Removes CJK middots inside transliterated names ("山姆·奥特曼" -> "山姆奥特曼")
 * - Adds breathing space between CJK and Latin acronyms/model names ("GPT-5" -> "GPT 5", "DALL-E" -> "Dall E")
 * - Replaces curly quotes that cause artificial prosody hitches
 */
export function normalizeBilingualTtsText(text: string): string {
  return text
    .replace(/([\u4e00-\u9fff])[·•‧]([\u4e00-\u9fff])/g, '$1$2')
    .replace(/\bDALL[-·]E\b/gi, 'Dall E')
    .replace(/\b(GPT)[-\s]?(\d+)\b/gi, '$1 $2')
    .replace(/([\u4e00-\u9fff])([A-Za-z0-9]+)/g, '$1 $2')
    .replace(/([A-Za-z0-9]+)([\u4e00-\u9fff])/g, '$1 $2')
    .replace(/[“”「」『』]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Prepares voiceover lines with bilingual TTS pronunciation normalization,
 * clause-level breath pauses on em-dashes/semicolons, and anti-orphan subtitle wrapping.
 */
export function prepareNarrationScript(
  lines: NarrationLineInput[],
  options: { maxSubtitleUnits?: number; defaultGapSec?: number } = {},
): PreparedNarrationLine[] {
  const maxUnits = options.maxSubtitleUnits ?? 26;
  const defaultGap = options.defaultGapSec ?? 0.24;
  return lines.map((line, i) => {
    const id = line.id?.trim() || `l${String(i + 1).padStart(2, '0')}`;
    const subtitle = line.text.trim();
    const rawParts = subtitle
      .split(/(——|；)/)
      .map((p) => p.trim())
      .filter(Boolean);

    const clauses: NarrationClause[] = [];
    for (let k = 0; k < rawParts.length; k++) {
      const part = rawParts[k]!;
      if (part === '——' || part === '；') {
        if (clauses.length > 0) {
          clauses[clauses.length - 1]!.pauseAfterSec = part === '——' ? 0.24 : 0.16;
        }
        continue;
      }
      const spoken = normalizeBilingualTtsText(part);
      if (spoken) {
        clauses.push({ spoken, pauseAfterSec: 0 });
      }
    }
    if (clauses.length === 0 && subtitle) {
      clauses.push({ spoken: normalizeBilingualTtsText(subtitle), pauseAfterSec: 0 });
    }
    return {
      id,
      subtitle,
      wrappedSubtitle: wrapCjkSubtitle(subtitle, maxUnits),
      clauses,
      gapAfterSec: line.gapAfterSec ?? defaultGap,
    };
  });
}
