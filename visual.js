/* Weather Machine visualizer. Plain script, no dependencies, Canvas 2D, about 30 frames a second.
 *
 *   const v = WMVisual.create(canvas, source, options);   // source defaults to window.weatherMachine
 *   v.setOptions({ horizon: 0.5 });  v.destroy();
 *
 * source: { snapshot(), analyser(), playing() } (the player API from HANDOVER.md).
 *
 * What is drawn, back to front:
 *   sky and sea     sun elevation sets the gradient, the key tints it, cloud greys it, the mode sets brightness
 *   stars           starField and cloud; a star that plays a note opens a slow ring
 *   sun and moon    placed by elevation, the moon with its phase
 *   aurora          Kp 3 and up on a dark, clear sky
 *   cloud and fog   low, medium and high veils drifting with the wind
 *   chord           one glow per note: hue from the circle of fifths, height from pitch;
 *                   chords without a third (sus, quartal, open fifths) are rings, triads are filled
 *   arpeggio        a thread joins the notes in pitch order and a bead runs along it
 *   melody          a drawn line that crosses the window, stepping between chord notes
 *   noise           wind streaks: speed from wind, length from gusts, height from the noise tone, pulse from the woosh
 *   rain            fine slanted strokes
 * Everything eases over seconds. A pause in the music is stillness: the glows fade and the sky holds.
 */
(function () {
  'use strict';

  var TAU = Math.PI * 2;
  // A star note's envelope in the engine (engine/Engine.cpp, star voices): a 5 s attack (smoothstep),
  // held until 7 s, then a 12 s release to -60 dB. The picture follows it, so a star fades with its sound.
  var STAR_ATTACK = 5, STAR_HOLD = 7, STAR_RELEASE = 12, STAR_FLOOR_DB = -48;
  function starLevel(age) {
    if (age < STAR_HOLD) { var a = clamp(age / STAR_ATTACK, 0, 1); return a * a * (3 - 2 * a); }
    var db = -60 * (age - STAR_HOLD) / STAR_RELEASE;
    return clamp(1 - db / STAR_FLOOR_DB, 0, 1);   // the glow fades as the sound falls toward silence
  }
  var STAR_LIFE = STAR_HOLD - STAR_RELEASE * STAR_FLOOR_DB / 60;   // seconds until the glow is gone
  var WARM = [222, 214, 200];   // highlights: a warm off-white, never pure white
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function ease(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function hash(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  function num(v, d) { return typeof v === 'number' && isFinite(v) ? v : d; }
  function mix(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }
  function rgba(c, a) { return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + clamp(a, 0, 1).toFixed(3) + ')'; }

  function hsl(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    function f(n) { var k = (n + h * 12) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }
    return [f(0) * 255, f(8) * 255, f(4) * 255];
  }

  var PITCH = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function pcOfName(name) {
    if (typeof name !== 'string' || !name.length) return 0;
    var pc = PITCH[name.charAt(0).toUpperCase()];
    if (pc === undefined) return 0;
    var acc = name.charAt(1);
    if (acc === '♯' || acc === '#') pc += 1;
    if (acc === '♭' || acc === 'b') pc -= 1;
    return (pc + 12) % 12;
  }
  // Circle of fifths, the same order as the Camelot wheel: neighbouring keys get neighbouring colours.
  function fifths(pc) { return ((((pc % 12) + 12) % 12) * 7) % 12; }
  function hueOfPc(pc) { return fifths(pc) * 30; }
  function noteRgb(pc, sat, light) {
    var h = hueOfPc(pc);
    var l = light - 0.09 * Math.max(0, Math.cos((h - 110) * Math.PI / 180));   // yellows and greens read brighter
    return hsl(h, sat, l);
  }

  // Sky by sun elevation: [degrees, zenith, horizon]. Kept deep enough for light text at noon.
  var SKY = [
    [-40, [3, 5, 10], [6, 9, 18]],
    [-18, [5, 8, 18], [10, 16, 34]],
    [-12, [8, 12, 28], [20, 28, 58]],
    [-6, [13, 20, 46], [56, 48, 86]],
    [-2, [21, 32, 66], [124, 78, 88]],
    [2, [28, 46, 86], [150, 98, 80]],
    [8, [27, 56, 102], [96, 110, 130]],
    [20, [22, 62, 112], [58, 104, 142]],
    [55, [15, 56, 110], [40, 98, 148]]
  ];
  function skyAt(elev) {
    if (elev <= SKY[0][0]) return [SKY[0][1], SKY[0][2]];
    for (var i = 1; i < SKY.length; ++i) {
      if (elev <= SKY[i][0]) {
        var t = (elev - SKY[i - 1][0]) / (SKY[i][0] - SKY[i - 1][0]);
        return [mix(SKY[i - 1][1], SKY[i][1], t), mix(SKY[i - 1][2], SKY[i][2], t)];
      }
    }
    return [SKY[SKY.length - 1][1], SKY[SKY.length - 1][2]];
  }

  function create(canvas, source, options) {
    var ctx = canvas.getContext('2d');
    var opts = { horizon: 0.6 };
    function setOptions(o) { if (o) for (var k in o) if (typeof o[k] === 'number' && isFinite(o[k])) opts[k] = o[k]; }
    setOptions(options);
    function src() { return source || window.weatherMachine || null; }

    var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    var interval = reduce ? 250 : 1000 / 30 - 2;
    var speed = reduce ? 0.25 : 1;

    var W = 0, H = 0, dpr = 1, scale = 1, lineScale = 1;
    function resize() {
      var w = canvas.clientWidth || 390, h = canvas.clientHeight || 844;
      // A pixel budget keeps the cost flat on big windows: the picture is soft, so it scales up well.
      dpr = Math.max(0.5, Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(650000 / (w * h))));
      if (w === W && h === H && canvas.width === Math.round(w * dpr)) return;
      W = w; H = h;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      scale = clamp(Math.min(W, H) / 390, 1, 2.2);
      lineScale = Math.min(scale, 1.5);
    }

    // Slow values: targets from the snapshot, eased every frame.
    var KEYS = ['sun', 'moonEl', 'moonLit', 'cloudLow', 'cloudMid', 'cloudHigh', 'fog', 'rain', 'wind', 'gust', 'windX',
      'starField', 'kp', 'wave', 'tide', 'valence', 'tension', 'wonder', 'modePos', 'night', 'arp', 'melody', 'density',
      'noiseLevel', 'noiseIntensity', 'woosh', 'wooshRate', 'tone', 'pan', 'decay', 'attack', 'swell', 'shimmer', 'hourLocal'];
    var T = {}, P = null;
    var keyPc = 0, dronePc = 0, moonPhase = 0, chordOpen = false, chordMinor = false, chordWide = false;
    var voices = {};            // midi → { midi, level, target, order, audio }
    var pings = [], lastEvent = -1, firstRead = true;
    var buf = null;

    function read(s) {
      var inp = s.inputs || {}, drv = s.driven || {}, sky = s.sky || {}, mood = s.mood || {}, key = s.key || {}, time = s.time || {};
      function iv(id, d) { var r = inp[id]; return r ? num(r.value, d) : d; }
      function dv(id, d) { var r = drv[id]; return r ? num(r.value, d) : d; }
      T.sun = num(sky.sunElevation, iv('sun', -20));
      T.moonEl = num(sky.moonElevation, iv('moon_elevation', -20));
      T.moonLit = num(sky.moonIllumination, iv('moon', 0.5));
      T.cloudLow = iv('cloud_low', 0) / 100; T.cloudMid = iv('cloud_mid', 0) / 100; T.cloudHigh = iv('cloud_high', 0) / 100;
      T.fog = iv('fog', 0) / 100;
      T.rain = Math.max(iv('precip', 0), iv('rain_rate', 0));
      T.wind = iv('wind', 2); T.gust = iv('gust', 3);
      T.windX = -Math.sin(iv('wind_dir', 270) * Math.PI / 180);      // wind from the west moves left to right
      T.starField = num(sky.starField, 0);
      T.kp = iv('kp', 0); T.wave = iv('wave_height', 0.4); T.tide = iv('tide', 0);
      T.valence = num(mood.valence, 0.5); T.tension = num(mood.tension, 0.2); T.wonder = num(mood.wonder, 0.15);
      T.modePos = num(key.modePosition, 3) > 0 ? num(key.modePosition, 3) : 3;
      T.night = dv('mix_night', 0);
      T.arp = dv('ar_presence', 0); T.melody = dv('ml_presence', 0); T.density = dv('ml_density', 0.3);
      T.noiseLevel = clamp((dv('nb_level', -30) + 60) / 54, 0, 1);
      T.noiseIntensity = dv('nb_intensity', 0.3); T.woosh = dv('nb_woosh', 0.4); T.wooshRate = dv('nb_rate', 0.1);
      T.tone = clamp(Math.log(Math.max(150, dv('nb_tone', 600)) / 150) / Math.log(20), 0, 1);
      T.pan = dv('nb_pan', 0);
      T.decay = dv('rv_decay', 16); T.attack = dv('vo_attack', 8); T.swell = dv('vo_swell', 1.5); T.shimmer = dv('vo_shimmer_on', 0);
      var day = num(time.dayOfYear, 1), offset = day > 88 && day < 299 ? 2 : 1;   // Bergen: UTC+2 in summer
      T.hourLocal = (num(time.hourUtc, 12) + offset) % 24;
      keyPc = pcOfName(key.root || sky.keyRoot);
      dronePc = pcOfName(sky.droneRoot || key.root);
      moonPhase = num(sky.moonPhase, 90);

      var playing = s.playing || {}, chord = playing.chord, notes = playing.notes || [];
      var label = chord ? (chord.kind || '') + ' ' + (chord.name || '') : '';
      if (chord) {
        chordOpen = /sus|4ths|quartal|fifth/i.test(label);
        chordMinor = /minor/i.test(label);
        chordWide = /7|9|11|13/.test(chord.kind || '');
      }
      var on = src() && src().playing ? !!src().playing() : true;
      var sounding = {};
      if (on && chord) for (var i = 0; i < notes.length; ++i) sounding[notes[i].midi] = i;
      for (var m in sounding) {
        if (!voices[m]) voices[m] = { midi: Number(m), level: 0, target: 0, order: sounding[m], audio: 0, wait: sounding[m] * 0.9 };
        voices[m].target = 1; voices[m].order = sounding[m];
      }
      for (var k in voices) if (!(k in sounding)) { voices[k].target = 0; voices[k].wait = 0; }

      var ev = s.events || [];
      if (firstRead) { for (var e = 0; e < ev.length; ++e) lastEvent = Math.max(lastEvent, num(ev[e].time, 0)); firstRead = false; }
      for (var j = 0; j < ev.length; ++j) {
        var x = ev[j];
        if (num(x.time, 0) <= lastEvent) continue;
        lastEvent = num(x.time, 0);
        if (x.type === 'star') pings.push({ x: 0.08 + 0.84 * hash(num(x.hr, 1)), y: clamp(num(x.elevation, 40000) / 90000, 0.05, 0.95), pc: num(x.note, 72) % 12, born: t });
      }
      if (pings.length > 12) pings.splice(0, pings.length - 12);
    }

    function settle(dt) {
      if (!P) { P = {}; for (var i = 0; i < KEYS.length; ++i) P[KEYS[i]] = num(T[KEYS[i]], 0); return; }
      var a = 1 - Math.exp(-dt / 2.5);
      for (var j = 0; j < KEYS.length; ++j) {
        var k = KEYS[j], target = num(T[k], P[k]);
        if (k === 'hourLocal' && Math.abs(target - P[k]) > 12) P[k] = target;      // midnight wrap
        else P[k] += (target - P[k]) * a;
      }
    }

    // Fixed fields, made once.
    var stars = [], streaks = [], drops = [], veils = [];
    for (var i = 0; i < 170; ++i) stars.push({ x: hash(i * 3 + 1), y: hash(i * 3 + 2), mag: hash(i * 3 + 3), ph: hash(i * 7 + 5) * TAU });
    for (var q = 0; q < 150; ++q) streaks.push({ x: hash(q * 5 + 11), r: hash(q * 5 + 12) * 2 - 1, len: 0.5 + hash(q * 5 + 13), sp: 0.6 + 0.8 * hash(q * 5 + 14), rank: hash(q * 5 + 15) });
    for (var d = 0; d < 220; ++d) drops.push({ x: hash(d * 9 + 21), y: hash(d * 9 + 22), sp: 0.7 + 0.6 * hash(d * 9 + 23) });
    for (var c = 0; c < 12; ++c) veils.push({ layer: c % 3, x: hash(c * 4 + 31), y: hash(c * 4 + 32), size: 0.7 + 0.6 * hash(c * 4 + 33) });

    var t = 0, last = 0, raf = 0, frames = 0;
    var mel = { trail: [], y: 0.4, target: 0.4, step: -1, alpha: 0 };
    var energy = 0, chordLevel = 0;

    function glow(x, y, r, col, a, ring) {
      if (a <= 0.004 || r <= 1) return;
      var g = ctx.createRadialGradient(x, y, 0, x, y, r);
      if (ring) {
        g.addColorStop(0, rgba(col, a * 0.2)); g.addColorStop(0.4, rgba(col, a * 0.14)); g.addColorStop(0.6, rgba(col, a * 0.85));
        g.addColorStop(0.8, rgba(col, a * 0.22)); g.addColorStop(1, rgba(col, 0));
      } else {
        g.addColorStop(0, rgba(col, a)); g.addColorStop(0.35, rgba(col, a * 0.42)); g.addColorStop(1, rgba(col, 0));
      }
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }

    function skyX(hourAngle) { return clamp(0.5 + hourAngle / 18, 0.08, 0.92) * W; }
    function wrapHours(h) { return ((h + 12) % 24 + 24) % 24 - 12; }
    function elevY(elev, hz) { return hz - (elev / 60) * (hz - H * 0.08); }

    function moon(x, y, r, phase, a) {
      var p = ((phase % 360) + 360) % 360, waxing = p <= 180, k = Math.cos(p * Math.PI / 180);
      var viaRight = waxing ? k > 0 : k < 0;
      ctx.fillStyle = rgba([40, 46, 60], a * 0.55);
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      ctx.fillStyle = rgba([196, 190, 176], a * 0.85);
      ctx.beginPath();
      ctx.arc(x, y, r, -Math.PI / 2, Math.PI / 2, !waxing);
      if (viaRight) ctx.ellipse(x, y, Math.max(0.01, r * Math.abs(k)), r, 0, Math.PI / 2, -Math.PI / 2, true);
      else ctx.ellipse(x, y, Math.max(0.01, r * Math.abs(k)), r, 0, Math.PI / 2, Math.PI * 1.5, false);
      ctx.closePath(); ctx.fill();
    }

    function draw(dt) {
      var hz = H * clamp(opts.horizon, 0.3, 0.9) - P.tide * 6;
      var cover = clamp(P.cloudLow * 0.5 + P.cloudMid * 0.3 + P.cloudHigh * 0.2 + P.fog * 0.3, 0, 1);
      var dayness = ease((P.sun + 6) / 14);
      var dark = ease((-4 - P.sun) / 8);                                   // 0 by day, 1 once the sun is 12° down
      var keyCol = noteRgb(keyPc, 0.55, 0.32);

      // Voices ease in and out; reverb decay sets how long a glow lingers.
      var attackTau = clamp(P.attack / 4, 1.2, 5), releaseTau = clamp(P.decay / 6, 2, 7);
      var active = [], sum = 0;
      for (var m in voices) {
        var v = voices[m];
        if (v.wait > 0 && v.target > 0) { v.wait -= dt; }
        else v.level += (v.target - v.level) * (1 - Math.exp(-dt / (v.target > v.level ? attackTau : releaseTau)));
        if (v.level < 0.004 && v.target === 0) { delete voices[m]; continue; }
        active.push(v); sum += v.level;
      }
      active.sort(function (a, b) { return a.midi - b.midi; });
      chordLevel += (clamp(sum / 3, 0, 1) - chordLevel) * (1 - Math.exp(-dt / 2));

      // Sound, gently: the level at each note's frequency.
      var an = src() && src().analyser ? src().analyser() : null;
      if (an && frames % 2 === 0) {
        var bins = an.frequencyBinCount || 1024;
        if (!buf || buf.length !== bins) buf = new Uint8Array(bins);
        an.getByteFrequencyData(buf);
        var rate = (an.context && an.context.sampleRate) || an.sampleRate || 48000, fft = an.fftSize || bins * 2, total = 0;
        for (var b = 2; b < 160 && b < bins; ++b) total += buf[b];
        energy += (clamp(total / (158 * 140), 0, 1) - energy) * 0.15;
        for (var n = 0; n < active.length; ++n) {
          var bin = Math.round(440 * Math.pow(2, (active[n].midi - 69) / 12) * fft / rate);
          active[n].audio += ((bin < bins ? buf[bin] / 255 : 0) - active[n].audio) * 0.2;
        }
      }

      // Sky and sea.
      var sky = skyAt(P.sun), top = sky[0], low = sky[1];
      var grey = mix([14, 16, 22], [78, 86, 96], dayness);
      top = mix(top, grey, cover * 0.7); low = mix(low, grey, cover * 0.75);
      top = mix(top, keyCol, 0.16); low = mix(low, keyCol, 0.1);
      var bright = (0.84 + 0.055 * (P.modePos - 1)) * (0.94 + 0.06 * chordLevel);
      top = [top[0] * bright, top[1] * bright, top[2] * bright]; low = [low[0] * bright, low[1] * bright, low[2] * bright];
      var g = ctx.createLinearGradient(0, 0, 0, H);
      var hzStop = clamp(hz / H, 0.05, 0.95);
      g.addColorStop(0, rgba(top, 1)); g.addColorStop(hzStop, rgba(low, 1));
      g.addColorStop(Math.min(1, hzStop + 0.012), rgba(mix(low, [3, 5, 10], 0.55), 1)); g.addColorStop(1, rgba(mix(low, [3, 5, 10], 0.9), 1));
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

      // Stars.
      var starAlpha = dark * (1 - cover * 0.92);
      if (starAlpha > 0.01) {
        var share = clamp(P.starField * 2.2 + 0.12, 0, 1);
        for (var s = 0; s < stars.length; ++s) {
          var st = stars[s];
          if (st.mag > share) continue;
          var tw = 0.72 + 0.28 * Math.sin(t * (0.25 + st.mag * 0.5) + st.ph);
          var sa = starAlpha * tw * (0.35 + 0.65 * (1 - st.mag / Math.max(share, 0.01)));
          var sz = (st.mag < 0.08 ? 1.6 : 1) * scale;
          ctx.fillStyle = rgba([206, 208, 222], sa);
          ctx.fillRect(st.x * W, st.y * hz * 0.98, sz, sz);
        }
      }
      ctx.globalCompositeOperation = 'lighter';
      for (var p = pings.length - 1; p >= 0; --p) {
        var pg = pings[p], secs = t - pg.born;
        if (secs >= STAR_LIFE) { pings.splice(p, 1); continue; }
        var lvl = starLevel(secs), grow = ease(secs / STAR_LIFE);
        var px = pg.x * W, py = hz * (1 - pg.y) * 0.96 + H * 0.03, pc = noteRgb(pg.pc, 0.6, 0.74);
        glow(px, py, (8 + 60 * grow) * scale, pc, 0.5 * lvl * Math.max(starAlpha, 0.25), true);
        glow(px, py, 6 * scale, WARM, 0.9 * lvl);
      }

      // Sun and moon.
      var sunHour = wrapHours(P.hourLocal - 12.6);
      var sunX = skyX(sunHour), sunY = elevY(P.sun, hz);
      var twilight = ease((P.sun + 14) / 12) * ease((14 - P.sun) / 12) * (1 - cover * 0.7);
      if (twilight > 0.01) {
        ctx.save(); ctx.translate(sunX, hz); ctx.scale(2.2, 1);
        glow(0, 0, Math.min(W, H) * 0.55, mix([255, 128, 92], [255, 196, 120], ease((P.sun + 4) / 12)), 0.34 * twilight);
        ctx.restore();
      }
      if (P.sun > -1.5) {
        var sunA = ease((P.sun + 1.5) / 3) * (1 - cover * 0.75);
        glow(sunX, sunY, Math.min(W, H) * 0.5, [255, 214, 150], 0.3 * sunA);
        glow(sunX, sunY, 26 * scale, [236, 214, 176], 0.8 * sunA);
      }
      if (P.moonEl > -2) {
        var moonX = skyX(wrapHours(sunHour - moonPhase / 15)), moonY = elevY(P.moonEl, hz);
        var moonA = ease((P.moonEl + 2) / 4) * (1 - cover * 0.8) * (0.35 + 0.65 * dark);
        glow(moonX, moonY, Math.min(W, H) * 0.3, [190, 204, 232], 0.2 * moonA * P.moonLit);
        ctx.globalCompositeOperation = 'source-over';
        moon(moonX, moonY, 11 * scale, moonPhase, moonA);
        ctx.globalCompositeOperation = 'lighter';
      }

      // Aurora.
      var aurora = clamp((P.kp - 2) / 3, 0, 1) * dark * (1 - cover);
      if (aurora > 0.02) {
        var stepX = Math.max(8, W / 60);
        for (var r = 0; r < 2; ++r) {
          for (var ax = 0; ax < W; ax += stepX) {
            var u = ax / W;
            var base = hz * (0.2 + 0.13 * r) + Math.sin(u * 5 + t * 0.07 + r * 2) * hz * 0.07 + Math.sin(u * 13 - t * 0.05) * hz * 0.02;
            var tall = hz * (0.22 + 0.1 * Math.sin(u * 9 + t * 0.11 + r));
            var fl = 0.55 + 0.45 * Math.sin(u * 21 + t * 0.4 + r * 3);
            var ag = ctx.createLinearGradient(0, base - tall, 0, base + tall * 0.25);
            var acol = r ? [150, 110, 230] : [90, 240, 170];
            ag.addColorStop(0, rgba(acol, 0)); ag.addColorStop(0.75, rgba(acol, 0.36 * aurora * fl)); ag.addColorStop(1, rgba(acol, 0));
            ctx.fillStyle = ag; ctx.fillRect(ax, base - tall, stepX + 1, tall * 1.25);
          }
        }
      }

      // Cloud veils and fog.
      ctx.globalCompositeOperation = 'source-over';
      var cloudCol = mix(mix([34, 40, 54], [150, 160, 172], dayness), keyCol, 0.08);
      var covers = [P.cloudHigh, P.cloudMid, P.cloudLow], bandY = [0.14, 0.34, 0.6];
      for (var ci = 0; ci < veils.length; ++ci) {
        var ve = veils[ci], ca = covers[ve.layer] * 0.3;
        if (ca < 0.02) continue;
        var cx = ((ve.x + t * P.windX * (0.002 + P.wind * 0.0006) * (1 + ve.layer * 0.5)) % 1 + 1) % 1;
        var cr = Math.min(W, H) * 0.34 * ve.size;
        ctx.save(); ctx.translate(cx * (W + cr * 4) - cr * 2, hz * (bandY[ve.layer] + (ve.y - 0.5) * 0.14)); ctx.scale(2.4, 1);
        glow(0, 0, cr, cloudCol, ca);
        ctx.restore();
      }
      if (P.fog > 0.02) {
        var fg = ctx.createLinearGradient(0, 0, 0, H), fc = mix([120, 126, 134], [190, 194, 198], dayness);
        fg.addColorStop(0, rgba(fc, P.fog * 0.16)); fg.addColorStop(hzStop, rgba(fc, P.fog * 0.42)); fg.addColorStop(1, rgba(fc, P.fog * 0.2));
        ctx.fillStyle = fg; ctx.fillRect(0, 0, W, H);
      }

      // Sea: a few slow lines, taller with the waves.
      ctx.lineWidth = 1;
      for (var wl = 0; wl < 5; ++wl) {
        var wy = hz + (H - hz) * (0.08 + wl * 0.19), amp = (1 + P.wave * 2.2) * scale * (1 + wl * 0.3);
        ctx.strokeStyle = rgba([220, 228, 240], 0.07 - wl * 0.008);
        ctx.beginPath();
        for (var wx = 0; wx <= W; wx += 12) {
          var yy = wy + Math.sin(wx * 0.012 / scale + t * (0.22 + wl * 0.05) + wl * 1.7) * amp;
          if (wx === 0) ctx.moveTo(wx, yy); else ctx.lineTo(wx, yy);
        }
        ctx.stroke();
      }

      // Chord: one glow per note, the drone under them, the key over the whole window.
      ctx.globalCompositeOperation = 'lighter';
      var sat = clamp(0.5 + 0.35 * P.valence + (chordMinor ? 0.08 : 0), 0, 0.95);
      var light = 0.6 + (chordMinor ? -0.06 : 0.02);
      var radius = Math.min(W, H) * (W < 600 ? 0.44 : 0.3);
      var dim = lerp(1, 0.6, dayness) / Math.sqrt(Math.max(1, active.length / 3));
      glow(W * 0.5, hz * 0.6, Math.max(W, H) * 0.8, noteRgb(keyPc, sat, 0.5), 0.08 * chordLevel * dim);
      ctx.save(); ctx.translate(W * 0.5, hz + H * 0.02); ctx.scale(2.4, 1);
      glow(0, 0, Math.min(W, H) * 0.5, noteRgb(dronePc, sat * 0.9, 0.46), 0.14 * chordLevel * dim);
      ctx.restore();
      var pts = [];
      for (var vi = 0; vi < active.length; ++vi) {
        var vo = active[vi], pcN = vo.midi % 12;
        var fx = fifths(pcN) / 11, fy = clamp((vo.midi - 40) / 50, 0, 1);
        var x = W * (0.16 + 0.68 * fx) + Math.sin(t * 0.11 + vo.midi) * W * 0.012 * (1 + 2 * P.tension);
        var y = lerp(hz - H * 0.03, H * 0.13, fy) + Math.cos(t * 0.09 + vo.midi * 1.7) * H * 0.008 * (1 + 2 * P.tension);
        var breath = 1 + (P.swell / 16) * Math.sin(t * 0.5 + vo.midi * 0.9);
        var col = noteRgb(pcN, sat, light);
        var a = vo.level * (0.3 + 0.2 * P.valence) * breath * (0.75 + 0.5 * vo.audio + 0.25 * energy) * dim;
        var rr = radius * lerp(1.25, 0.78, fy) * (0.82 + 0.18 * vo.level);
        glow(x, y, rr, col, a, chordOpen);
        if (chordWide) glow(x, y, rr * 1.5, col, a * 0.22, true);
        glow(x, y, 7 * scale, mix(col, WARM, 0.6), vo.level * 0.9);
        pts.push({ x: x, y: y, col: col, level: vo.level });
      }
      if (P.shimmer > 0.3 && pts.length) {
        var hi = pts[pts.length - 1];
        for (var sh = 0; sh < 14; ++sh) {
          var sp = (t * 0.12 + hash(sh)) % 1, ang = hash(sh + 50) * TAU;
          glow(hi.x + Math.cos(ang) * sp * 70 * scale, hi.y + Math.sin(ang) * sp * 70 * scale - sp * 30 * scale, 3 * scale, WARM, (1 - sp) * 0.5 * P.shimmer * hi.level);
        }
      }

      // Arpeggio: the thread through the notes and the bead that runs along it.
      if (pts.length > 1) {
        ctx.lineWidth = 1;
        ctx.strokeStyle = rgba(WARM, (0.08 + 0.3 * P.arp) * chordLevel);
        ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
        for (var li = 1; li < pts.length; ++li) ctx.lineTo(pts[li].x, pts[li].y);
        ctx.stroke();
        if (P.arp > 0.05) {
          var stepLen = lerp(2.4, 0.7, clamp(P.arp, 0, 1)), pos = (t / stepLen) % pts.length;
          var i0 = Math.floor(pos), i1 = (i0 + 1) % pts.length, f = ease((pos - i0) * 1.6);
          var bx = lerp(pts[i0].x, pts[i1].x, f), by = lerp(pts[i0].y, pts[i1].y, f);
          var ba = clamp(0.35 + P.arp, 0, 1) * chordLevel;
          glow(bx, by, 16 * scale, mix(pts[i1].col, WARM, 0.5), 0.8 * ba);
          glow(pts[i0].x, pts[i0].y, (10 + 26 * (pos - i0)) * scale, pts[i0].col, 0.5 * ba * (1 - (pos - i0)), true);
        }
      }

      // Melody: a line drawn across the window.
      var want = active.length ? clamp(P.melody * 1.6, 0, 1) * chordLevel : 0;
      mel.alpha += (want - mel.alpha) * (1 - Math.exp(-dt / 3));
      var noteLen = lerp(7, 2.2, clamp(P.density, 0, 1)), stepNo = Math.floor(t / noteLen);
      if (stepNo !== mel.step && pts.length) {
        mel.step = stepNo;
        var pick = pts[Math.min(pts.length - 1, Math.floor(hash(stepNo * 1.37) * pts.length))];
        mel.target = clamp((pick.y - (hash(stepNo * 2.11) < 0.4 ? H * 0.09 : 0)) / H, 0.06, 0.9);
      }
      mel.y += (mel.target - mel.y) * (1 - Math.exp(-dt / 0.9));
      var mx = ((t / 80) % 1) * W, my = mel.y * H + Math.sin(t * 0.8) * 3 * scale;
      if (frames % 3 === 0) { mel.trail.push({ x: mx, y: my, born: t, a: mel.alpha }); if (mel.trail.length > 240) mel.trail.shift(); }
      var melCol = mix([222, 214, 200], noteRgb(keyPc, 0.7, 0.7), 0.3);
      ctx.lineWidth = 1.4 * scale;
      for (var ti = 1; ti < mel.trail.length; ++ti) {
        var p0 = mel.trail[ti - 1], p1 = mel.trail[ti];
        if (p1.x < p0.x) continue;                                  // the line wraps at the right edge
        var ta = p1.a * (1 - clamp((t - p1.born) / 22, 0, 1)) * 0.55;
        if (ta < 0.01) continue;
        ctx.strokeStyle = rgba(melCol, ta);
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
      }
      glow(mx, my, 14 * scale, melCol, 0.8 * mel.alpha);

      // Noise: wind streaks.
      var count = Math.round(14 + 136 * clamp(P.noiseIntensity, 0, 1));
      var pulse = lerp(1, 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(TAU * P.wooshRate * t)), clamp(P.woosh, 0, 1));
      var streakA = lerp(0.05, 0.42, P.noiseLevel) * pulse;
      var vx = P.windX * (12 + 7 * P.wind) * scale * speed, centre = lerp(0.78, 0.22, P.tone), len = (10 + P.gust * 2.4) * lineScale;
      var panX = 0.5 + 0.4 * P.pan, dirSign = P.windX < 0 ? -1 : 1;
      ctx.lineWidth = 1;
      for (var si = 0; si < count && si < streaks.length; ++si) {
        var sk = streaks[si];
        sk.x = ((sk.x + (vx * sk.sp * dt) / W) % 1 + 1) % 1;
        var sx = sk.x * (W + len * 2) - len, sy = (centre + sk.r * 0.3) * H + Math.sin(t * 0.3 + sk.rank * 9) * 8 * scale;
        var sa2 = streakA * clamp(1 - Math.abs(sk.x - panX) * 0.9, 0.25, 1) * (0.5 + 0.5 * sk.rank);
        ctx.strokeStyle = rgba([200, 206, 218], sa2);
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx - dirSign * len * sk.len, sy + P.gust * 0.05 * sk.r * scale); ctx.stroke();
      }

      // Rain.
      if (P.rain > 0.05) {
        var rc = Math.min(drops.length, Math.round(50 + P.rain * 24)), slant = clamp(P.windX * P.wind / 30, -0.8, 0.8);
        ctx.strokeStyle = rgba([210, 222, 240], 0.12 + 0.012 * Math.min(P.rain, 10));
        ctx.beginPath();
        for (var di = 0; di < rc; ++di) {
          var dr = drops[di];
          dr.y = (dr.y + (300 * dr.sp * dt * speed) / H) % 1;
          dr.x = ((dr.x + (slant * 300 * dr.sp * dt * speed) / W) % 1 + 1) % 1;
          var dx = dr.x * W, dy = dr.y * H;
          ctx.moveTo(dx, dy); ctx.lineTo(dx + slant * 10 * lineScale, dy + 10 * lineScale);
        }
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    function frame(now) {
      raf = requestAnimationFrame(frame);
      if (document.hidden) { last = now; return; }
      if (now - last < interval) return;
      var dt = last ? Math.min(0.25, (now - last) / 1000) : 1 / 30;
      last = now;
      resize();
      if (W < 2 || H < 2) return;
      t += dt; ++frames;
      var s = src() && src().snapshot ? src().snapshot() : null;
      if (s) read(s);
      else { T.sun = num(T.sun, -20); for (var k in voices) voices[k].target = 0; }
      settle(dt);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(dt);
    }

    // Defaults for the time before the first snapshot: a quiet night.
    T = { sun: -20, moonEl: -10, moonLit: 0.5, cloudLow: 0.1, cloudMid: 0.05, cloudHigh: 0.1, fog: 0, rain: 0, wind: 2, gust: 3, windX: 1,
      starField: 0.2, kp: 0, wave: 0.4, tide: 0, valence: 0.5, tension: 0.2, wonder: 0.15, modePos: 3, night: 1, arp: 0, melody: 0, density: 0.3,
      noiseLevel: 0.4, noiseIntensity: 0.25, woosh: 0.4, wooshRate: 0.1, tone: 0.45, pan: 0, decay: 16, attack: 8, swell: 1.5, shimmer: 0, hourLocal: 23 };
    raf = requestAnimationFrame(frame);

    return {
      setOptions: setOptions,
      destroy: function () { cancelAnimationFrame(raf); }
    };
  }

  window.WMVisual = { create: create, hueOfPitchClass: hueOfPc, pitchClassOfName: pcOfName };
})();
