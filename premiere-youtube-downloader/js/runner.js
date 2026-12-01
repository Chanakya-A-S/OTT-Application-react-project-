/*
 * Node side: runs yt-dlp and ffmpeg. Used by the panel (CEP mixed context)
 * and by test/e2e.test.js. No DOM and no Premiere in here.
 */
'use strict';

var cp = require('child_process');
var fs = require('fs');
var path = require('path');
var os = require('os');
var C = require('./core.js');

var SEARCH_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];

/** Find a binary: the plugin's own bin/ folder first, then the usual Homebrew/system places. */
function findBinary(name, extDir) {
  var candidates = [];
  if (extDir) {
    candidates.push(path.join(extDir, 'bin', name));
    if (name === 'yt-dlp') candidates.push(path.join(extDir, 'bin', 'yt-dlp_macos'));
  }
  SEARCH_DIRS.forEach(function (d) { candidates.push(path.join(d, name)); });
  for (var i = 0; i < candidates.length; i++) {
    try {
      fs.accessSync(candidates[i], fs.constants.F_OK);
      try { fs.chmodSync(candidates[i], 493); } catch (e) { /* read-only is fine if already executable */ }
      return candidates[i];
    } catch (e) { /* keep looking */ }
  }
  return null;
}

function Runner(opts) {
  opts = opts || {};
  this.extDir = opts.extDir || null;
  this.ytdlp = opts.ytdlp || findBinary('yt-dlp', this.extDir);
  this.ffmpeg = opts.ffmpeg || findBinary('ffmpeg', this.extDir);
  // YouTube needs a JavaScript runtime for full format access; we bundle Deno.
  this.deno = opts.deno || findBinary('deno', this.extDir);
  var extra = [this.extDir && path.join(this.extDir, 'bin')].concat(SEARCH_DIRS).filter(Boolean);
  this.env = Object.assign({}, process.env, {
    PATH: extra.join(':') + ':' + (process.env.PATH || ''),
    PYTHONIOENCODING: 'utf-8', LC_ALL: 'en_US.UTF-8'
  });
}

/** Extra yt-dlp args every call needs. */
Runner.prototype._ytArgs = function (args) {
  return (this.deno ? ['--js-runtimes', 'deno:' + this.deno] : []).concat(args);
};

/** Which tools are missing, as a list of names. */
Runner.prototype.missing = function () {
  var m = [];
  if (!this.ytdlp) m.push('yt-dlp');
  if (!this.ffmpeg) m.push('ffmpeg');
  return m;
};

/** Run a command to completion. Resolves {code, stdout, stderr}. */
Runner.prototype._run = function (bin, args) {
  var env = this.env;
  return new Promise(function (resolve, reject) {
    var p = cp.spawn(bin, args, { env: env });
    var out = [], err = [];
    p.stdout.on('data', function (d) { out.push(d); });
    p.stderr.on('data', function (d) { err.push(d); });
    p.on('error', reject);
    p.on('close', function (code) {
      resolve({ code: code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
    });
  });
};

/** Spawn and hand each output line to onLine(line, stream). Returns {proc, done: Promise<code>}. */
Runner.prototype._stream = function (bin, args, onLine) {
  var p = cp.spawn(bin, args, { env: this.env });
  function lines(stream, name) {
    var buf = '';
    stream.on('data', function (d) {
      buf += d.toString('utf8');
      var parts = buf.split(/\r\n|\n|\r/);
      buf = parts.pop();
      parts.forEach(function (l) { if (l) onLine(l, name); });
    });
    stream.on('end', function () { if (buf) onLine(buf, name); });
  }
  lines(p.stdout, 'out');
  lines(p.stderr, 'err');
  var done = new Promise(function (resolve, reject) {
    p.on('error', reject);
    p.on('close', function (code, signal) { resolve(signal ? -1 : code); });
  });
  return { proc: p, done: done };
};

function lastError(stderr) {
  var lines = String(stderr).split('\n').filter(function (l) { return /ERROR/.test(l); });
  return (lines.pop() || String(stderr).trim().split('\n').pop() || 'Unknown error').replace(/^.*?ERROR:\s*/, '');
}

/** Video metadata, summarised for the UI. */
Runner.prototype.fetchInfo = function (url) {
  return this._run(this.ytdlp, this._ytArgs(C.buildInfoArgs(url))).then(function (r) {
    if (r.code !== 0) throw new Error(lastError(r.stderr));
    var info = JSON.parse(r.stdout);
    if (info._type === 'playlist') {
      var first = (info.entries || [])[0];
      if (!first) throw new Error('That link is a playlist with no videos.');
      info = first;
    }
    return C.summarizeFormats(info);
  });
};

/** A direct stream URL the panel's <video> element can play, or '' if none. */
Runner.prototype.previewUrl = function (url) {
  return this._run(this.ytdlp, this._ytArgs(C.buildPreviewArgs(url))).then(function (r) {
    if (r.code !== 0) return '';
    var urls = r.stdout.trim().split('\n').filter(Boolean);
    // One URL means a single file with picture and sound; m3u8 needs a player we don't ship.
    return urls.length === 1 && !/\.m3u8(\?|$)/.test(urls[0]) ? urls[0] : '';
  });
};

/**
 * Download one job.
 * job: { url, fmt: 'mp4'|'mp3', quality: height|null, start, end, outDir }
 * onEvent({type:'progress', percent, speed, eta, stage}) / ({type:'log', text})
 * Returns { cancel(), done: Promise<filePath> }.
 */
Runner.prototype.download = function (job, onEvent) {
  var self = this;
  var cancelled = false;
  var current = null;
  var rangeLen = (job.end == null || job.start == null) ? null : job.end - job.start;

  fs.mkdirSync(job.outDir, { recursive: true });

  var args = C.buildArgs({
    url: job.url,
    mode: job.fmt === 'mp3' ? 'audio' : 'av',
    container: 'mp4',
    audioFormat: 'mp3',
    quality: job.quality || 'best',
    start: job.start, end: job.end,
    outDir: job.outDir,
    ffmpegPath: self.ffmpeg
  });

  function step(bin, a, stage, total) {
    if (cancelled) return Promise.reject(new Error('Cancelled'));
    var file = null, err = null, tail = [];
    var s = self._stream(bin, a, function (line) {
      var ev = C.parseLine(line);
      if (ev.type === 'progress') {
        onEvent({ type: 'progress', stage: stage, percent: ev.percent, speed: ev.speed, eta: ev.eta });
      } else if (ev.type === 'time' && total) {
        onEvent({ type: 'progress', stage: stage, percent: Math.min(100, ev.seconds / total * 100), speed: '', eta: '' });
      } else if (ev.type === 'file') {
        file = ev.path;
      } else if (ev.type === 'error') {
        err = ev.message;
      } else if (ev.text) {
        tail.push(ev.text); if (tail.length > 20) tail.shift();
        onEvent({ type: 'log', text: ev.text });
      }
    });
    current = s.proc;
    return s.done.then(function (code) {
      current = null;
      if (cancelled) throw new Error('Cancelled');
      if (code !== 0) throw new Error(err || tail.pop() || (stage + ' failed (exit ' + code + ')'));
      return file;
    });
  }

  var done = step(self.ytdlp, self._ytArgs(args), 'Downloading', rangeLen).then(function (file) {
    if (!file || !fs.existsSync(file)) throw new Error('Download finished but the file was not found.');
    if (job.fmt === 'mp3') return file;
    // Premiere can't read VP9/AV1 inside MP4, so re-encode anything that isn't H.264.
    return self._run(self.ffmpeg, ['-hide_banner', '-i', file]).then(function (r) {
      var codec = C.probeVideoCodec(r.stderr);
      if (!codec || codec === 'h264') return file;
      var tmp = file.replace(/\.mp4$/i, '') + '.h264.tmp.mp4';
      var dur = rangeLen || probeDuration(r.stderr);
      return step(self.ffmpeg, C.buildTranscodeArgs(file, tmp), 'Converting for Premiere', dur).then(function () {
        fs.unlinkSync(file);
        fs.renameSync(tmp, file);
        return file;
      }, function (e) {
        try { fs.unlinkSync(tmp); } catch (x) { /* nothing to clean */ }
        throw e;
      });
    });
  });

  return {
    done: done,
    cancel: function () {
      cancelled = true;
      if (current) { try { current.kill('SIGTERM'); } catch (e) { /* already gone */ } }
    }
  };
};

function probeDuration(stderr) {
  var m = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(String(stderr));
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

/** Self-update the bundled yt-dlp (sites change often). Resolves with yt-dlp's message. */
Runner.prototype.updateYtdlp = function () {
  return this._run(this.ytdlp, ['-U']).then(function (r) {
    return (r.stdout + r.stderr).trim().split('\n').pop();
  });
};

Runner.prototype.versions = function () {
  var self = this;
  return Promise.all([
    self.ytdlp ? self._run(self.ytdlp, ['--version']).then(function (r) { return r.stdout.trim(); }, function () { return ''; }) : '',
    self.ffmpeg ? self._run(self.ffmpeg, ['-version']).then(function (r) { return (/ffmpeg version (\S+)/.exec(r.stdout) || [])[1] || ''; }, function () { return ''; }) : ''
  ]).then(function (v) { return { ytdlp: v[0], ffmpeg: v[1] }; });
};

Runner.defaultOutDir = function () {
  return path.join(os.homedir(), 'Movies', 'ClipGrab');
};

module.exports = Runner;
