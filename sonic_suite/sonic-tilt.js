/* sonic-tilt.js: how the phone is being held, for instruments you play by moving it. Long Drone uses it.
     const T = SonicTilt({ move(x) {} })      x = { lean, tip, turn } in degrees
       lean   0 is level, right side down is +        (gravity)
       tip    0 is how you held it when it started, away from you is +     (gravity)
       turn   0 is the way you faced when it started, clockwise is +, -180 to 180     (compass)
     await T.start() -> 'ok', 'denied' or 'none'.  Call it from a tap, or an iPhone won't ask.
     T.home()  this is the middle now          T.stop() */
(function () {
  'use strict';
  function near(a) { return ((a % 360) + 540) % 360 - 180; }
  window.SonicTilt = function (o) {
    var on = false, seen = false, head = 0, home = null, tip0 = 0, lock = null, R = Math.PI / 180;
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
    function awake(yes) {   // a phone you play without touching would go dark
      if (!yes) { if (lock) lock.release().catch(function () {}); lock = null; return; }
      try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function (l) { if (on) lock = l; else l.release(); }, function () {}); } catch (e) {}
    }
    document.addEventListener('visibilitychange', function () { if (on && !document.hidden) awake(true); });
    return {
      start: function () {
        var M = window.DeviceMotionEvent, O = window.DeviceOrientationEvent; if (!O) return Promise.resolve('none');
        var ask = M && M.requestPermission ? M.requestPermission() : O.requestPermission ? O.requestPermission() : Promise.resolve('granted');
        return ask.then(function (r) {
          if (r !== 'granted') return 'denied'; on = true; seen = false; home = null; window.addEventListener('deviceorientation', read); awake(true);
          return new Promise(function (ok) { setTimeout(function () { if (!seen) stop(); ok(seen ? 'ok' : 'none'); }, 1200); });
        }, function () { return 'denied'; });
      },
      home: function () { home = null; }, stop: stop, on: function () { return on; }
    };
    function stop() { on = false; window.removeEventListener('deviceorientation', read); awake(false); }
  };
})();
