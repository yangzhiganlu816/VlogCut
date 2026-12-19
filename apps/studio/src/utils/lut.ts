export interface ParsedCubeLut {
  title: string;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  data: Float32Array;
}

const lutCache = new Map<string, Promise<ParsedCubeLut>>();

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

export function parseCubeLut(content: string): ParsedCubeLut {
  let title = 'Custom LUT';
  let size = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const titleMatch = /^TITLE\s+(?:"([^"]*)"|([^#]*))/i.exec(trimmed);
    if (titleMatch) {
      title = (titleMatch[1] ?? titleMatch[2]).trim() || title;
      continue;
    }
    const [field, ...rest] = trimmed.split('#', 1)[0].trim().split(/\s+/);
    switch (field.toUpperCase()) {
      case 'LUT_3D_SIZE': {
        const n = Number(rest[0]);
        if (size || rest.length !== 1 || !Number.isInteger(n) || n < 2 || n > 65) {
          throw new Error(`Invalid LUT_3D_SIZE: ${trimmed}`);
        }
        size = n;
        break;
      }
      case 'LUT_1D_SIZE':
      case 'LUT_1D_INPUT_RANGE':
        throw new Error('Only 3D .cube LUTs (LUT_3D_SIZE) are supported.');
      case 'DOMAIN_MIN':
      case 'DOMAIN_MAX': {
        const triplet = rest.map(Number);
        if (triplet.length !== 3 || !triplet.every(Number.isFinite)) throw new Error(`Invalid LUT domain: ${trimmed}`);
        if (field.toUpperCase() === 'DOMAIN_MIN') domainMin = [triplet[0], triplet[1], triplet[2]];
        else domainMax = [triplet[0], triplet[1], triplet[2]];
        break;
      }
      case 'LUT_3D_INPUT_RANGE': {
        const [min, max] = rest.map(Number);
        if (rest.length !== 2 || !Number.isFinite(min) || !Number.isFinite(max)) throw new Error(`Invalid LUT domain: ${trimmed}`);
        domainMin = [min, min, min];
        domainMax = [max, max, max];
        break;
      }
      default: {
        const triplet = [field, ...rest].map(Number);
        if (!size || triplet.length !== 3 || !triplet.every(Number.isFinite) || values.length >= size ** 3 * 3) {
          throw new Error(`Invalid .cube LUT row: ${trimmed}`);
        }
        values.push(...triplet.map(clamp01));
      }
    }
  }

  if (!size || values.length !== size ** 3 * 3) throw new Error(`Invalid .cube LUT size or row count: ${size}`);
  if (domainMax.some((max, i) => max - domainMin[i] < 1e-6 || !Number.isFinite(max - domainMin[i]))) {
    throw new Error('LUT domain maximum must be greater than its minimum.');
  }
  return { title, size, domainMin, domainMax, data: new Float32Array(values) };
}

export function fetchAndParseCubeLut(url: string): Promise<ParsedCubeLut> {
  const existing = lutCache.get(url);
  if (existing) {
    lutCache.delete(url);
    lutCache.set(url, existing);
    return existing;
  }
  const promise = fetch(url)
    .then(async (r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return parseCubeLut(await r.text());
    })
    .catch((err) => {
      if (lutCache.get(url) === promise) lutCache.delete(url);
      throw err;
    });
  lutCache.set(url, promise);
  if (lutCache.size > 32) lutCache.delete(lutCache.keys().next().value!);
  return promise;
}

export function splitKaraokeTokens(text: string): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const chars = Array.from(clean);
  const tokens: string[] = [];
  const isCjk = (ch: string) => /[\u3400-\u9fff\uf900-\ufaff]/.test(ch);
  const isPunct = (ch: string) => /[，。！？、,.!?;:：；·…—]/.test(ch);
  const isSpace = (ch: string) => /\s/.test(ch);
  let i = 0;
  let pendingPunct = '';
  while (i < chars.length) {
    if (isSpace(chars[i])) {
      i += 1;
      continue;
    }
    if (isPunct(chars[i])) {
      pendingPunct += chars[i];
      i += 1;
      continue;
    }
    if (isCjk(chars[i])) {
      let chunk = chars[i];
      i += 1;
      if (i < chars.length && isCjk(chars[i])) {
        chunk += chars[i];
        i += 1;
      }
      while (i < chars.length && isPunct(chars[i])) {
        chunk += chars[i];
        i += 1;
      }
      tokens.push(`${pendingPunct}${chunk}`);
      pendingPunct = '';
      continue;
    }
    let word = pendingPunct;
    pendingPunct = '';
    while (i < chars.length && !isSpace(chars[i]) && !isCjk(chars[i]) && !isPunct(chars[i])) {
      word += chars[i];
      i += 1;
    }
    while (i < chars.length && isPunct(chars[i])) {
      word += chars[i];
      i += 1;
    }
    if (word) tokens.push(word);
  }
  if (pendingPunct) {
    if (tokens.length > 0) tokens[tokens.length - 1] += pendingPunct;
    else tokens.push(pendingPunct);
  }
  return tokens;
}
