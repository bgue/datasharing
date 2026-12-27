/* sonic-tilt.js: how the phone is being held, and how it is moved, for instruments you play by moving them. Long Drone, Singing Bowl and Compass Bells use it.
     const T = SonicTilt({ move(x) {}, swirl(r) {}, tap(v) {}, flick(v) {} })      give only the ones you need
     move: x = { lean, tip, turn } in degrees
       lean   0 is level, right side down is +        (gravity)
       tip    0 is how you held it when it started, away from you is +     (gravity)
       turn   0 is the way you faced when it started, clockwise is +, -180 to 180     (compass)
     swirl  small circles, in circles a second, + or - for the way round. Shaking back and forth comes out near 0.
     tap    a knock on the back or the glass, 0..1       flick  a quick throw of the wrist, 0..1
     await T.start() -> 'ok', 'denied' or 'none'.  Call it from a tap, or an iPhone won't ask.
     T.home()  this is the middle now          T.stop()
     T.button(btn, { before, change(on), say })   makes btn turn it on and off, and says so if the phone won't */
(function () {
  'use strict';
  function near(a) { return ((a % 360) + 540) % 360 - 180; }
  window.SonicTilt = function (o) {
    var on = false, seen = false, head = 0, home = null, tip0 = 0, lock = null, R = Math.PI / 180, moves = !!(o.swirl || o.tap || o.flick), last = 0, still = 0, m = null, f = { x: 0, y: 0 }, prev = null, rate = 0, z = null, tapped = 0, up = null, armed = true, fired = 0;
    function read(e) {
      if (!on || e.beta == null || e.gamma == null) return;
      var a = (e.webkitCompassHeading != null ? -e.webkitCompassHeading : e.alpha || 0) * R, b = e.beta * R, g = e.gamma * R, sa = Math.sin(a), ca = Math.cos(a), sb = Math.sin(b), cb = Math.cos(b), sg = Math.sin(g), cg = Math.cos(g);
      // which way is down, turned to match the screen when the phone is on its side
      var q = ((window.screen && screen.orientation && screen.orientation.angle != null ? screen.orientation.angle : window.orientation) || 0) * R, dx = cb * sg, dy = -sb, right = dx * Math.cos(q) - dy * Math.sin(q), up = dx * Math.sin(q) + dy * Math.cos(q);
      var lean = Math.asin(Math.max(-1, Math.min(1, right))) / R, tip = Math.atan2(-up, cb * cg) / R;
      // which way it faces: where the top edge points, so leaning doesn't count as turning. Held upright, the top points at the ceiling, so it's where the back points.
      var w = Math.max(0, Math.min(1, (0.5 - Math.abs(cb)) / 0.3)), fx = -sa * (1 - w) - (ca * sg + cg * sa * sb) * w, fy = ca * (1 - w) - (sa * sg - ca * cg * sb) * w; if (Math.hypot(fx, fy) > 0.2) head = Math.atan2(fx, fy) / R;
      seen = true; if (home == null) { home = head; tip0 = tip; }
      o.move({ lean: lean, tip: near(tip0 - tip), turn: near(head - home) });
    }
    function shake(e) {
      var g = e.accelerationIncludingGravity, a = e.acceleration; if (!on || !g || g.x == null) return; seen = true;
      var t = e.timeStamp / 1000, dt = Math.max(0.001, Math.min(0.2, t - last)); last = t; if (!m) m = { x: g.x, y: g.y, z: g.z };
      var k = 1 - Math.exp(-dt / 0.8); m.x += (g.x - m.x) * k; m.y += (g.y - m.y) * k; m.z += (g.z - m.z) * k;
      var x = g.x - m.x, y = g.y - m.y, size = a && a.x != null ? Math.hypot(a.x, a.y, a.z) : Math.hypot(x, y, g.z - m.z);
      if (o.swirl) {   // going in circles, the push on the phone goes round too
        var q = 1 - Math.exp(-dt / 0.04); f.x += (x - f.x) * q; f.y += (y - f.y) * q; rate *= Math.exp(-dt / 0.35);
        if (Math.hypot(f.x, f.y) > 0.4) { var w = Math.atan2(f.y, f.x) / R; if (prev != null) rate += near(w - prev) / 360 / 0.35; prev = w; } else prev = null;
        o.swirl(rate);
      }
      if (o.tap && z != null) { var j = Math.abs(g.z - z); if (j > 3.5 && t - tapped > 0.2) { tapped = t; o.tap(Math.min(1, 0.25 + j / 24)); } } z = g.z;
      if (o.flick) {   // wait a moment for the hardest part, then ring once until the hand has settled
        if (up) { up.v = Math.max(up.v, size); if (t - up.t > 0.045) { o.flick(Math.max(0, Math.min(1, 0.25 + (up.v - 11) / 28))); up = null; fired = t; } }
        else if (armed && size > 11) { armed = false; up = { t: t, v: size }; }
        else if (!armed && size < 5 && t - fired > 0.22) armed = true;
      }
      if (size > 0.3) { still = t; if (!lock) awake(true); } else if (lock && t - still > 180) awake(false);   // put down and forgotten: let the phone go dark
    }
    var asked = 0;
    function awake(yes) {   // a phone you play without touching would go dark
      if (!yes) { if (lock) lock.release().catch(function () {}); lock = null; asked = 0; return; }
      if (Date.now() - asked < 3000) return; asked = Date.now();
      try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function (l) { if (on) lock = l; else l.release(); }, function () {}); } catch (e) {}
    }
    document.addEventListener('visibilitychange', function () { if (on && !document.hidden) awake(true); });
    return {
      start: function () {
        var M = window.DeviceMotionEvent, O = window.DeviceOrientationEvent; if (!O) return Promise.resolve('none');
        var ask = M && M.requestPermission ? M.requestPermission() : O.requestPermission ? O.requestPermission() : Promise.resolve('granted');
        return ask.then(function (r) {
          if (r !== 'granted') return 'denied'; on = true; seen = false; home = null; if (o.move) window.addEventListener('deviceorientation', read); if (moves) { m = prev = z = up = null; armed = true; rate = 0; window.addEventListener('devicemotion', shake); } awake(true);
          return new Promise(function (ok) { setTimeout(function () { if (!seen) stop(); ok(seen ? 'ok' : 'none'); }, 1200); });
        }, function () { return 'denied'; });
      },
      home: function () { home = null; }, stop: stop, on: function () { return on; },
      button: function (btn, b) {
        var T = this, busy = false;
        btn.onclick = function () {
          if (busy) return; if (b.before) b.before(); if (on) { stop(); show(); return; }
          busy = true; T.start().then(function (r) {
            busy = false; show();
            if (r === 'denied') b.say('Your phone said no to motion. Close this page, open it again and tap Allow. Until then, use your finger.'); if (r === 'none') b.say('This one can’t feel itself move. Use your finger instead.');
          });
        };
        function show() { btn.className = 'b' + (on ? ' on' : ' go'); btn.setAttribute('aria-pressed', String(on)); b.change(on); }
      }
    };
    function stop() { on = false; window.removeEventListener('deviceorientation', read); window.removeEventListener('devicemotion', shake); rate = 0; awake(false); }
  };
})();
