/*
 * Pure logic (no DOM, no Premiere): time parsing, yt-dlp argument building,
 * format summarising and output parsing. Loaded by the panel and by the tests.
 */
(function (root) {
  'use strict';

  var ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

  /** "90", "1:30", "01:02:03.5" -> seconds. "" -> null. Invalid -> NaN. */
  function parseTime(str) {
    if (str == null) return null;
    var s = String(str).trim();
    if (!s) return null;
    if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(s)) return NaN;
    var parts = s.split(':').map(Number);
    var secs = 0;
    for (var i = 0; i < parts.length; i++) secs = secs * 60 + parts[i];
    for (var j = 1; j < parts.length; j++) if (parts[j] >= 60) return NaN;
    return secs;
  }

  /** seconds -> "1:02:03" / "2:03" (keeps up to 2 decimals if fractional). */
  function formatTime(sec) {
    if (sec == null || isNaN(sec)) return '';
    var neg = sec < 0; sec = Math.abs(sec);
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec - h * 3600 - m * 60;
    var sStr = (Math.round(s * 100) / 100).toString();
    if (s < 10) sStr = '0' + sStr;
    var out = h > 0 ? h + ':' + (m < 10 ? '0' : '') + m + ':' + sStr : m + ':' + sStr;
    return (neg ? '-' : '') + out;
  }

  /** Validate a selected range against the video duration. Returns error string or null. */
  function validateRange(start, end, duration) {
    if (start !== null && isNaN(start)) return 'Start time is not valid (use h:mm:ss, m:ss or seconds).';
    if (end !== null && isNaN(end)) return 'End time is not valid (use h:mm:ss, m:ss or seconds).';
    if (start !== null && end !== null && end <= start) return 'End time must be after start time.';
    if (duration) {
      if (start !== null && start >= duration) return 'Start time is past the end of the video (' + formatTime(duration) + ').';
      if (end !== null && end > duration + 0.5) return 'End time is past the end of the video (' + formatTime(duration) + ').';
    }
    return null;
  }

  function humanSize(bytes) {
    if (!bytes) return '';
    var u = ['B', 'KB', 'MB', 'GB'], i = 0;
    while (bytes >= 1024 && i < u.length - 1) { bytes /= 1024; i++; }
    return bytes.toFixed(i > 1 ? 1 : 0) + ' ' + u[i];
  }

  function shortCodec(c) {
    if (!c || c === 'none') return '';
    if (/^avc1|^h264/.test(c)) return 'H.264';
    if (/^hev1|^hvc1|^h265/.test(c)) return 'H.265';
    if (/^vp0?9/.test(c)) return 'VP9';
    if (/^av01/.test(c)) return 'AV1';
    if (/^mp4a/.test(c)) return 'AAC';
    if (/^opus/.test(c)) return 'Opus';
    return c.split('.')[0];
  }

  /** Turn yt-dlp's JSON (-J) into what the UI needs. */
  function summarizeFormats(info) {
    var formats = (info && info.formats) || [];
    var heights = {};
    var video = [], audio = [];
    formats.forEach(function (f) {
      if (!f || !f.format_id) return;
      if (f.protocol && /mhtml/.test(f.protocol)) return; // storyboards
      var hasV = f.vcodec && f.vcodec !== 'none';
      var hasA = f.acodec && f.acodec !== 'none';
      var size = humanSize(f.filesize || f.filesize_approx);
      if (hasV && f.height) {
        heights[f.height] = true;
        video.push({
          id: f.format_id,
          height: f.height,
          bytes: f.filesize || f.filesize_approx || 0,
          tbr: f.tbr || 0,
          label: f.height + 'p' + (f.fps && f.fps > 30 ? Math.round(f.fps) : '') +
            ' · ' + f.ext + ' · ' + shortCodec(f.vcodec) + (hasA ? ' + audio' : '') +
            (size ? ' · ' + size : '') + '  [' + f.format_id + ']',
          muxed: hasA
        });
      } else if (hasA && !hasV) {
        audio.push({
          id: f.format_id,
          abr: f.abr || 0,
          bytes: f.filesize || f.filesize_approx || 0,
          label: (f.abr ? Math.round(f.abr) + ' kbps' : 'audio') + ' · ' + f.ext + ' · ' +
            shortCodec(f.acodec) + (f.language ? ' · ' + f.language : '') +
            (size ? ' · ' + size : '') + '  [' + f.format_id + ']'
        });
      }
    });
    video.sort(function (a, b) { return b.height - a.height; });
    audio.sort(function (a, b) { return b.abr - a.abr; });
    return {
      title: info.title || '',
      id: info.id || '',
      duration: info.duration || 0,
      uploader: info.uploader || info.channel || '',
      thumbnail: info.thumbnail || '',
      site: info.extractor_key || info.extractor || '',
      storyboard: pickStoryboard(formats, info.duration || 0),
      heights: Object.keys(heights).map(Number).sort(function (a, b) { return b - a; }),
      video: video,
      audio: audio
    };
  }

  /** Pick the sharpest storyboard (sprite-sheet) format, if the site offers one (YouTube does). */
  function pickStoryboard(formats, duration) {
    var best = null;
    formats.forEach(function (f) {
      if (!f || !f.protocol || !/mhtml/.test(f.protocol) || !f.fragments || !f.fragments.length) return;
      if (!f.columns || !f.rows || !f.width) return;
      if (!best || f.width > best.width) best = f;
    });
    if (!best) return null;
    var t = 0;
    var frags = best.fragments.map(function (fr) {
      var d = fr.duration || (duration / best.fragments.length);
      var o = { url: fr.url, start: t, duration: d };
      t += d;
      return o;
    });
    return { width: best.width, height: best.height, columns: best.columns, rows: best.rows, fragments: frags };
  }

  /** Where in the storyboard the frame for time `sec` sits. */
  function storyboardFrame(sb, sec) {
    if (!sb) return null;
    var per = sb.columns * sb.rows;
    for (var i = 0; i < sb.fragments.length; i++) {
      var fr = sb.fragments[i];
      if (sec < fr.start + fr.duration || i === sb.fragments.length - 1) {
        var idx = Math.min(per - 1, Math.max(0, Math.floor((sec - fr.start) / (fr.duration / per))));
        return { url: fr.url, col: idx % sb.columns, row: Math.floor(idx / sb.columns) };
      }
    }
    return null;
  }

  /** Rough output size in bytes for the current choice. fmt: 'mp4'|'mp3', quality: height. */
  function estimateSize(summary, fmt, quality, start, end) {
    if (!summary || !summary.duration) return 0;
    var dur = summary.duration;
    var len = (end == null ? dur : end) - (start == null ? 0 : start);
    if (len <= 0) return 0;
    var frac = len / dur;
    if (fmt === 'mp3') return len * 245000 / 8; // LAME V0 averages ~245 kbps
    var a = summary.audio[0];
    var aBytes = a ? (a.bytes || (a.abr * 1000 / 8) * dur) : 0;
    var v = null;
    summary.video.forEach(function (f) {
      if (f.height <= (quality || 1e9) && (!v || f.height > v.height || (f.height === v.height && f.bytes > v.bytes))) v = f;
    });
    var vBytes = v ? (v.bytes || (v.tbr * 1000 / 8) * dur) : 0;
    return (vBytes + (v && v.muxed ? 0 : aBytes)) * frac;
  }

  /** yt-dlp args that print a directly playable stream URL for the in-panel preview. */
  function buildPreviewArgs(url) {
    return ['--no-playlist', '--no-warnings', '-f',
      'b[ext=mp4][vcodec^=avc1][height<=720]/b[ext=mp4][height<=720]/b[ext=mp4]/b',
      '-g', '--', url];
  }

  /** yt-dlp args that dump the video's metadata as JSON. */
  function buildInfoArgs(url) {
    return ['-J', '--no-playlist', '--no-warnings', '--', url];
  }

  /** From `ffmpeg -i file` stderr, the first video codec name ('h264', 'vp9'...) or '' if audio-only. */
  function probeVideoCodec(stderr) {
    var m = /Stream #\S+.*?: Video: (\w+)/.exec(String(stderr));
    return m ? m[1] : '';
  }

  /** Anything that looks like a web link. */
  function isUrl(u) {
    return /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(String(u).trim());
  }

  function rangeSuffix(start, end) {
    if (start === null && end === null) return '';
    function t(s) { return formatTime(s).replace(/:/g, '-').replace('.', '_'); }
    return ' (' + (start === null ? '0-00' : t(start)) + ' to ' + (end === null ? 'end' : t(end)) + ')';
  }

  /**
   * Build yt-dlp arguments.
   * opts: { url, mode: 'av'|'video'|'audio', quality: 'best'|number, container: 'mp4'|'mov'|'mkv'|'webm',
   *         audioFormat: 'wav'|'mp3'|'m4a'|'flac', formatId, start, end, outDir, ffmpegPath }
   */
  function buildArgs(opts) {
    var mode = opts.mode || 'av';
    var q = opts.quality && opts.quality !== 'best' ? Number(opts.quality) : null;
    var h = q ? '[height<=' + q + ']' : '';
    var start = opts.start == null ? null : opts.start;
    var end = opts.end == null ? null : opts.end;
    var hasRange = start !== null || end !== null;

    var args = [
      '--no-playlist', '--newline', '--progress', '--windows-filenames',
      '--progress-template', 'download:[PROG] %(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s',
      '--print', 'after_move:[FILE] %(filepath)s',
      '-P', opts.outDir,
      '-o', '%(title).150B [%(id)s]' + rangeSuffix(start, end).replace(/%/g, '%%') + '.%(ext)s'
    ];
    if (opts.ffmpegPath) args.push('--ffmpeg-location', opts.ffmpegPath);

    var sortWebm = 'res' + (q ? ':' + q : '') + ',vcodec:vp9,acodec:opus';
    var sortEdit = 'res' + (q ? ':' + q : '') + ',vcodec:h264,acodec:aac';

    if (mode === 'audio') {
      args.push('-f', opts.formatId || 'ba/b');
      args.push('-x', '--audio-format', opts.audioFormat || 'wav', '--audio-quality', '0');
    } else if (mode === 'video') {
      args.push('-f', opts.formatId || ('bv' + h + '/bv*' + h + '/b'));
      args.push('-S', opts.container === 'webm' ? sortWebm : sortEdit);
      args.push('--remux-video', opts.container || 'mp4');
    } else {
      args.push('-f', opts.formatId ? opts.formatId + '+ba/' + opts.formatId : ('bv*' + h + '+ba/b' + h + '/b'));
      args.push('-S', opts.container === 'webm' ? sortWebm : sortEdit);
      args.push('--merge-output-format', opts.container || 'mp4');
    }

    if (hasRange) {
      args.push('--download-sections', '*' + (start === null ? 0 : start) + '-' + (end === null ? 'inf' : end));
      args.push('--force-keyframes-at-cuts');
    }

    args.push('--', opts.url);
    return args;
  }

  /** ffmpeg args to re-encode to an edit-friendly H.264/AAC file. */
  function buildTranscodeArgs(input, output) {
    return ['-hide_banner', '-y', '-i', input,
      '-map', '0:v:0', '-map', '0:a?',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '320k', '-movflags', '+faststart',
      '-progress', 'pipe:1', '-nostats', output];
  }

  /** Classify one line of yt-dlp / ffmpeg output. */
  function parseLine(raw) {
    var line = String(raw).replace(ANSI, '').replace(/\r/g, '').trim();
    var m;
    if ((m = /^\[PROG\]\s*([^|]*)\|([^|]*)\|(.*)$/.exec(line))) {
      var pct = parseFloat(m[1]);
      return { type: 'progress', percent: isNaN(pct) ? null : pct, speed: m[2].trim(), eta: m[3].trim() };
    }
    if ((m = /^\[FILE\]\s*(.+)$/.exec(line))) return { type: 'file', path: m[1] };
    if (/^ERROR:/.test(line)) return { type: 'error', message: line.replace(/^ERROR:\s*/, '') };
    if ((m = /^out_time_us=(\d+)/.exec(line))) return { type: 'time', seconds: Number(m[1]) / 1e6 };
    if ((m = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line))) {
      return { type: 'time', seconds: Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) };
    }
    return { type: 'log', text: line };
  }

  function isYouTubeUrl(u) {
    return /^(https?:\/\/)?((www|m|music)\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)\/.+/i.test(String(u).trim());
  }

  var api = {
    parseTime: parseTime, formatTime: formatTime, validateRange: validateRange,
    summarizeFormats: summarizeFormats, buildArgs: buildArgs, buildTranscodeArgs: buildTranscodeArgs,
    parseLine: parseLine, isYouTubeUrl: isYouTubeUrl, humanSize: humanSize,
    storyboardFrame: storyboardFrame, estimateSize: estimateSize, buildPreviewArgs: buildPreviewArgs,
    buildInfoArgs: buildInfoArgs, probeVideoCodec: probeVideoCodec, isUrl: isUrl
  };
  // CEP mixed-context defines `module` too, so set the global whenever a window exists.
  if (typeof window !== 'undefined') window.YTCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(this);
