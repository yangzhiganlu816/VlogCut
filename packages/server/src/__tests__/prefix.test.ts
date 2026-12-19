import test from 'node:test';
import assert from 'node:assert/strict';
import { compose, wire, metrics, breakpoint } from '../intelligence/context.js';
import { createHash } from 'node:crypto';
test('导演上下文：连续五轮 SHA-256 不变、历史保留 ID、供应商断点隔离', () => {
  const history = Array.from({ length: 14 }, (_, i) => ({ id: 'h' + i, text: 'x'.repeat(120) }));
  const rounds = Array.from({ length: 5 }, (_, time) =>
    compose('daily-lifestyle', [['s', 400]], {
      selection: { time, clipIds: ['c' + time], region: { time, x: 0, y: 0, w: 0.4, h: 0.3 } },
      delta: [time],
      history,
      instruction: '剪辑' + time,
    }),
  );
  const hashes = new Set(rounds.map((x) => createHash('sha256').update(x.prefix).digest('hex')));
  assert.equal(hashes.size, 1);
  assert.equal(new Set(rounds.map((x) => x.prompt)).size, 5);
  const { prefix, prompt, hash } = rounds[0];
  assert.equal(JSON.parse(prefix).tools.length, 12);
  assert.equal(JSON.parse(prompt).history.length, 10);
  assert.equal(JSON.parse(prompt).summary[0][0], 'h0');
  assert.equal(breakpoint('local', 'm', hash, 0).continued, false);
  assert.equal(breakpoint('local', 'm', hash, 299999).continued, true);
  assert.equal(breakpoint('local', 'm', hash, 600000).continued, false);
  const body = (base: string) =>
    JSON.parse(JSON.stringify(wire(base, 'model', 'mock', prefix, prompt, 64).body));
  assert.equal(body('https://api.anthropic.com/v1').system[0].cache_control.type, 'ephemeral');
  assert.equal(body('https://api.openai.com/v1').prompt_cache_key, hash);
  assert.equal(
    body('https://generativelanguage.googleapis.com/v1beta').systemInstruction.parts[0].text,
    prefix,
  );
  assert.equal(metrics({ usageMetadata: { cachedContentTokenCount: 23 } }).cached, 23);
  assert.equal(
    metrics({ usage: { input_tokens: 12, cache_read_input_tokens: 13, cache_creation_input_tokens: 4 } })
      .prompt_tokens,
    29,
  );
  console.log('Segment A SHA-256', hash);
});
