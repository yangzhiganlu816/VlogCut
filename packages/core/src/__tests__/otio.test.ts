import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProject, defaultClipForDoc, exportTimelineToOtio } from '../index.js';
test('OTIO 原片、重叠分轨、间隙、标注与小数帧率绝对边界', () => {
  for (const fps of [23.976, 29.97, 30]) {
    const doc = createEmptyProject('test', '审片');
    doc.fps = fps;
    const clip = defaultClipForDoc(doc, {
      type: 'video',
      src: 'assets/a.mp4',
      at: 1.25,
      inPoint: 2.78,
      duration: 1.51,
    });
    doc.tracks = [
      { id: 'v', name: 'V', kind: 'video', clips: [clip, { ...clip, id: 'b', at: 1.5 }] },
      { id: 'a', name: 'A', kind: 'audio', clips: [] },
    ];
    const t = exportTimelineToOtio(doc, {
      decisions: [{ clipId: clip.id, reason: '对白', chapter: '第一章' }],
      notes: [{ at: 0, message: '检查' }],
    });
    assert.equal(t.OTIO_SCHEMA, 'Timeline.1');
    assert.equal(t.global_start_time.OTIO_SCHEMA, 'RationalTime.1');
    assert.equal(t.tracks.OTIO_SCHEMA, 'Stack.1');
    assert.equal(t.tracks.children.length, 3);
    assert.deepEqual(
      t.tracks.children.map((t) => t.kind),
      ['Audio', 'Video', 'Video'],
    );
    const v = t.tracks.children[1];
    assert.equal(v.OTIO_SCHEMA, 'Track.1');
    const [gap, c] = v.children as any[];
    assert.equal(gap.OTIO_SCHEMA, 'Gap.1');
    assert.equal(gap.source_range.duration.value, Math.floor(1.25 * fps));
    assert.equal(c.OTIO_SCHEMA, 'Clip.2');
    assert.equal(c.source_range.OTIO_SCHEMA, 'TimeRange.1');
    assert.equal(c.source_range.start_time.value, Math.floor(2.78 * fps));
    assert.equal(c.source_range.duration.value, Math.floor(2.76 * fps) - Math.floor(1.25 * fps));
    assert.equal(c.source_range.duration.rate, fps);
    const ref = c.media_references.DEFAULT_MEDIA;
    assert.equal(ref.OTIO_SCHEMA, 'ExternalReference.1');
    assert.equal(ref.target_url, clip.src);
    assert.equal(c.markers[0].comment, '对白');
    assert.equal(t.tracks.markers.length, 2);
    for (const m of t.tracks.markers) {
      assert.equal(m.OTIO_SCHEMA, 'Marker.2');
      assert.ok(m.comment);
      assert.equal(m.marked_range.duration.value, 1);
    }
    clip.src = '.vlogcut/proxies/a.mp4';
    assert.throws(() => exportTimelineToOtio(doc), /原片/);
  }
});
