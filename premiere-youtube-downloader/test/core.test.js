'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../js/core.js');

test('parseTime', () => {
  assert.strictEqual(C.parseTime('90'), 90);
  assert.strictEqual(C.parseTime('1:30'), 90);
  assert.strictEqual(C.parseTime('00:02:49'), 169);
  assert.strictEqual(C.parseTime(''), null);
  assert.ok(Number.isNaN(C.parseTime('1:75')));
  assert.ok(Number.isNaN(C.parseTime('abc')));
});

test('buildArgs: mp4 range at 1080p', () => {
  const a = C.buildArgs({ url: 'https://x.test/v', mode: 'av', container: 'mp4', quality: 1080, start: 10, end: 20, outDir: '/o' });
  assert.ok(a.includes('--download-sections'));
  assert.strictEqual(a[a.indexOf('--download-sections') + 1], '*10-20');
  assert.strictEqual(a[a.indexOf('-f') + 1], 'bv*[height<=1080]+ba/b[height<=1080]/b');
  assert.strictEqual(a[a.indexOf('--merge-output-format') + 1], 'mp4');
  assert.deepStrictEqual(a.slice(-2), ['--', 'https://x.test/v']);
});

test('buildArgs: mp3 full', () => {
  const a = C.buildArgs({ url: 'u', mode: 'audio', audioFormat: 'mp3', outDir: '/o' });
  assert.ok(a.includes('-x'));
  assert.strictEqual(a[a.indexOf('--audio-format') + 1], 'mp3');
  assert.ok(!a.includes('--download-sections'));
});

const INFO = {
  id: 'abc', title: 'T', duration: 100, extractor_key: 'Youtube', formats: [
    { format_id: '137', vcodec: 'avc1.640028', acodec: 'none', height: 1080, ext: 'mp4', filesize: 50e6 },
    { format_id: '22', vcodec: 'avc1', acodec: 'mp4a', height: 720, ext: 'mp4', filesize: 20e6 },
    { format_id: '140', vcodec: 'none', acodec: 'mp4a.40.2', abr: 128, ext: 'm4a', filesize: 1.6e6 },
    { format_id: 'sb0', protocol: 'mhtml', ext: 'mhtml', width: 160, height: 90, columns: 5, rows: 5,
      fragments: [{ url: 'https://s/0.jpg', duration: 50 }, { url: 'https://s/1.jpg', duration: 50 }] }
  ]
};

test('summarizeFormats + storyboard', () => {
  const s = C.summarizeFormats(INFO);
  assert.deepStrictEqual(s.heights, [1080, 720]);
  assert.strictEqual(s.site, 'Youtube');
  assert.strictEqual(s.storyboard.fragments.length, 2);
  assert.deepStrictEqual(C.storyboardFrame(s.storyboard, 0), { url: 'https://s/0.jpg', col: 0, row: 0 });
  assert.deepStrictEqual(C.storyboardFrame(s.storyboard, 75), { url: 'https://s/1.jpg', col: 2, row: 2 });
  assert.deepStrictEqual(C.storyboardFrame(s.storyboard, 99.9), { url: 'https://s/1.jpg', col: 4, row: 4 });
});

test('estimateSize', () => {
  const s = C.summarizeFormats(INFO);
  assert.strictEqual(C.estimateSize(s, 'mp4', 1080, null, null), 51.6e6);
  assert.strictEqual(Math.round(C.estimateSize(s, 'mp4', 1080, 0, 50)), 25.8e6);
  assert.strictEqual(C.estimateSize(s, 'mp4', 720, null, null), 20e6); // muxed: no extra audio
  assert.strictEqual(C.estimateSize(s, 'mp3', null, 0, 8), 8 * 245000 / 8);
});

test('parseLine', () => {
  assert.deepStrictEqual(C.parseLine('[PROG]  42.0%|1.2MiB/s|00:05'), { type: 'progress', percent: 42, speed: '1.2MiB/s', eta: '00:05' });
  assert.deepStrictEqual(C.parseLine('[FILE] /a/b.mp4'), { type: 'file', path: '/a/b.mp4' });
  assert.strictEqual(C.parseLine('ERROR: [youtube] x: Video unavailable').type, 'error');
  assert.strictEqual(C.parseLine('frame=1 time=00:00:05.50 bitrate').seconds, 5.5);
});

test('probeVideoCodec / isUrl', () => {
  assert.strictEqual(C.probeVideoCodec('Stream #0:0[0x1](und): Video: h264 (High)'), 'h264');
  assert.strictEqual(C.probeVideoCodec('Stream #0:0: Audio: mp3'), '');
  assert.ok(C.isUrl('https://www.instagram.com/reel/xyz/'));
  assert.ok(!C.isUrl('hello world'));
});
