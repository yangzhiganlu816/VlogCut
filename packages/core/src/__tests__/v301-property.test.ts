import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProject, parseFilmHtml, serializeFilmHtml } from '../film-html.js';
import { defaultClipForDoc } from '../timeline-ops.js';
import { applyPartialEdit, resolvePartialScopeRange } from '../intelligence/partial-edit.js';

function mulberry32(seed: number) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

test('3.0.1 Scope & boundary precision: [0,10000) with clipIds=[a] must not touch B; 1/10/15/24/25ms slivers stay exact', () => {
  const doc = createEmptyProject('scope-sliver', '精确边界', 1920, 1080, 30);
  const v = doc.tracks.find((t) => t.kind === 'video')!;
  const s = doc.tracks.find((t) => t.kind === 'text')!;
  for (let i = 0; i < 2; i++) {
    v.clips.push(
      defaultClipForDoc(doc, {
        id: 'ab'[i],
        src: `assets/${i}.mp4`,
        type: 'video',
        at: i * 5,
        duration: 5,
        inPoint: 0,
        outPoint: 5,
        keyframes: [
          { id: `kf-${i}-0`, time: 0, scale: 1, left: 0, top: 0, rotate: 0, opacity: 1, easing: 'linear' },
          { id: `kf-${i}-1`, time: 5, scale: 1.5, left: 0, top: 0, rotate: 0, opacity: 0.5, easing: 'linear' },
        ],
      }),
    );
  }
  const old = structuredClone(doc);
  old.tracks.find((t) => t.kind === 'video')!.clips[1].src = 'assets/OLD.mp4';
  v.clips[1].origin = 'HUMAN_PROTECTED';

  // 1. Overreaching replace_range [0, 10000) with clipIds:['a'] must reject atomically without mutating doc
  assert.throws(
    () =>
      applyPartialEdit(doc, {
        op: 'replace_range',
        mode: 'LOCK_DURATION',
        scope: { trackId: v.id, clipIds: ['a'], startMs: 0, endMs: 10000 },
        replacements: [{ src: 'assets/new.mp4', inMs: 0, outMs: 10000, durationMs: 10000 }],
      }),
    /未选中|受保护|越权|冲突|交集/,
  );

  // Also test ordinary unselected B (without HUMAN_PROTECTED) -> still cannot be deleted/overwritten by clipIds:['a']
  const ordinary = structuredClone(doc);
  ordinary.tracks.find((t) => t.kind === 'video')!.clips[1].origin = undefined;
  assert.throws(
    () =>
      applyPartialEdit(ordinary, {
        op: 'replace_range',
        mode: 'LOCK_DURATION',
        scope: { trackId: v.id, clipIds: ['a'], startMs: 0, endMs: 10000 },
        replacements: [{ src: 'assets/new.mp4', inMs: 0, outMs: 10000, durationMs: 10000 }],
      }),
    /未选中|受保护|越权|冲突|交集/,
  );

  // Non-contiguous [a, c] with b in between must reject replace_range & reorder atomically
  const three = createEmptyProject('three', 'Three');
  const tv = three.tracks.find((t) => t.kind === 'video')!;
  for (let i = 0; i < 3; i++) {
    tv.clips.push(defaultClipForDoc(three, { id: 'abc'[i], src: `assets/${i}.mp4`, type: 'video', at: i * 3, duration: 3 }));
  }
  assert.throws(
    () =>
      applyPartialEdit(three, {
        op: 'replace_range',
        mode: 'LOCK_DURATION',
        scope: { trackId: tv.id, clipIds: ['a', 'c'] },
        replacements: [{ src: 'assets/new.mp4', durationMs: 6000 }],
      }),
    /非连续|未选/,
  );
  assert.throws(
    () =>
      applyPartialEdit(three, {
        op: 'reorder',
        scope: { trackId: tv.id, clipIds: ['a', 'c'] },
        orderClipIds: ['c', 'a'],
      }),
    /非连续|未选/,
  );

  // 2. restore_range / grade_only / audio_only with clipIds:['a'], [0, 10000) must leave B intact with HUMAN_PROTECTED
  for (const op of ['restore_range', 'grade_only', 'audio_only'] as const) {
    const r = applyPartialEdit(doc, {
      op,
      mode: 'LOCK_DURATION',
      scope: { trackId: v.id, clipIds: ['a'], startMs: 0, endMs: 10000 },
      restoreBaseDoc: old,
      lookPreset: 'film_warm',
      volume: 0.25,
    });
    const outClips = r.doc.tracks.find((t) => t.id === v.id)!.clips;
    const bOut = outClips.find((c) => c.src === 'assets/1.mp4');
    assert.ok(bOut, `${op}: B must still exist with assets/1.mp4`);
    assert.equal(bOut!.at, 5);
    assert.equal(bOut!.duration, 5);
    assert.equal(bOut!.origin, 'HUMAN_PROTECTED', `${op}: B HUMAN_PROTECTED must remain intact`);
  }

  // 3. Exact sub-25ms sliver boundaries on BOTH left and right ends: 1, 10, 15, 24, 25ms!
  for (const edgeMs of [1, 10, 15, 24, 25]) {
    const startMs = edgeMs;
    const endMs = 5000 - edgeMs;
    const lenMs = endMs - startMs;

    // replace_range
    const rep = applyPartialEdit(doc, {
      op: 'replace_range',
      mode: 'LOCK_DURATION',
      scope: { trackId: v.id, clipIds: ['a'], startMs, endMs },
      replacements: [{ src: 'assets/new.mp4', inMs: 0, outMs: lenMs, durationMs: lenMs }],
    });
    const repV = rep.doc.tracks.find((t) => t.id === v.id)!.clips;
    assert.equal(repV.length, 4, `edge=${edgeMs}ms replace_range must keep [0,${edgeMs}), [rep], [${endMs},5000), B`);
    assert.equal(Math.round(repV[0].at * 1000), 0);
    assert.equal(Math.round(repV[0].duration * 1000), edgeMs);
    assert.equal(Math.round(repV[0].outPoint * 1000), edgeMs);
    assert.equal(Math.round(repV[1].at * 1000), startMs);
    assert.equal(Math.round(repV[1].duration * 1000), lenMs);
    assert.equal(Math.round(repV[2].at * 1000), endMs);
    assert.equal(Math.round(repV[2].duration * 1000), edgeMs);
    assert.equal(Math.round(repV[2].inPoint * 1000), endMs);
    assert.equal(Math.round(repV[2].outPoint * 1000), 5000);
    assert.equal(repV[3].origin, 'HUMAN_PROTECTED');

    // Verify film.html round-trip preserves exact millisecond slivers
    const rt = parseFilmHtml(serializeFilmHtml(rep.doc), { id: 'rt' });
    const rtV = rt.tracks.find((t) => t.kind === 'video')!.clips;
    assert.equal(Math.round(rtV[0].duration * 1000), edgeMs, `film.html roundtrip edge=${edgeMs}ms left`);
    assert.equal(Math.round(rtV[2].duration * 1000), edgeMs, `film.html roundtrip edge=${edgeMs}ms right`);

    // grade_only & restore_range
    for (const op of ['grade_only', 'restore_range'] as const) {
      const sub = applyPartialEdit(doc, {
        op,
        mode: 'LOCK_DURATION',
        scope: { trackId: v.id, clipIds: ['a'], startMs, endMs },
        restoreBaseDoc: old,
        lookPreset: 'film_warm',
      });
      const subV = sub.doc.tracks.find((t) => t.id === v.id)!.clips;
      assert.equal(subV.length, 4, `edge=${edgeMs}ms ${op} must preserve both slivers and B`);
      assert.equal(Math.round(subV[0].at * 1000), 0);
      assert.equal(Math.round(subV[0].duration * 1000), edgeMs);
      assert.equal(Math.round(subV[1].at * 1000), startMs);
      assert.equal(Math.round(subV[1].duration * 1000), lenMs);
      assert.equal(Math.round(subV[2].at * 1000), endMs);
      assert.equal(Math.round(subV[2].duration * 1000), edgeMs);
    }

    // audio_only preserves clip keyframes/duration & sets automation at exact bounds
    const aud = applyPartialEdit(doc, {
      op: 'audio_only',
      mode: 'LOCK_DURATION',
      scope: { trackId: v.id, clipIds: ['a'], startMs, endMs },
      volume: 0.25,
    });
    const audA = aud.doc.tracks.find((t) => t.id === v.id)!.clips[0];
    assert.ok(audA.audioAutomation && audA.audioAutomation.length >= 4);
    assert.equal(Math.round(audA.duration * 1000), 5000);
  }

  // Also test subtitle track untouched & reverse/speed source mapping
  s.clips.push(defaultClipForDoc(doc, { id: 'sub1', type: 'subtitle', at: 0, duration: 10, text: { content: '测试字幕', fontFamily: 'sans-serif', fontSize: 32, color: '#ffffff' } }));
  const revSpeedDoc = createEmptyProject('rev', 'RevSpeed');
  const rv = revSpeedDoc.tracks.find((t) => t.kind === 'video')!;
  rv.clips.push(
    defaultClipForDoc(revSpeedDoc, {
      id: 'rs1',
      type: 'video',
      src: 'assets/a.mp4',
      at: 0,
      duration: 4,
      inPoint: 2,
      outPoint: 10,
      speed: 2,
      reverse: true,
    }),
  );
  const rsRep = applyPartialEdit(revSpeedDoc, {
    op: 'replace_range',
    mode: 'LOCK_DURATION',
    scope: { trackId: rv.id, startMs: 1000, endMs: 3000 },
    replacements: [{ src: 'assets/new.mp4', inMs: 0, outMs: 2000, durationMs: 2000 }],
  });
  const rsClips = rsRep.doc.tracks.find((t) => t.id === rv.id)!.clips;
  assert.equal(rsClips.length, 3);
  assert.equal(rsClips[0].inPoint, 8);
  assert.equal(rsClips[0].outPoint, 10);
  assert.equal(rsClips[2].inPoint, 2);
  assert.equal(rsClips[2].outPoint, 4);
});

test('3.0.1 Property test (1000 deterministic seeds): exact millisecond bounds, continuity & invariants', () => {
  const rand = mulberry32(20261217);
  for (let iter = 0; iter < 1000; iter++) {
    const doc = createEmptyProject(`prop-${iter}`, '属性测试', 1920, 1080, 30);
    const videoTrack = doc.tracks.find((t) => t.kind === 'video')!;
    const audioTrack = doc.tracks.find((t) => t.kind === 'audio')!;

    const clipCount = 1 + Math.floor(rand() * 4);
    let cursorMs = 0;
    for (let i = 0; i < clipCount; i++) {
      const durMs = 200 + Math.floor(rand() * 4000);
      const speed = [0.5, 1, 1.5, 2][Math.floor(rand() * 4)];
      const rev = rand() > 0.75;
      const inMs = Math.floor(rand() * 2000);
      const srcSpanMs = Math.round(durMs * speed);
      const durSec = durMs / 1000;
      const inPt = inMs / 1000;
      const outPt = (inMs + srcSpanMs) / 1000;
      videoTrack.clips.push(
        defaultClipForDoc(doc, {
          id: `v-${i}`,
          type: 'video',
          src: `assets/v${i}.mp4`,
          at: cursorMs / 1000,
          inPoint: inPt,
          outPoint: outPt,
          duration: durSec,
          speed,
          reverse: rev,
          volume: 1,
          keyframes: [
            { id: `kf-${i}-a`, time: 0, scale: 1, left: 0, top: 0, rotate: 0, opacity: 1, easing: 'linear' },
            { id: `kf-${i}-b`, time: durSec, scale: 1.1, left: 10, top: 0, rotate: 0, opacity: 0.9, easing: 'linear' },
          ],
        }),
      );
      cursorMs += durMs;
    }

    const totalMs = cursorMs;
    audioTrack.clips.push(
      defaultClipForDoc(doc, {
        id: 'indep-aud',
        type: 'audio',
        src: 'assets/ambience.mp4',
        at: 0,
        inPoint: 0,
        outPoint: totalMs / 1000,
        duration: totalMs / 1000,
        volume: 0.8,
      }),
    );

    const aMs = Math.floor(rand() * (totalMs - 50));
    const bMs = Math.min(totalMs, aMs + 1 + Math.floor(rand() * (totalMs - aMs)));
    if (bMs <= aMs) continue;

    const opPick = iter % 3;
    if (opPick === 0) {
      const res = applyPartialEdit(doc, {
        op: 'replace_range',
        mode: 'LOCK_DURATION',
        scope: { trackId: videoTrack.id, startMs: aMs, endMs: bMs },
        replacements: [{ src: 'assets/rep.mp4', inMs: 0, outMs: bMs - aMs, durationMs: bMs - aMs }],
      });
      const outAud = res.doc.tracks.find((t) => t.id === audioTrack.id)!.clips;
      assert.equal(outAud.length, 1, `seed ${iter}: independent audio clip must remain intact`);
      assert.equal(Math.round(outAud[0].duration * 1000), totalMs, `seed ${iter}: independent audio duration intact`);

      const outVid = res.doc.tracks.find((t) => t.id === videoTrack.id)!.clips;
      const sumDurMs = outVid.reduce((s, c) => s + Math.round(c.duration * 1000), 0);
      assert.ok(
        Math.abs(sumDurMs - totalMs) <= 2,
        `seed ${iter}: LOCK_DURATION [${aMs},${bMs}) total=${totalMs} got=${sumDurMs}`,
      );
      for (let k = 0; k < outVid.length; k++) {
        const c = outVid[k];
        assert.ok(c.duration > 0, `seed ${iter}: negative/zero clip duration`);
        assert.ok(c.outPoint > c.inPoint, `seed ${iter}: invalid source range`);
        if (k > 0) {
          const prevEnd = Math.round((outVid[k - 1].at + outVid[k - 1].duration) * 1000);
          const curStart = Math.round(c.at * 1000);
          assert.ok(Math.abs(prevEnd - curStart) <= 2, `seed ${iter}: gap/overlap at ${k}: ${prevEnd} vs ${curStart}`);
        }
      }
    } else if (opPick === 1) {
      const res = applyPartialEdit(doc, {
        op: 'audio_only',
        mode: 'LOCK_DURATION',
        scope: { trackId: videoTrack.id, startMs: aMs, endMs: bMs },
        volume: 0.3,
      });
      const outAud = res.doc.tracks.find((t) => t.id === audioTrack.id)!.clips;
      assert.equal(outAud[0].volume, 0.8, `seed ${iter}: unrelated audio track untouched`);
      assert.equal(outAud[0].audioAutomation ?? undefined, undefined, `seed ${iter}: unrelated track no automation`);
    } else {
      const scoped = resolvePartialScopeRange(doc, { trackId: videoTrack.id, startMs: aMs, endMs: bMs });
      assert.ok(scoped.matchedClipIds.length > 0, `seed ${iter}: scope must match`);
      assert.deepEqual(scoped.trackIds, [videoTrack.id], `seed ${iter}: scope must stay on requested track`);
    }
  }
});

test('3.0.1 Edge isolation: locked track, shotGroup audio link, RIPPLE downstream protection, subtitle & normal-speed retime', () => {
  const doc = createEmptyProject('edge-iso', '边界隔离');
  const v = doc.tracks.find((t) => t.kind === 'video')!;
  const a = doc.tracks.find((t) => t.kind === 'audio')!;
  const txt = doc.tracks.find((t) => t.kind === 'text')!;

  v.clips.push(
    defaultClipForDoc(doc, { id: 'c1', type: 'video', src: 'assets/a.mp4', at: 0, inPoint: 0, outPoint: 4, duration: 4, shotGroup: 'sg1' }),
    defaultClipForDoc(doc, { id: 'c2', type: 'video', src: 'assets/b.mp4', at: 4, inPoint: 0, outPoint: 4, duration: 4 }),
  );
  a.clips.push(
    defaultClipForDoc(doc, { id: 'a1', type: 'audio', src: 'assets/a.mp4', at: 0, inPoint: 0, outPoint: 4, duration: 4, shotGroup: 'sg1' }),
  );
  txt.clips.push(
    defaultClipForDoc(doc, {
      id: 'sub-keep',
      type: 'subtitle',
      at: 0,
      duration: 8,
      text: { content: '字幕轨道保持隔离', fontFamily: 'sans-serif', fontSize: 32, color: '#ffffff' },
    }),
  );

  // 1. Locked track rejects atomic edits without mutating
  const lockedDoc = structuredClone(doc);
  lockedDoc.tracks.find((t) => t.kind === 'video')!.locked = true;
  assert.throws(
    () => applyPartialEdit(lockedDoc, { op: 'grade_only', scope: { clipId: 'c1' }, lookPreset: 'film_warm' }),
    /锁定|匹配/,
  );

  // 2. RIPPLE downstream shift moves c2 earlier while preserving txt subtitle track untouched
  const ripOk = applyPartialEdit(doc, {
    op: 'replace_range',
    mode: 'RIPPLE',
    scope: { trackId: v.id, startMs: 1000, endMs: 4000 },
    replacements: [{ src: 'assets/rep.mp4', inMs: 0, outMs: 1500, durationMs: 1500 }],
  });
  const ripV = ripOk.doc.tracks.find((t) => t.id === v.id)!.clips;
  assert.equal(Math.round(ripV[ripV.length - 1].at * 1000), 2500, 'RIPPLE must shift c2 from 4s to 2.5s');
  const subOut = ripOk.doc.tracks.find((t) => t.id === txt.id)!.clips[0];
  assert.equal(subOut.duration, 8, 'Subtitle clip outside target track must stay untouched');

  // 3. RIPPLE against downstream HUMAN_PROTECTED clip must reject atomically
  const protDoc = structuredClone(doc);
  protDoc.tracks.find((t) => t.kind === 'video')!.clips[1].origin = 'HUMAN_PROTECTED';
  assert.throws(
    () =>
      applyPartialEdit(protDoc, {
        op: 'replace_range',
        mode: 'RIPPLE',
        scope: { trackId: v.id, startMs: 1000, endMs: 4000 },
        replacements: [{ src: 'assets/rep.mp4', inMs: 0, outMs: 1500, durationMs: 1500 }],
      }),
    /保护|HUMAN_PROTECTED|冲突/,
  );

  // 4. shotGroupId scope selects linked audio & video cleanly, leaving c2 & sub untouched
  const sgRes = applyPartialEdit(doc, {
    op: 'audio_only',
    mode: 'LOCK_DURATION',
    scope: { shotGroupId: 'sg1' },
    volume: 0.4,
  });
  assert.equal(sgRes.doc.tracks.find((t) => t.id === a.id)!.clips[0].volume, 0.4);
  assert.equal(sgRes.doc.tracks.find((t) => t.id === v.id)!.clips[0].volume, 0.4);
  assert.equal(sgRes.doc.tracks.find((t) => t.id === v.id)!.clips[1].volume, 1);

  // 5. Normal speed retime updates duration and source mapping while keeping timeline coherent
  const rtRes = applyPartialEdit(doc, {
    op: 'retime',
    mode: 'RIPPLE',
    scope: { trackId: v.id, clipId: 'c1' },
    speed: 2,
  });
  const rtV = rtRes.doc.tracks.find((t) => t.id === v.id)!.clips;
  assert.equal(Math.round(rtV[0].duration * 1000), 2000);
  assert.equal(rtV[0].speed, 2);
  assert.equal(Math.round(rtV[1].at * 1000), 2000);
});
