import test from 'node:test';
import assert from 'node:assert/strict';
import { countTokens } from 'gpt-tokenizer';
import { addClip, createEmptyProject, serializeFilmHtml } from '../index.js';
import {
  BudgetGuard,
  BudgetExceededError,
  decodeCompactList,
  encodeCompactList,
  getTimelineDigest,
  paginateWithSoftGuard,
  revisionOf,
} from '../token-optimizer/index.js';

test('TOON 保留异构列、中文、多行、特殊标记和非时间精度', () => {
  const text = '0,1\n中文: "引号" \\ <|endoftext|> ' + '字幕'.repeat(100);
  const rows = [
    { id: '001', at: 2.126, speed: 1.1249, text, empty: null },
    { id: '002', at: 0, speed: 0, flag: false, text: '', empty: undefined },
  ];
  const payload = encodeCompactList('素材', rows, { fields: ['id', 'text'],displayOnly:true,nullableColumns:['empty'] });
  assert.ok(!payload.includes('empty'));
  const decoded = decodeCompactList<(typeof rows)[number]>(payload, '素材');
  assert.equal(decoded[0].at, 2.13);
  assert.equal(decoded[0].speed, 1.1249);
  assert.equal(decoded[0].id, '001');
  assert.equal(decoded[0].text, text);
  assert.equal(decoded[1].flag, false);
  assert.equal(decoded[1].text, '');
  assert.ok(paginateWithSoftGuard(rows).tokenCount > 0);
});

test('分页正常给满 30 条，软保护只拆行，超长单条完整返回', () => {
  const rows = Array.from({ length: 65 }, (_, id) => ({ id, note: '文字'.repeat(id === 3 ? 500 : 3) }));
  const page = paginateWithSoftGuard(rows);
  assert.equal(page.returned, 30);
  assert.equal(page.nextOffset, 30);
  assert.equal(page.tokenCount, countTokens(page.payload));
  const all: unknown[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const part: ReturnType<typeof paginateWithSoftGuard> = paginateWithSoftGuard(rows, {
      offset,
      softMaxTokens: 80,
    });
    assert.ok(part.tokenCount <= 80 || part.returned === 1);
    assert.equal(part.tokenCount, countTokens(part.payload));
    all.push(...decodeCompactList(part.payload));
    offset = part.nextOffset;
  }
  assert.deepEqual(all, rows);
  assert.equal(paginateWithSoftGuard([]).nextOffset, null);
});

test('增量沿用 film.html 的指纹，识别修改、删除和失效基线', () => {
  const doc = addClip(createEmptyProject('delta', '增量'), {
    id: 'x',
    type: 'video',
    src: 'assets/a.mp4',
    at: 0,
    duration: 3,
  }).project;
  const initial = getTimelineDigest(doc);
  assert.equal(initial.revision, revisionOf(serializeFilmHtml(doc)));
  assert.ok(getTimelineDigest(doc, initial.revision).timelineUnchanged);
  const track = doc.tracks.find((t) => t.clips.length)!;
  track.clips[0].volume = 0.5;
  const next = getTimelineDigest(doc, initial.revision);
  assert.ok(!next.timelineUnchanged && next.delta && next.clips.length === 1 && next.tracks.length === 0);
  track.clips = [];
  const removed = getTimelineDigest(doc, next.revision);
  assert.ok(!removed.timelineUnchanged && removed.removedClipIds.includes('x'));
  const missing = getTimelineDigest(doc, 'unknown');
  assert.ok(!missing.timelineUnchanged && missing.reset && !missing.delta);
});

test('软提醒不降级；硬预算拒绝后不记入未交付图像', () => {
  const g = new BudgetGuard({ maxTokens: 1, tier: 'economy' });
  const usage = g.recordText('中文口播');
  assert.equal(usage.textTokens, countTokens('中文口播'));
  assert.ok(usage.warning);
  const bill = g.recordVision(1536, 1536);
  assert.equal(bill.visionTokens, 85 + 9 * 170);
  assert.ok(bill.estimatedUsd > 0);
  const hard = new BudgetGuard({ maxTokens: 10, hardLimit: true });
  assert.throws(() => hard.recordVision(1280, 720), BudgetExceededError);
  assert.equal(hard.snapshot().visionTokens, 0);
});

test('无损默认协议保留毫秒、空列、嵌套证据和控制字符',()=>{
 const rows=[{at:1.00691,startMs:17,empty:null,zero:0,no:false,text:'\n✨',evidence:[{time:0.123456,note:''}]}];
 assert.deepEqual(decodeCompactList(paginateWithSoftGuard(rows).payload),rows);
});
