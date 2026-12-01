'use strict';
/*
 * Runs real yt-dlp + ffmpeg against videos served from a local web server.
 * Needs yt-dlp and ffmpeg on PATH (or in ../bin). Skips if they're missing.
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const Runner = require('../js/runner.js');

const runner = new Runner({ extDir: path.join(__dirname, '..') });
const skip = runner.missing().length ? 'needs ' + runner.missing().join(', ') : false;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clipgrab-'));
const out = path.join(tmp, 'out');
let server, base;

function make(name, vcodec, acodec) {
  cp.execFileSync(runner.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440',
    '-t', '12', '-c:v', vcodec, ...(vcodec === 'libvpx-vp9' ? ['-deadline', 'realtime', '-cpu-used', '8', '-b:v', '200k'] : []),
    '-c:a', acodec, path.join(tmp, name)]);
}
function probe(file) {
  const r = cp.spawnSync(runner.ffmpeg, ['-hide_banner', '-i', file], { encoding: 'utf8' });
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(r.stderr);
  return { stderr: r.stderr, duration: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : NaN };
}

test.before(async () => {
  if (skip) return;
  make('h264.mp4', 'libx264', 'aac');
  make('vp9.mp4', 'libvpx-vp9', 'aac');
  server = http.createServer((req, res) => {
    const f = path.join(tmp, path.basename(req.url));
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    const size = fs.statSync(f).size;
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    if (m) {
      const s = +m[1], e = m[2] ? +m[2] : size - 1;
      res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Length': e - s + 1, 'Content-Range': `bytes ${s}-${e}/${size}`, 'Accept-Ranges': 'bytes' });
      return fs.createReadStream(f, { start: s, end: e }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': size, 'Accept-Ranges': 'bytes' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
});
test.after(() => { if (server) server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('fetchInfo returns a summary', { skip }, async () => {
  // Plain file links carry no duration (real sites do); the panel then offers "Full video" only.
  const info = await runner.fetchInfo(base + 'h264.mp4');
  assert.strictEqual(info.title, 'h264');
  assert.strictEqual(info.site, 'Generic');
});

test('MP4 range download is trimmed and H.264', { skip }, async () => {
  const events = [];
  const file = await runner.download({ url: base + 'h264.mp4', fmt: 'mp4', quality: 1080, start: 3, end: 8, outDir: out }, e => events.push(e)).done;
  const p = probe(file);
  assert.ok(Math.abs(p.duration - 5) < 0.6, 'duration ' + p.duration);
  assert.match(p.stderr, /Video: h264/);
  assert.ok(events.some(e => e.type === 'progress'), 'got progress events');
});

test('VP9 source is converted to H.264 for Premiere', { skip }, async () => {
  const file = await runner.download({ url: base + 'vp9.mp4', fmt: 'mp4', quality: null, start: null, end: null, outDir: out }, () => {}).done;
  assert.match(probe(file).stderr, /Video: h264/);
  assert.ok(!fs.readdirSync(out).some(f => f.includes('.tmp.')), 'temp file cleaned up');
});

test('MP3 of a selected range', { skip }, async () => {
  const file = await runner.download({ url: base + 'h264.mp4', fmt: 'mp3', start: 2, end: 6, outDir: out }, () => {}).done;
  assert.match(file, /\.mp3$/);
  const p = probe(file);
  assert.match(p.stderr, /Audio: mp3/);
  assert.ok(Math.abs(p.duration - 4) < 0.6, 'duration ' + p.duration);
});

test('bad link gives a readable error', { skip }, async () => {
  await assert.rejects(runner.fetchInfo(base + 'missing.mp4'), /404|Not Found/i);
});

test('cancel stops a download', { skip }, async () => {
  const h = runner.download({ url: base + 'vp9.mp4', fmt: 'mp4', quality: null, start: 0, end: 10, outDir: path.join(tmp, 'c') }, () => {});
  setTimeout(() => h.cancel(), 50);
  await assert.rejects(h.done, /Cancelled/);
});
