/* ============================================================
   Sonic Suite — Make a clip  (sonic-clip.js)
   Records a short vertical video (720x1280) of a synth's visuals
   with the loop's audio, then offers it to the Share Sheet.
   Video plays inline in iMessage and social apps, which links
   and audio files don't.

   A synth registers once:
     SonicClip.register({
       button:      HTMLElement,          // tapping it opens the clip recorder
       name:        'Mode Garden',        // big title in the clip
       accent:      '#a78bfa',
       fileBase:    'mode-garden',
       subtitle:    () => 'D Dorian · 84 BPM',
       getAudio:    () => ({ ctx: audioCtx, bus: masterGain }),   // after initAudio()
       loopSeconds: () => seconds or 0,   // 0 = no loop: record a live take
       startLoop:   () => {},             // restart the loop from bar 1
       stopLoop:    () => {},
       drawVisual:  (ctx, x, y, w, h) => {},   // draw the instrument
       loopCanvas:  HTMLCanvasElement|null,     // optional loop view to show
       shareText:   () => 'text + link sent with the clip'
     });
   ============================================================ */
(function () {
  'use strict';
  var W = 720, H = 1280, MAX_SECONDS = 15, LIVE_SECONDS = 12;
  var MIMES = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ];

  function pickMime() {
    if (!window.MediaRecorder) return null;
    for (var i = 0; i < MIMES.length; i++) {
      if (!MediaRecorder.isTypeSupported || MediaRecorder.isTypeSupported(MIMES[i])) return MIMES[i];
    }
    return '';
  }
  function supported() {
    return !!(window.MediaRecorder && HTMLCanvasElement.prototype.captureStream && (window.AudioContext || window.webkitAudioContext));
  }

  var css = '' +
    '.sc-modal{position:fixed;inset:0;z-index:100;background:rgba(3,6,12,.86);display:flex;align-items:center;justify-content:center;padding:16px;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}' +
    '.sc-card{background:#111827;border:1px solid rgba(148,163,184,.2);border-radius:18px;padding:14px;width:min(380px,100%);display:flex;flex-direction:column;gap:10px;align-items:center;color:#f1f5f9;font-family:system-ui,-apple-system,sans-serif}' +
    '.sc-card h2{margin:0;font-size:16px}' +
    '.sc-view{width:min(240px,55vw);aspect-ratio:9/16;border-radius:14px;overflow:hidden;background:#000;border:1px solid rgba(148,163,184,.2)}' +
    '.sc-view canvas,.sc-view video{width:100%;height:100%;display:block;object-fit:cover}' +
    '.sc-msg{font-size:13px;color:#94a3b8;text-align:center;min-height:18px}' +
    '.sc-row{display:flex;gap:8px;flex-wrap:wrap;justify-content:center;width:100%}' +
    '.sc-row button{flex:1;min-width:90px;font:inherit;font-weight:700;font-size:14px;padding:11px 12px;border-radius:12px;border:1px solid rgba(148,163,184,.2);background:#1f2937;color:#f1f5f9;cursor:pointer}' +
    '.sc-row button.sc-go{background:#db2777;border-color:transparent}' +
    '.sc-row button.sc-share{background:#2563eb;border-color:transparent}' +
    '.sc-bar{width:100%;height:6px;border-radius:9px;background:#1f2937;overflow:hidden}.sc-bar i{display:block;height:100%;width:0;background:#db2777}';

  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  function register(opts) {
    if (!document.getElementById('sc-style')) { var s = el('style'); s.id = 'sc-style'; s.textContent = css; document.head.appendChild(s); }
    if (!supported()) { opts.button.title = 'Clips need a newer browser'; }
    opts.button.addEventListener('click', function () { openRecorder(opts); });
  }

  function openRecorder(opts) {
    if (!supported()) { alert('Making clips needs iOS 15 or a recent desktop browser.'); return; }
    var modal = el('div', 'sc-modal');
    var card = el('div', 'sc-card');
    var title = el('h2', null, '🎬 Make a clip');
    var blink = 0;
    var view = el('div', 'sc-view');
    var canvas = el('canvas'); canvas.width = W; canvas.height = H;
    view.appendChild(canvas);
    var bar = el('div', 'sc-bar', '<i></i>');
    var msg = el('div', 'sc-msg');
    var loopSec = opts.loopSeconds() || 0;
    var cycles = loopSec ? Math.max(1, Math.floor(MAX_SECONDS / loopSec)) : 0;
    var seconds = loopSec ? Math.min(cycles * loopSec, Math.max(loopSec, MAX_SECONDS)) : LIVE_SECONDS;
    msg.textContent = loopSec
      ? 'Records your loop ' + (cycles > 1 ? cycles + ' times' : 'once') + ' (' + seconds.toFixed(1) + ' s) as a video.'
      : 'No loop yet: records ' + LIVE_SECONDS + ' s of you playing live.';
    var row = el('div', 'sc-row');
    var go = el('button', 'sc-go', '● Record clip');
    var close = el('button', null, 'Close');
    row.appendChild(go); row.appendChild(close);
    card.appendChild(title); card.appendChild(view); card.appendChild(bar); card.appendChild(msg); card.appendChild(row);
    modal.appendChild(card); document.body.appendChild(modal);

    var state = { recording: false, t0: 0, raf: 0, rec: null, dest: null, url: null, closed: false };
    var started = performance.now();

    function draw() {
      if (state.closed) return;
      var c = canvas.getContext('2d');
      var now = performance.now();
      // background
      var g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#0b1020'); g.addColorStop(1, '#05070d');
      c.fillStyle = g; c.fillRect(0, 0, W, H);
      // accent glow
      var rg = c.createRadialGradient(W / 2, H * 0.45, 40, W / 2, H * 0.45, W * 0.9);
      rg.addColorStop(0, hexA(opts.accent, 0.22)); rg.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = rg; c.fillRect(0, 0, W, H);
      // header
      c.textAlign = 'center'; c.fillStyle = '#ffffff';
      c.font = '800 54px system-ui, -apple-system, sans-serif';
      c.fillText(opts.name, W / 2, 120);
      c.fillStyle = opts.accent; c.font = '600 30px system-ui, -apple-system, sans-serif';
      c.fillText(opts.subtitle(), W / 2, 170);
      // instrument
      try { opts.drawVisual(c, 40, 230, W - 80, W - 80); } catch (e) {}
      // loop view
      if (opts.loopCanvas && opts.loopCanvas.width) {
        roundRect(c, 40, 230 + (W - 80) + 40, W - 80, 220, 22); c.save(); c.clip();
        c.fillStyle = '#05070d'; c.fillRect(40, 230 + (W - 80) + 40, W - 80, 220);
        c.drawImage(opts.loopCanvas, 40, 230 + (W - 80) + 40, W - 80, 220);
        c.restore();
      }
      // progress + footer
      var p = state.recording ? Math.min(1, (now - state.t0) / (seconds * 1000)) : 0;
      roundRect(c, 40, H - 130, W - 80, 14, 7); c.fillStyle = 'rgba(148,163,184,.25)'; c.fill();
      if (p > 0) { roundRect(c, 40, H - 130, (W - 80) * p, 14, 7); c.fillStyle = opts.accent; c.fill(); }
      c.fillStyle = 'rgba(241,245,249,.7)'; c.font = '600 28px system-ui, -apple-system, sans-serif';
      c.fillText('Sonic Suite', W / 2, H - 60);
      bar.firstChild.style.width = (p * 100).toFixed(1) + '%';
      if (state.recording) { var on = Math.floor((now - started) / 500) % 2 === 0; if (on !== blink) { blink = on; title.textContent = (on ? '🔴' : '⚪') + ' Recording clip'; } }
      state.raf = requestAnimationFrame(draw);
    }
    draw();

    function cleanup() {
      state.closed = true; cancelAnimationFrame(state.raf);
      if (state.rec && state.rec.state !== 'inactive') { try { state.rec.stop(); } catch (e) {} }
      if (state.dest) { try { opts.getAudio().bus.disconnect(state.dest); } catch (e) {} }
      if (state.url) URL.revokeObjectURL(state.url);
      if (state.weStarted) { try { opts.stopLoop(); } catch (e) {} }
      modal.remove();
    }
    close.onclick = cleanup;

    go.onclick = function () {
      if (state.recording) return;
      var audio = opts.getAudio();
      if (!audio || !audio.ctx || !audio.bus) { msg.textContent = 'Tap a note first to wake up the sound, then try again.'; return; }
      if (audio.ctx.state === 'suspended') audio.ctx.resume();
      var mime = pickMime();
      state.dest = audio.ctx.createMediaStreamDestination();
      audio.bus.connect(state.dest);
      var stream = new MediaStream(canvas.captureStream(30).getVideoTracks().concat(state.dest.stream.getAudioTracks()));
      var chunks = [];
      try {
        state.rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 3000000, audioBitsPerSecond: 128000 } : undefined);
      } catch (e) {
        msg.textContent = 'This browser cannot record video clips.'; return;
      }
      state.rec.ondataavailable = function (ev) { if (ev.data && ev.data.size) chunks.push(ev.data); };
      state.rec.onstop = function () {
        if (state.closed) return;
        try { audio.bus.disconnect(state.dest); } catch (e) {}
        if (state.weStarted) { try { opts.stopLoop(); } catch (e) {} state.weStarted = false; }
        state.recording = false;
        var type = (state.rec.mimeType || mime || 'video/webm').split(';')[0];
        var blob = new Blob(chunks, { type: type });
        showResult(blob, type);
      };
      go.disabled = true; go.textContent = 'Recording…';
      msg.textContent = loopSec ? 'Recording your loop…' : 'Recording — play now!';
      state.rec.start(250);
      state.recording = true; state.t0 = performance.now();
      if (loopSec) { state.weStarted = true; try { opts.startLoop(); } catch (e) {} }
      setTimeout(function () { if (state.rec && state.rec.state === 'recording') state.rec.stop(); }, seconds * 1000 + 350);
    };

    function showResult(blob, type) {
      cancelAnimationFrame(state.raf);
      var ext = type.indexOf('mp4') >= 0 ? '.mp4' : '.webm';
      var file = new File([blob], (opts.fileBase || 'sonic-clip') + '-' + Date.now().toString(36) + ext, { type: type });
      state.url = URL.createObjectURL(blob);
      var vid = el('video'); vid.src = state.url; vid.controls = true; vid.playsInline = true; vid.setAttribute('playsinline', ''); vid.loop = true;
      view.innerHTML = ''; view.appendChild(vid);
      title.textContent = '🎬 Clip ready';
      msg.textContent = (blob.size / 1048576).toFixed(1) + ' MB video. Send it with your loop link.';
      bar.style.display = 'none';
      row.innerHTML = '';
      var share = el('button', 'sc-share', '📤 Share clip');
      var save = el('button', null, '⬇ Save');
      var again = el('button', null, 'Close');
      row.appendChild(share); row.appendChild(save); row.appendChild(again);
      again.onclick = cleanup;
      save.onclick = function () { var a = el('a'); a.href = state.url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove(); };
      share.onclick = function () {
        var data = { files: [file], text: opts.shareText ? opts.shareText() : '' };
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          navigator.share(data).catch(function (e) { if (!e || e.name !== 'AbortError') save.onclick(); });
        } else {
          save.onclick();
          msg.textContent = 'Saved. Sharing files needs iOS 15 or a phone browser.';
        }
      };
      window.__lastClip = { size: blob.size, type: type, name: file.name };   // used by tests
    }
  }

  function hexA(hex, a) {
    var h = hex.replace('#', ''); if (h.length === 3) h = h.split('').map(function (x) { return x + x; }).join('');
    var n = parseInt(h, 16); return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  window.SonicClip = { register: register, supported: supported, pickMime: pickMime };
})();
