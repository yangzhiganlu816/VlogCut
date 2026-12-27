import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateOpenFilmSceneHtml,
  normalizeBilingualTtsText,
  parseSrtSubtitles,
  prepareNarrationScript,
  TEXT_PRESETS,
  wrapCjkSubtitle,
} from '../index.js';

test('Prod upgrade core: wrapCjkSubtitle avoids single-char orphans and protects Latin tokens', () => {
  const longLine = '5月在各方博弈下，敲定由非营利基金会继续控股的公益公司架构。';
  const wrapped = wrapCjkSubtitle(longLine, 22);
  const parts = wrapped.split('\n');
  assert.equal(parts.length, 2, `Expected 2 lines, got: ${JSON.stringify(parts)}`);
  assert.ok(parts[1]!.length >= 4, `Second line should not be an orphan: ${parts[1]}`);

  const techLine = '到了2026年，随着ChatGPT与OpenAI进入全新推理阶段，开发者生态彻底改变。';
  const wrappedTech = wrapCjkSubtitle(techLine, 20);
  assert.ok(!/Chat\nGPT|Open\nAI|202\n6/.test(wrappedTech), `Must not break Latin/numeric tokens: ${wrappedTech}`);

  const explicit = '第一行\n第二行';
  assert.equal(wrapCjkSubtitle(explicit, 12), explicit);
});

test('Prod upgrade core: parseSrtSubtitles & prepareNarrationScript', () => {
  const srt = '\uFEFF1\r\n00:00:01,250 --> 00:00:04,500\r\n<i>第一句字幕</i>\r\n\r\n2\r\n00:00:05.000 --> 00:00:08.100\r\n第二句\r\n换行\r\n';
  const cues = parseSrtSubtitles(srt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0]!.start, 1.25);
  assert.equal(cues[0]!.end, 4.5);
  assert.equal(cues[0]!.text, '第一句字幕');
  assert.equal(cues[1]!.text, '第二句\n换行');

  assert.equal(normalizeBilingualTtsText('山姆·奥特曼发布GPT-5与DALL-E模型'), '山姆奥特曼发布 GPT 5 与 Dall E 模型');

  const prepared = prepareNarrationScript([
    { id: 's1', text: '这不只是产品发布——而是一场关于未来的豪赌；每个人都在注视。', gapAfterSec: 0.3 },
  ]);
  assert.equal(prepared.length, 1);
  assert.equal(prepared[0]!.clauses.length, 3);
  assert.equal(prepared[0]!.clauses[0]!.pauseAfterSec, 0.24);
  assert.equal(prepared[0]!.clauses[1]!.pauseAfterSec, 0.16);
  assert.equal(prepared[0]!.gapAfterSec, 0.3);
  assert.ok(prepared[0]!.wrappedSubtitle.includes('\n'));
});

test('Prod upgrade core: subtitle-pill-cn preset & 4 new official OpenFilm templates', () => {
  const preset = TEXT_PRESETS.find((p) => p.id === 'subtitle-pill-cn');
  assert.ok(preset);
  assert.equal(preset.category, 'subtitle');

  const pip = generateOpenFilmSceneHtml({
    template: 'portrait-pip',
    title: '林深',
    subtitle: '独立摄影师',
    tag: 'GUEST',
    credit: 'CC BY 4.0',
    position: 'left',
    imageSrc: '../assets/guest.jpg',
    width: 1920,
    height: 1080,
    duration: 4,
  });
  assert.ok(pip.includes('data-edit-key="title"'));
  assert.ok(pip.includes('../assets/guest.jpg'));
  assert.ok(pip.includes('left: 58px'));

  const quote = generateOpenFilmSceneHtml({
    template: 'quote-card',
    title: '真正驱动前行的，是把想象亲手变成现实。',
    subtitle: '创作者笔记',
    question: '为什么坚持记录城市？',
    width: 1920,
    height: 1080,
  });
  assert.ok(quote.includes('data-edit-key="question"'));
  assert.ok(quote.includes('创作者笔记'));

  const cols = generateOpenFilmSceneHtml({
    template: 'three-col-spotlight',
    title: '今日三条主线',
    subtitle: 'HIGHLIGHTS',
    items: [
      { label: '01', title: '清晨漫步', desc: '老街唤醒' },
      { label: '02', title: '电车穿城', desc: '城市脉动' },
      { label: '03', title: '海岸日落', desc: '金色收尾' },
    ],
  });
  assert.ok(cols.includes('data-edit-key="item-3-title"'));

  const stepper = generateOpenFilmSceneHtml({
    template: 'timeline-stepper',
    title: '一日路线',
    subtitle: 'ROUTE',
    items: [
      { label: '08:00', title: '出发' },
      { label: '12:00', title: '午后' },
      { label: '18:00', title: '日落' },
    ],
  });
  assert.ok(stepper.includes('data-edit-key="step-3-title"'));
});
