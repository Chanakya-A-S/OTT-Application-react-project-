/* Panel UI. Talks to yt-dlp/ffmpeg through js/runner.js and to Premiere through jsx/host.jsx. */
(function () {
  'use strict';

  var C = window.YTCore;
  var $ = function (id) { return document.getElementById(id); };

  // ---------- environment ----------
  var extDir = decodeURIComponent(location.pathname).replace(/\/[^/]*$/, '');
  var nodeRequire = typeof require === 'function' ? require : (window.cep_node && window.cep_node.require);
  var Runner = window.__ClipGrabRunner || (nodeRequire && nodeRequire(extDir + '/js/runner.js'));
  var runner = Runner ? new Runner({ extDir: extDir }) : null;
  var defaultOut = Runner && Runner.defaultOutDir ? Runner.defaultOutDir() : '~/Movies/ClipGrab';

  function evalHost(script) {
    return new Promise(function (resolve) {
      if (window.__adobe_cep__) window.__adobe_cep__.evalScript(script, resolve);
      else if (window.__mockHost) resolve(window.__mockHost(script));
      else resolve('ERR: Not running inside Premiere Pro');
    });
  }
  function jsStr(s) { return JSON.stringify(String(s)); }

  // ---------- prefs ----------
  var prefs = { outDir: defaultOut, bin: 'ClipGrab Downloads', importBin: true, timeline: false, fmt: 'mp4', quality: 1080 };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem('clipgrab.prefs') || '{}')); } catch (e) { /* first run */ }
  function savePrefs() { try { localStorage.setItem('clipgrab.prefs', JSON.stringify(prefs)); } catch (e) { /* not fatal */ } }

  // ---------- state ----------
  var info = null;          // summary from core.summarizeFormats
  var currentUrl = '';
  var rangeMode = 'range';
  var inSec = 0, outSec = 0, phSec = 0;
  var fetchSeq = 0;
  var jobs = [];

  // ---------- banner ----------
  function banner(msg, isErr) {
    var b = $('banner');
    if (!msg) { b.hidden = true; return; }
    b.textContent = msg; b.className = 'banner' + (isErr ? ' err' : ''); b.hidden = false;
  }

  if (!runner) {
    banner('Running outside Premiere: downloads are disabled.', true);
  } else if (runner.missing().length) {
    banner('Missing ' + runner.missing().join(' and ') + '. Run install.sh again, or install with Homebrew: brew install yt-dlp ffmpeg', true);
  }

  // ---------- fetch ----------
  function highlightSite(url) {
    var host = '';
    try { host = new URL(url).hostname; } catch (e) { /* not a URL yet */ }
    var map = { youtube: /youtube\.com|youtu\.be/, vimeo: /vimeo\.com/, instagram: /instagram\.com/, twitter: /twitter\.com|(^|\.)x\.com/, tiktok: /tiktok\.com/ };
    Array.prototype.forEach.call(document.querySelectorAll('#siteChips [data-site]'), function (c) {
      c.classList.toggle('on', !!host && map[c.dataset.site].test(host));
    });
  }

  function doFetch() {
    var url = $('urlInput').value.trim();
    highlightSite(url);
    if (!C.isUrl(url)) { banner('That doesn’t look like a link. Copy the full address from your browser.', true); return; }
    if (!runner) return;
    banner('');
    var seq = ++fetchSeq;
    $('fetchBtn').textContent = 'Fetching…'; $('fetchBtn').classList.add('busy');
    runner.fetchInfo(url).then(function (sum) {
      if (seq !== fetchSeq) return;
      currentUrl = url; info = sum;
      showVideo();
      return runner.previewUrl(url).then(function (src) {
        if (seq !== fetchSeq) return;
        var v = $('video');
        if (src) { v.src = src; $('noPreview').hidden = true; }
        else { v.removeAttribute('src'); $('noPreview').hidden = false; }
      });
    }).catch(function (e) {
      if (seq !== fetchSeq) return;
      banner('Couldn’t read that link: ' + e.message + (/(Unsupported|unable to extract|Sign in|HTTP Error 4)/i.test(e.message) ? '  Tip: try Settings ▸ Update downloader.' : ''), true);
    }).then(function () {
      if (seq !== fetchSeq) return;
      $('fetchBtn').textContent = 'Fetch'; $('fetchBtn').classList.remove('busy');
    });
  }

  $('urlForm').addEventListener('submit', function (e) { e.preventDefault(); doFetch(); });
  $('urlInput').addEventListener('paste', function () { setTimeout(doFetch, 0); });
  $('urlInput').addEventListener('input', function () { highlightSite($('urlInput').value.trim()); });

  // ---------- video + filmstrip ----------
  function showVideo() {
    $('editor').hidden = false;
    $('title').textContent = info.title || 'Untitled';
    var best = info.heights[0];
    $('byline').textContent = [info.uploader, best ? 'up to ' + (best >= 2160 ? '4K' : best + 'p') : (info.video.length ? '' : 'audio only')].filter(Boolean).join(' · ');
    $('srcBadge').textContent = info.site || '';
    $('vid').style.backgroundImage = info.thumbnail ? 'url("' + info.thumbnail + '")' : '';
    $('video').pause(); $('video').removeAttribute('src'); $('video').load();
    $('vid').classList.remove('playing');
    $('noPreview').hidden = true;
    var d = info.duration || 0;
    inSec = 0; outSec = d; phSec = 0;
    if (!d) { setRangeMode('full'); }
    $('rangeSeg').querySelector('[data-v="range"]').disabled = !d;
    $('durLbl').textContent = C.formatTime(d) || '?';
    buildFrames();
    buildQuality();
    render();
  }

  function buildFrames() {
    var box = $('frames');
    box.innerHTML = '';
    var n = 10, d = info.duration || 0;
    for (var i = 0; i < n; i++) {
      var el = document.createElement('i');
      var f = d && C.storyboardFrame(info.storyboard, (i + 0.5) / n * d);
      if (f) {
        var sb = info.storyboard;
        el.style.backgroundImage = 'url("' + f.url + '")';
        el.style.backgroundSize = (sb.columns * 100) + '% ' + (sb.rows * 100) + '%';
        el.style.backgroundPosition = (sb.columns > 1 ? f.col / (sb.columns - 1) * 100 : 0) + '% ' + (sb.rows > 1 ? f.row / (sb.rows - 1) * 100 : 0) + '%';
      } else if (info.thumbnail) {
        el.style.backgroundImage = 'url("' + info.thumbnail + '")';
        el.style.backgroundSize = 'cover'; el.style.backgroundPosition = 'center';
      }
      box.appendChild(el);
    }
  }

  var video = $('video');
  function tick() {
    phSec = video.currentTime;
    if (rangeMode === 'range' && outSec > inSec && phSec >= outSec && !video.paused) { video.pause(); video.currentTime = phSec = outSec; }
    render();
    if (!video.paused) requestAnimationFrame(tick);
  }
  video.addEventListener('play', function () { $('vid').classList.add('playing'); requestAnimationFrame(tick); });
  video.addEventListener('pause', function () { $('vid').classList.remove('playing'); render(); });
  video.addEventListener('seeked', function () { phSec = video.currentTime; render(); });
  video.addEventListener('error', function () { if (video.getAttribute('src')) { video.removeAttribute('src'); $('noPreview').hidden = false; } });

  $('playBtn').addEventListener('click', function () {
    if (!video.getAttribute('src')) return;
    if (video.paused) {
      if (rangeMode === 'range' && (phSec < inSec || phSec >= outSec - 0.05)) video.currentTime = inSec;
      video.play();
    } else video.pause();
  });

  function seek(sec) {
    phSec = Math.max(0, Math.min(info.duration || 0, sec));
    if (video.getAttribute('src')) video.currentTime = phSec;
    render();
  }

  // Drag handles / click to seek
  var film = $('film');
  var drag = null;
  function secAt(clientX) {
    var r = film.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * (info.duration || 0);
  }
  film.addEventListener('pointerdown', function (e) {
    if (!info || !info.duration) return;
    drag = e.target.id === 'hIn' ? 'in' : e.target.id === 'hOut' ? 'out' : 'ph';
    film.setPointerCapture(e.pointerId);
    move(e);
  });
  film.addEventListener('pointermove', function (e) { if (drag) move(e); });
  film.addEventListener('pointerup', function () { drag = null; updateSize(); });
  function move(e) {
    var s = secAt(e.clientX), minGap = Math.min(0.5, info.duration / 10);
    if (drag === 'in') { inSec = Math.min(s, outSec - minGap); seek(inSec); }
    else if (drag === 'out') { outSec = Math.max(s, inSec + minGap); seek(outSec); }
    else seek(s);
  }

  // ---------- range + timecodes ----------
  function setRangeMode(m) {
    rangeMode = m;
    Array.prototype.forEach.call($('rangeSeg').children, function (b) { b.classList.toggle('on', b.dataset.v === m); });
    $('inout').classList.toggle('off', m === 'full');
    film.classList.toggle('full', m === 'full');
    render();
  }
  $('rangeSeg').addEventListener('click', function (e) { if (e.target.dataset.v && !e.target.disabled) setRangeMode(e.target.dataset.v); });

  function commitTc(which) {
    var el = $(which === 'in' ? 'inTc' : 'outTc');
    var v = C.parseTime(el.value);
    var d = info.duration;
    var ok = v !== null && !isNaN(v) && v >= 0 && v <= d &&
      (which === 'in' ? v < outSec : v > inSec);
    el.classList.toggle('bad', !ok);
    if (!ok) return;
    if (which === 'in') inSec = v; else outSec = v;
    seek(v);
  }
  ['in', 'out'].forEach(function (w) {
    var el = $(w + 'Tc');
    el.addEventListener('change', function () { commitTc(w); });
    el.addEventListener('keydown', function (e) { if (e.key === 'Enter') { commitTc(w); el.blur(); } });
  });
  $('setIn').addEventListener('click', function (e) { e.preventDefault(); if (phSec < outSec) { inSec = phSec; render(); } });
  $('setOut').addEventListener('click', function (e) { e.preventDefault(); if (phSec > inSec) { outSec = phSec; render(); } });
  document.addEventListener('keydown', function (e) {
    if (!info || e.target.tagName === 'INPUT') return;
    if (e.key === 'i' || e.key === 'I') $('setIn').click();
    else if (e.key === 'o' || e.key === 'O') $('setOut').click();
    else if (e.key === ' ') { e.preventDefault(); $('playBtn').click(); }
  });

  function pct(s) { return info.duration ? (s / info.duration * 100) : 0; }
  function render() {
    if (!info) return;
    var d = info.duration || 0;
    $('dimL').style.width = pct(inSec) + '%';
    $('dimR').style.width = (100 - pct(outSec)) + '%';
    $('sel').style.left = pct(inSec) + '%';
    $('sel').style.width = (pct(outSec) - pct(inSec)) + '%';
    $('ph').style.left = pct(phSec) + '%';
    $('timeBadge').textContent = fmtClock(phSec) + ' / ' + fmtClock(d);
    if (document.activeElement !== $('inTc')) { $('inTc').value = fmtTc(inSec); $('inTc').classList.remove('bad'); }
    if (document.activeElement !== $('outTc')) { $('outTc').value = fmtTc(outSec); $('outTc').classList.remove('bad'); }
    $('selLen').textContent = rangeMode === 'full' ? 'Full video' : fmtClock(outSec - inSec) + ' selected';
    updateSize();
  }
  function fmtClock(s) { return C.formatTime(Math.floor(s || 0)) || '0:00'; }
  function fmtTc(s) {
    s = Math.round((s || 0) * 10) / 10;
    var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s - h * 3600 - m * 60;
    var ss = (sec < 10 ? '0' : '') + (sec % 1 ? sec.toFixed(1) : sec.toFixed(0));
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m + ':' + ss;
  }

  // ---------- format + quality ----------
  var STD = [2160, 1440, 1080, 720, 480, 360];
  function buildQuality() {
    var box = $('qualityChips');
    box.innerHTML = '';
    var max = info.heights[0] || 0;
    var list = STD.filter(function (h) { return h <= max && info.heights.some(function (x) { return x >= h * 0.9 && x <= h; }); });
    if (!list.length && max) list = [max];
    if (list.indexOf(prefs.quality) < 0) prefs.quality = list.filter(function (h) { return h <= 1080; })[0] || list[list.length - 1] || null;
    list.forEach(function (h) {
      var b = document.createElement('button');
      b.className = 'chip' + (h === prefs.quality ? ' on' : '');
      b.textContent = h + 'p'; b.dataset.h = h;
      box.appendChild(b);
    });
    var mp4 = $('fmtSeg').querySelector('[data-v="mp4"]');
    mp4.disabled = !info.video.length;
    if (!info.video.length) prefs.fmt = 'mp3';
    setFmt(prefs.fmt);
  }
  $('qualityChips').addEventListener('click', function (e) {
    if (!e.target.dataset.h) return;
    prefs.quality = Number(e.target.dataset.h); savePrefs();
    Array.prototype.forEach.call(this.children, function (c) { c.classList.toggle('on', c === e.target); });
    updateSize();
  });
  function setFmt(f) {
    prefs.fmt = f; savePrefs();
    Array.prototype.forEach.call($('fmtSeg').children, function (b) { b.classList.toggle('on', b.dataset.v === f); });
    $('qualityBox').hidden = f === 'mp3' || !$('qualityChips').children.length;
    updateSize();
  }
  $('fmtSeg').addEventListener('click', function (e) { if (e.target.dataset.v && !e.target.disabled) setFmt(e.target.dataset.v); });

  function selection() {
    return rangeMode === 'range' && info.duration && (inSec > 0.05 || outSec < info.duration - 0.05)
      ? { start: inSec, end: outSec } : { start: null, end: null };
  }
  function updateSize() {
    if (!info) return;
    var s = selection();
    var b = C.estimateSize(info, prefs.fmt, prefs.quality, s.start, s.end);
    $('sizeLbl').textContent = b ? '~' + C.humanSize(b) : '—';
    $('downloadLbl').textContent = (prefs.fmt === 'mp3' ? 'Download MP3' : s.start === null ? 'Download video' : 'Download clip') + ' ››';
    $('downloadBtn').disabled = !runner || !currentUrl;
  }

  // ---------- options ----------
  $('optImport').checked = prefs.importBin;
  $('optTimeline').checked = prefs.timeline;
  $('binLbl').textContent = prefs.bin;
  function showOutDir() {
    // The label is right-to-left so long paths cut off at the start; LRM marks keep '~' and '/' in place.
    $('outDirLbl').textContent = '\u200E' + prefs.outDir.replace(/^\/Users\/[^/]+/, '~') + '\u200E';
    $('outDirLbl').title = prefs.outDir;
  }
  showOutDir();
  $('optImport').addEventListener('change', function () { prefs.importBin = this.checked; if (!this.checked) { $('optTimeline').checked = prefs.timeline = false; } savePrefs(); });
  $('optTimeline').addEventListener('change', function () { prefs.timeline = this.checked; if (this.checked) { $('optImport').checked = prefs.importBin = true; } savePrefs(); });
  $('changeDir').addEventListener('click', function () {
    if (!window.cep || !window.cep.fs) return;
    var r = window.cep.fs.showOpenDialogEx(false, true, 'Choose where to save downloads', prefs.outDir);
    if (r && r.data && r.data[0]) {
      prefs.outDir = r.data[0]; savePrefs();
      showOutDir();
    }
  });

  // ---------- downloads ----------
  var jobSeq = 0;
  $('downloadBtn').addEventListener('click', function () {
    if (!runner || !info) return;
    var s = selection();
    var job = {
      id: ++jobSeq, status: 'run', percent: 0, stage: 'Starting', speed: '', eta: '',
      fmt: prefs.fmt, title: info.title + (s.start !== null ? ' (' + fmtClock(s.start) + '–' + fmtClock(s.end) + ')' : ''),
      desc: (prefs.fmt === 'mp3' ? 'MP3' : 'MP4 · ' + (prefs.quality ? prefs.quality + 'p' : 'best')) + (info.site ? ' · ' + info.site : ''),
      importBin: prefs.importBin, timeline: prefs.timeline, bin: prefs.bin
    };
    jobs.unshift(job);
    job.handle = runner.download({
      url: currentUrl, fmt: prefs.fmt, quality: prefs.fmt === 'mp4' ? prefs.quality : null,
      start: s.start, end: s.end, outDir: prefs.outDir
    }, function (ev) {
      if (ev.type === 'progress') {
        job.stage = ev.stage;
        if (ev.percent != null) job.percent = ev.percent;
        job.speed = ev.speed; job.eta = ev.eta;
        renderJobs();
      }
    });
    job.handle.done.then(function (file) {
      job.file = file; job.percent = 100;
      if (!job.importBin) { job.status = 'done'; job.result = '✓ Saved'; return; }
      job.stage = 'Importing';
      renderJobs();
      return evalHost('ytg_importAndPlace(' + jsStr(file) + ',' + jsStr(job.bin) + ',' + (job.timeline ? 'true' : 'false') + ')').then(function (r) {
        if (/^OK/.test(r)) { job.status = 'done'; job.result = job.timeline ? '✓ On timeline' : '✓ In bin'; }
        else { job.status = 'done'; job.result = '✓ Saved'; job.note = String(r).replace(/^ERR:\s*/, 'Not imported: '); }
      });
    }, function (e) {
      job.status = e.message === 'Cancelled' ? 'cancel' : 'err';
      job.error = e.message;
    }).then(renderJobs);
    renderJobs();
  });

  function renderJobs() {
    var q = $('queue');
    $('queueHead').hidden = q.hidden = !jobs.length;
    q.innerHTML = '';
    jobs.forEach(function (j) {
      var el = document.createElement('div');
      el.className = 'job' + (j.status === 'err' ? ' err' : '');
      var sub, right = '';
      if (j.status === 'run') {
        sub = j.stage + (j.speed && j.speed !== 'Unknown B/s' ? ' · ' + j.speed : '') + (j.eta && j.eta !== 'Unknown' ? ' · ' + j.eta + ' left' : '');
        right = '<div class="r">' + Math.floor(j.percent) + '%</div><button class="x" data-cancel="' + j.id + '" title="Cancel">✕</button>';
      } else if (j.status === 'done') {
        sub = j.note || j.desc;
        right = '<div class="r ok">' + j.result + '</div><button class="x" data-reveal="' + j.id + '" title="Show in Finder">⌕</button>';
      } else if (j.status === 'cancel') {
        sub = j.desc; right = '<div class="r">Cancelled</div>';
      } else {
        sub = j.error; right = '<div class="r bad">Failed</div>';
      }
      el.innerHTML = '<div class="ic">' + (j.fmt === 'mp3' ? '🎧' : '🎬') + '</div>' +
        '<div class="t"><b></b><span></span>' + (j.status === 'run' ? '<div class="bar"><i style="width:' + j.percent + '%"></i></div>' : '') + '</div>' + right;
      el.querySelector('b').textContent = j.title;
      el.querySelector('span').textContent = sub;
      q.appendChild(el);
    });
  }
  $('queue').addEventListener('click', function (e) {
    var id = Number(e.target.dataset.cancel || e.target.dataset.reveal);
    var j = jobs.filter(function (x) { return x.id === id; })[0];
    if (!j) return;
    if (e.target.dataset.cancel && j.handle) j.handle.cancel();
    if (e.target.dataset.reveal && j.file && nodeRequire) nodeRequire('child_process').spawn('open', ['-R', j.file]);
  });

  // ---------- settings ----------
  $('settingsBtn').addEventListener('click', function () {
    $('binName').value = prefs.bin;
    $('sheet').hidden = false;
    if (runner) runner.versions().then(function (v) { $('vYt').textContent = v.ytdlp || 'not found'; $('vFf').textContent = v.ffmpeg || 'not found'; });
  });
  function closeSheet() {
    var b = $('binName').value.trim();
    if (b) { prefs.bin = b; $('binLbl').textContent = b; savePrefs(); }
    $('sheet').hidden = true;
  }
  $('closeSheet').addEventListener('click', closeSheet);
  $('sheet').addEventListener('click', function (e) { if (e.target === this) closeSheet(); });
  $('updateBtn').addEventListener('click', function () {
    if (!runner) return;
    var b = this; b.classList.add('busy'); b.textContent = 'Updating…';
    runner.updateYtdlp().then(function (msg) { $('updateMsg').textContent = msg; }, function (e) { $('updateMsg').textContent = e.message; })
      .then(function () { b.classList.remove('busy'); b.textContent = 'Update downloader'; return runner.versions(); })
      .then(function (v) { $('vYt').textContent = v.ytdlp || 'not found'; });
  });
  $('openDir').addEventListener('click', function () {
    if (!nodeRequire) return;
    nodeRequire('fs').mkdirSync(prefs.outDir, { recursive: true });
    nodeRequire('child_process').spawn('open', [prefs.outDir]);
  });

  updateSize();
})();
