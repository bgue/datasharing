/* ============================================================
   Sonic Suite — drum kit artwork (sonic-kitart.js)
   Canvas drawing for drums and cymbals: lacquered shells with
   chrome hoops and lugs, coated heads, lathed brass cymbals,
   stands, and hit effects (head ripples, cymbal wobble, sparks).

   const K = SonicKitArt;
   K.drum(c, { x, y, rx, depth, finish, lit, accent })   // a drum seen from above-front
   K.kick(c, { x, y, r, finish, lit, accent, logo, sub }) // bass drum front head
   K.cymbal(c, { x, y, rx, tilt, lit, wobble, accent })   // brass cymbal
   K.hat(c, { x, y, rx, lit, open })                      // hi-hat pair
   K.stand(c, x, y0, y1)                                  // chrome stand with tripod
   K.fx: const fx = K.effects(); fx.ripple(x, y, rx, ry, color, vel); fx.sparks(x, y, color, vel); fx.draw(c, now)
   K.FINISHES: lacquer colors by name
   ============================================================ */
(function () {
  'use strict';
  var TAU = Math.PI * 2;
  var FINISHES = {
    ember:   ['#7c2d12', '#ea580c', '#fdba74'],   // orange sparkle
    maple:   ['#451a03', '#a16207', '#fcd34d'],   // natural wood
    violet:  ['#2e1065', '#7c3aed', '#c4b5fd'],   // purple chrome
    ocean:   ['#082f49', '#0284c7', '#7dd3fc'],
    cherry:  ['#4c0519', '#be123c', '#fda4af'],
    graphite:['#0f172a', '#334155', '#94a3b8']
  };
  function fin(f) { return Array.isArray(f) ? f : (FINISHES[f] || FINISHES.ember); }

  function chrome(c, x0, x1) {
    var g = c.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, '#475569'); g.addColorStop(0.18, '#e2e8f0'); g.addColorStop(0.35, '#94a3b8');
    g.addColorStop(0.55, '#f8fafc'); g.addColorStop(0.8, '#64748b'); g.addColorStop(1, '#cbd5e1');
    return g;
  }

  // Lacquered shell: a cylinder from the head (top ellipse) down `depth` pixels.
  function shell(c, x, y, rx, ry, depth, f) {
    f = fin(f);
    var g = c.createLinearGradient(x - rx, 0, x + rx, 0);
    g.addColorStop(0, f[0]); g.addColorStop(0.22, f[1]); g.addColorStop(0.38, f[2]);
    g.addColorStop(0.5, f[1]); g.addColorStop(0.85, f[0]); g.addColorStop(1, '#020617');
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, Math.PI, false);
    c.lineTo(x - rx, y + depth);
    c.ellipse(x, y + depth, rx, ry, 0, Math.PI, 0, true);
    c.closePath();
    c.fillStyle = g; c.fill();
    // sparkle flecks
    c.save(); c.clip();
    var n = Math.round(rx * depth / 90);
    for (var i = 0; i < n; i++) {
      var sx = x - rx + ((i * 97) % 1000) / 1000 * 2 * rx, sy = y + ((i * 61) % 1000) / 1000 * (depth + ry);
      c.fillStyle = 'rgba(255,255,255,' + (0.08 + ((i * 13) % 10) / 60) + ')';
      c.fillRect(sx, sy, 1.2, 1.2);
    }
    // soft reflection band
    var band = c.createLinearGradient(0, y, 0, y + depth + ry);
    band.addColorStop(0, 'rgba(255,255,255,0.10)'); band.addColorStop(0.5, 'rgba(255,255,255,0)'); band.addColorStop(1, 'rgba(0,0,0,0.35)');
    c.fillStyle = band; c.fillRect(x - rx, y - ry, rx * 2, depth + ry * 2);
    c.restore();
    // bottom hoop
    c.beginPath(); c.ellipse(x, y + depth, rx, ry, 0, 0, Math.PI, false);
    c.strokeStyle = chrome(c, x - rx, x + rx); c.lineWidth = Math.max(2, rx * 0.05); c.stroke();
    // lugs and tension rods on the visible front
    var lugs = rx > 60 ? 7 : 5;
    for (var k = 0; k < lugs; k++) {
      var a = Math.PI * (k + 0.5) / lugs, lx = x - Math.cos(a) * rx * 0.96;
      var lw = Math.max(3, rx * 0.07) * Math.sin(a), lh = Math.min(depth * 0.42, rx * 0.36);
      var ly = y + Math.sin(a) * ry + depth * 0.5 - lh / 2;
      c.fillStyle = chrome(c, lx - lw, lx + lw);
      roundRect(c, lx - lw / 2, ly, lw, lh, lw / 2); c.fill();
      c.strokeStyle = 'rgba(226,232,240,0.55)'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(lx, y + Math.sin(a) * ry + 2); c.lineTo(lx, ly); c.stroke();
      c.beginPath(); c.moveTo(lx, ly + lh); c.lineTo(lx, y + depth + Math.sin(a) * ry - 2); c.stroke();
    }
  }

  // Coated batter head with chrome rim. lit 0..1 brightens it.
  function head(c, x, y, rx, ry, lit, accent, opts) {
    opts = opts || {};
    var g = c.createRadialGradient(x - rx * 0.25, y - ry * 0.35, rx * 0.05, x, y, rx);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.55, opts.dark ? '#1f2937' : '#e5e7eb'); g.addColorStop(1, opts.dark ? '#0b1220' : '#9ca3af');
    c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU);
    c.fillStyle = g; c.fill();
    // coating texture: faint rings
    c.save(); c.clip();
    c.strokeStyle = opts.dark ? 'rgba(255,255,255,0.04)' : 'rgba(100,116,139,0.10)'; c.lineWidth = 1;
    for (var i = 1; i < 6; i++) { c.beginPath(); c.ellipse(x, y, rx * i / 6, ry * i / 6, 0, 0, TAU); c.stroke(); }
    if (lit > 0) {
      var glow = c.createRadialGradient(x, y, 0, x, y, rx);
      glow.addColorStop(0, hexA(accent, 0.75 * lit)); glow.addColorStop(1, hexA(accent, 0));
      c.fillStyle = glow; c.fillRect(x - rx, y - ry, rx * 2, ry * 2);
    }
    c.restore();
    if (opts.dot) { c.beginPath(); c.ellipse(x, y, rx * 0.16, ry * 0.16, 0, 0, TAU); c.fillStyle = 'rgba(30,41,59,0.22)'; c.fill(); }
    // rim + tension rod heads
    c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU);
    c.strokeStyle = chrome(c, x - rx, x + rx); c.lineWidth = Math.max(2.5, rx * 0.07); c.stroke();
    var rods = rx > 60 ? 10 : 8;
    for (var k = 0; k < rods; k++) {
      var a = TAU * k / rods;
      c.beginPath(); c.arc(x + Math.cos(a) * rx, y + Math.sin(a) * ry, Math.max(1.5, rx * 0.03), 0, TAU);
      c.fillStyle = '#e2e8f0'; c.fill();
    }
  }

  function drum(c, o) {
    var ry = o.rx * (o.squash || 0.42), bounce = (o.lit || 0) * 2.5;
    c.save(); c.translate(0, bounce);
    shadow(c, o.x, o.y + o.depth + ry * 0.6, o.rx * 1.05, ry * 0.6);
    shell(c, o.x, o.y, o.rx, ry, o.depth, o.finish);
    head(c, o.x, o.y, o.rx, ry, o.lit || 0, o.accent || '#f97316', { dot: o.dot });
    if (o.snare) {   // snare throw-off lever
      c.fillStyle = chrome(c, o.x + o.rx * 0.9, o.x + o.rx * 1.05);
      roundRect(c, o.x + o.rx * 0.88, o.y + o.depth * 0.25, o.rx * 0.12, o.depth * 0.5, 2); c.fill();
    }
    c.restore();
  }

  // Bass drum from the front: colored hoop ring, chrome claws, dark front head with logo and port.
  function kick(c, o) {
    var x = o.x, y = o.y, r = o.r * (1 + (o.lit || 0) * 0.025), f = fin(o.finish);
    shadow(c, x, y + r * 0.95, r * 1.1, r * 0.16);
    // spurs
    c.strokeStyle = chrome(c, x - r, x + r); c.lineWidth = Math.max(2, r * 0.03);
    c.beginPath(); c.moveTo(x - r * 0.75, y + r * 0.55); c.lineTo(x - r * 1.08, y + r * 1.0); c.stroke();
    c.beginPath(); c.moveTo(x + r * 0.75, y + r * 0.55); c.lineTo(x + r * 1.08, y + r * 1.0); c.stroke();
    // hoop (wood/lacquer inlay)
    var g = c.createLinearGradient(x - r, y - r, x + r, y + r);
    g.addColorStop(0, f[2]); g.addColorStop(0.4, f[1]); g.addColorStop(1, f[0]);
    c.beginPath(); c.arc(x, y, r, 0, TAU); c.fillStyle = g; c.fill();
    c.beginPath(); c.arc(x, y, r, 0, TAU); c.strokeStyle = chrome(c, x - r, x + r); c.lineWidth = Math.max(2, r * 0.025); c.stroke();
    // head
    var hr = r * 0.88;
    var hg = c.createRadialGradient(x - hr * 0.3, y - hr * 0.35, hr * 0.05, x, y, hr);
    hg.addColorStop(0, '#334155'); hg.addColorStop(0.6, '#111827'); hg.addColorStop(1, '#030712');
    c.beginPath(); c.arc(x, y, hr, 0, TAU); c.fillStyle = hg; c.fill();
    if (o.lit) {
      var lg = c.createRadialGradient(x, y, 0, x, y, hr);
      lg.addColorStop(0, hexA(o.accent, 0.6 * o.lit)); lg.addColorStop(1, hexA(o.accent, 0));
      c.fillStyle = lg; c.beginPath(); c.arc(x, y, hr, 0, TAU); c.fill();
    }
    // claws
    for (var k = 0; k < 10; k++) {
      var a = TAU * (k + 0.5) / 10, cx = x + Math.cos(a) * r * 0.94, cy = y + Math.sin(a) * r * 0.94;
      c.save(); c.translate(cx, cy); c.rotate(a);
      c.fillStyle = chrome(c, -4, 4); roundRect(c, -r * 0.05, -r * 0.035, r * 0.1, r * 0.07, 2); c.fill();
      c.restore();
    }
    // logo
    c.save();
    c.fillStyle = o.lit ? hexA(o.accent, 0.95) : 'rgba(248,250,252,0.92)';
    c.font = '800 ' + Math.round(r * 0.22) + 'px system-ui, -apple-system, sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.shadowColor = o.accent; c.shadowBlur = o.lit ? 18 * o.lit : 0;
    c.fillText(o.logo || 'SONIC', x, y - r * 0.08);
    c.shadowBlur = 0;
    c.font = '600 ' + Math.round(r * 0.08) + 'px ui-monospace, Menlo, monospace';
    var sub = o.sub == null ? 'AIR DRUM KIT' : o.sub;
    if (sub) { c.fillStyle = 'rgba(148,163,184,0.8)'; c.fillText(sub, x, y + r * 0.14); }
    c.restore();
    // port hole
    c.beginPath(); c.arc(x + r * 0.42, y + r * 0.42, r * 0.11, 0, TAU);
    c.fillStyle = '#000'; c.fill(); c.strokeStyle = chrome(c, x + r * 0.3, x + r * 0.55); c.lineWidth = 2; c.stroke();
    // gloss
    var gl = c.createLinearGradient(x, y - r, x, y);
    gl.addColorStop(0, 'rgba(255,255,255,0.10)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
    c.beginPath(); c.ellipse(x - r * 0.15, y - r * 0.45, r * 0.55, r * 0.28, -0.4, 0, TAU); c.fillStyle = gl; c.fill();
  }

  // Lathed brass cymbal. tilt in radians; wobble 0..1 makes it rock.
  function cymbal(c, o) {
    var t = (o.tilt || 0) + (o.wobble || 0) * 0.18 * Math.sin((o.now || 0) / 38);
    var rx = o.rx, ry = rx * (0.26 + (o.wobble || 0) * 0.06 * Math.sin((o.now || 0) / 51));
    c.save(); c.translate(o.x, o.y); c.rotate(t);
    var g = c.createRadialGradient(-rx * 0.2, -ry * 0.4, rx * 0.04, 0, 0, rx);
    g.addColorStop(0, '#fef3c7'); g.addColorStop(0.18, '#fcd34d'); g.addColorStop(0.55, '#d97706'); g.addColorStop(0.85, '#92400e'); g.addColorStop(1, '#451a03');
    c.beginPath(); c.ellipse(0, 0, rx, ry, 0, 0, TAU); c.fillStyle = g; c.fill();
    c.save(); c.clip();
    c.lineWidth = 1;
    for (var i = 2; i < 18; i++) {
      c.strokeStyle = i % 2 ? 'rgba(120,53,15,0.28)' : 'rgba(254,243,199,0.16)';
      c.beginPath(); c.ellipse(0, 0, rx * i / 18, ry * i / 18, 0, 0, TAU); c.stroke();
    }
    // sheen
    var s = c.createLinearGradient(-rx, -ry, rx, ry);
    s.addColorStop(0.3, 'rgba(255,255,255,0)'); s.addColorStop(0.48, 'rgba(255,255,255,' + (0.28 + (o.lit || 0) * 0.4) + ')'); s.addColorStop(0.6, 'rgba(255,255,255,0)');
    c.fillStyle = s; c.fillRect(-rx, -ry, rx * 2, ry * 2);
    if (o.lit) { c.fillStyle = hexA(o.accent || '#fde68a', 0.35 * o.lit); c.fillRect(-rx, -ry, rx * 2, ry * 2); }
    c.restore();
    // bell
    var bg = c.createRadialGradient(-rx * 0.05, -ry * 0.3, 1, 0, -ry * 0.1, rx * 0.2);
    bg.addColorStop(0, '#fffbeb'); bg.addColorStop(1, '#b45309');
    c.beginPath(); c.ellipse(0, -ry * 0.12, rx * 0.2, ry * 0.42, 0, 0, TAU); c.fillStyle = bg; c.fill();
    c.beginPath(); c.ellipse(0, -ry * 0.12, rx * 0.035, ry * 0.08, 0, 0, TAU); c.fillStyle = '#1e293b'; c.fill();
    c.beginPath(); c.ellipse(0, 0, rx, ry, 0, 0, TAU); c.strokeStyle = 'rgba(69,26,3,0.8)'; c.lineWidth = 1.5; c.stroke();
    c.restore();
  }

  function hat(c, o) {
    var gap = o.open ? o.rx * 0.12 : o.rx * 0.04 * (1 - (o.lit || 0));
    cymbal(c, { x: o.x, y: o.y + gap, rx: o.rx, tilt: 0, lit: (o.lit || 0) * 0.6, accent: o.accent, now: o.now });
    cymbal(c, { x: o.x, y: o.y - gap, rx: o.rx * 0.99, tilt: 0, lit: o.lit, wobble: (o.lit || 0) * 0.4, accent: o.accent, now: o.now });
  }

  // Chrome stand from (x, y0) down to the floor at y1; bx moves the base sideways (an angled boom).
  function stand(c, x, y0, y1, w, bx) {
    w = w || 3; bx = bx == null ? x : bx;
    var leg = (y1 - y0) * 0.16, ky = y0 + (y1 - y0) * 0.45;
    c.strokeStyle = chrome(c, Math.min(x, bx) - w, Math.max(x, bx) + w); c.lineWidth = w; c.lineCap = 'round';
    c.beginPath(); c.moveTo(x, y0); c.lineTo(bx, ky); c.lineTo(bx, y1); c.stroke();
    c.lineWidth = w * 0.8;
    c.beginPath(); c.moveTo(bx, y1 - leg); c.lineTo(bx - leg * 0.9, y1); c.moveTo(bx, y1 - leg); c.lineTo(bx + leg * 0.9, y1); c.moveTo(bx, y1 - leg); c.lineTo(bx, y1 + 2); c.stroke();
    c.fillStyle = '#cbd5e1'; c.beginPath(); c.arc(bx, ky, w * 1.3, 0, TAU); c.fill();   // boom joint
  }

  function shadow(c, x, y, rx, ry) {
    var g = c.createRadialGradient(x, y, 0, x, y, rx);
    g.addColorStop(0, 'rgba(0,0,0,0.5)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.save(); c.translate(x, y); c.scale(1, ry / rx); c.beginPath(); c.arc(0, 0, rx, 0, TAU); c.fillStyle = g; c.fill(); c.restore();
  }

  // Hit effects: expanding head ripples and sparks.
  function effects() {
    var items = [];
    return {
      ripple: function (x, y, rx, ry, color, vel) { items.push({ k: 'r', x: x, y: y, rx: rx, ry: ry, color: color, vel: vel, t0: performance.now() }); trim(); },
      sparks: function (x, y, color, vel) {
        var n = Math.round(6 + vel * 14), t0 = performance.now();
        for (var i = 0; i < n; i++) {
          var a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4, sp = (0.15 + Math.random() * 0.35) * (0.5 + vel);
          items.push({ k: 's', x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, color: color, t0: t0, life: 380 + Math.random() * 300 });
        }
        trim();
      },
      draw: function (c, now) {
        for (var i = items.length - 1; i >= 0; i--) {
          var it = items[i], age = now - it.t0;
          if (it.k === 'r') {
            var p = age / 420; if (p >= 1) { items.splice(i, 1); continue; }
            for (var j = 0; j < 2; j++) {
              var q = Math.min(1, p * 1.2 + j * 0.18), s = 0.15 + q * 0.95;
              c.beginPath(); c.ellipse(it.x, it.y, it.rx * s, it.ry * s, 0, 0, TAU);
              c.strokeStyle = hexA(it.color, (1 - q) * (0.5 + 0.5 * it.vel)); c.lineWidth = 2 + (1 - q) * 4; c.stroke();
            }
          } else {
            var life = age / it.life; if (life >= 1) { items.splice(i, 1); continue; }
            var px = it.x + it.vx * age, py = it.y + it.vy * age + 0.0006 * age * age;
            c.fillStyle = hexA(it.color, 1 - life);
            c.beginPath(); c.arc(px, py, 2.2 * (1 - life) + 0.6, 0, TAU); c.fill();
          }
        }
      }
    };
    function trim() { if (items.length > 400) items.splice(0, items.length - 400); }
  }

  function roundRect(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function hexA(hex, a) {
    if (!hex || hex[0] !== '#') return 'rgba(255,255,255,' + a + ')';
    var h = hex.length === 4 ? hex.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3') : hex;
    var n = parseInt(h.slice(1, 7), 16);
    return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + Math.max(0, Math.min(1, a)).toFixed(3) + ')';
  }

  window.SonicKitArt = { drum: drum, kick: kick, cymbal: cymbal, hat: hat, stand: stand, head: head, shell: shell, shadow: shadow, effects: effects, FINISHES: FINISHES, hexA: hexA, roundRect: roundRect };
})();
