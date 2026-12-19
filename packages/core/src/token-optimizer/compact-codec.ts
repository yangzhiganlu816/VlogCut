import { encode, decode } from '@toon-format/toon';
import { countTokens, isWithinTokenLimit } from 'gpt-tokenizer';

// 素材中的特殊标记是普通文字，不能被解释为控制符。
const literal = { disallowedSpecial: new Set<string>() };
export const countTextTokens = (text: string) => countTokens(text, literal);
const seconds = new Set([
  'at',
  'time',
  'duration',
  'start',
  'end',
  'inPoint',
  'outPoint',
  'timeSec',
  'startTime',
  'endTime',
  'fadeIn',
  'fadeOut',
  'timestampSec',
]);
type Columns = {
  shared?: boolean;
  fields?: readonly string[];
  displayOnly?: boolean;
  nullableColumns?: readonly string[];
};

export function encodeCompactList<T extends object>(
  name: string,
  rows: readonly T[],
  { fields = [], displayOnly = false, nullableColumns = [], shared = false }: Columns = {},
) {
  // fields 指定优先顺序而非白名单，异构行后面才出现的字段也必须保留。
  const keys = new Set(fields);
  const present = new Set<string>();
  for (const row of rows)
    for (const [k, v] of Object.entries(row)) {
      keys.add(k);
      if (v != null) present.add(k);
    }
  const columns = [...keys].filter((k) => present.has(k) || !nullableColumns.includes(k));
  // 默认不丢弃空列和毫秒精度；调用者须显式声明可由 schema 恢复的空列。
  const table = rows.map((row) =>
    Object.fromEntries(
      columns.map((k) => {
        const v = Object.hasOwn(row, k) ? (row as Record<string, unknown>)[k] : null;
        return [k, displayOnly && typeof v === 'number' && seconds.has(k) ? Number(v.toFixed(2)) : (v ?? null)];
      }),
    ),
  );
  // 将每行完全相同的标量移到显式公共列，解码时逐行合并。普通 TOON 消费者可禁用此扩展。
  if (shared && table.length >= 6 && name !== 'common') {
    const common = columns
      .filter((k) => typeof table[0][k] !== 'object' || table[0][k] === null)
      .filter((k) => table.every((row) => row[k] === table[0][k]));
    if (common.length && common.length < columns.length) {
      const defaults = Object.fromEntries(common.map((k) => [k, table[0][k]]));
      for (const row of table) for (const k of common) delete row[k];
      return encode({ common: defaults, [name]: table });
    }
  }
  return encode({ [name]: table });
}

export function decodeCompactList<T>(payload: string, name = 'rows'): T[] {
  const root = decode(payload) as Record<string, unknown>;
  const value = root[name];
  if (!Array.isArray(value)) throw new Error(`缺少 TOON 列表: ${name}`);
  if (name !== 'common' && root.common && typeof root.common === 'object')
    return value.map((row) => ({ ...(root.common as object), ...row })) as T[];
  return value as T[];
}

export interface PageOptions extends Columns {
  name?: string;
  limit?: number;
  offset?: number;
  softMaxTokens?: number;
}
export function paginateWithSoftGuard<T extends object>(
  rows: readonly T[],
  { name = 'rows', limit = 30, offset = 0, softMaxTokens = 6000, fields, shared }: PageOptions = {},
) {
  if (
    ![offset, limit, softMaxTokens].every(Number.isSafeInteger) ||
    offset < 0 ||
    limit < 1 ||
    softMaxTokens < 1
  )
    throw new RangeError('分页参数无效');
  const page = rows.slice(offset, offset + limit);
  const pack = (size: number) => encodeCompactList(name, page.slice(0, size), { fields, shared });
  let returned = page.length,
    payload = pack(returned);
  let tokens = isWithinTokenLimit(payload, softMaxTokens, literal);
  if (tokens === false && returned > 1) {
    let lo = 1,
      hi = returned - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (isWithinTokenLimit(pack(mid), softMaxTokens, literal) === false) hi = mid - 1;
      else lo = mid;
    }
    returned = lo;
    payload = pack(returned);
    tokens = countTextTokens(payload);
  }
  const nextOffset = offset + returned < rows.length ? offset + returned : null;
  return {
    format: 'toon' as const,
    payload,
    total: rows.length,
    offset,
    returned,
    nextOffset,
    truncated: nextOffset !== null,
    tokenCount: tokens === false ? countTextTokens(payload) : tokens,
  };
}
