/* Weather Machine visualizer. Plain script, no dependencies, Canvas 2D, about 30 frames a second.
 *
 *   const v = WMVisual.create(canvas, source, options);   // source defaults to window.weatherMachine
 *   v.setOptions({ shape: 'wheel', horizon: 0.78, focusY: 0.38, wheel: 0.33 });  v.destroy();
 *
 * source: { snapshot(), analyser(), playing() } (the player API from HANDOVER.md).
 *
 * Made for listening in the dark: nothing is drawn in white. The brightest tone is a warm sand, and every
 * value eases over seconds. Where a scene cannot move to the next one (another sample, a jump in time, the
 * page coming back from the background, another chord shape) the old picture dissolves into the new over 5 s.
 *
 * Every one of the 32 inputs moves something:
 *   sun, sun_peak            the sun on its dotted path for today
 *   moon_elevation, moon_peak, moon_phase, moon      the moon on its path, its phase, its glow
 *   day                      the star field turns with the day of the year and the hour
 *   lux                      exposure of the whole sky            uv           slow rays around the sun
 *   temperature              warm or cold tint                    dew_point    mist on the horizon as it nears the temperature
 *   humidity                 wider glows, a halo round sun and moon
 *   pressure, pressure_trend isobars: wide apart when high, tight when low; they spread while it rises, close in while it falls
 *   cloud_high, cloud_mid, cloud_low   three veils              cloud_ahead  a bank waiting on the side the wind comes from
 *   fog                      fog wash                              thunder      slow swells of light inside the cloud (never a flash)
 *   precip                   rain strokes                          rain_rate    rings where drops land on the sea
 *   wind, wind_dir, gust     streaks: speed, direction, length and surges
 *   wave_height, swell_period, sea_temp, tide       the sea lines, their length and pace, the sea's colour, the waterline
 *   kp                       aurora                                air_quality  haze and motes
 *   traffic                  small warm lights along the far shore
 *
 * options.sleep (0..1) takes the whole picture down to a thin ring and one soft light, for Sleep mode.
 *
 * And 28 of the 46 sound settings (WMVisual.draws.settings), through the chord figure, the arpeggio bead, the
 * melody line, the noise streaks and the glow times. The chord is one light per note, hue from the circle of
 * fifths. options.shape picks the form: wheel (the figure the notes make on the circle of fifths, with the
 * bars of the pattern as a ring around it), orbs, ribbons, ripples or pillars.
 */
(function () {
  'use strict';

  var TAU = Math.PI * 2;
  var SOFT = [222, 210, 188];                       // warm sand: the brightest tone in the picture
  var GROUND = [7, 10, 20];
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function ease(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function hash(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  function num(v, d) { return typeof v === 'number' && isFinite(v) ? v : d; }
  function mix(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }
  function rgba(c, a) { return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + clamp(a, 0, 1).toFixed(3) + ')'; }
  // Bergen's offset from UTC in hours at ms (the piece's time), from the time zone database.
  function osloOffset(ms, day) {
    try {
      var at = new Date(typeof ms === 'number' && isFinite(ms) ? ms : Date.now());
      var parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Oslo', hour: 'numeric', hourCycle: 'h23' }).formatToParts(at);
      var h = Number(parts.filter(function (p) { return p.type === 'hour'; })[0].value);
      return ((h - at.getUTCHours()) % 24 + 24) % 24;
    } catch (e) { return day > 88 && day < 299 ? 2 : 1; }
  }
  // A star note's envelope in the engine (engine/Engine.cpp, star voices): a 5 s attack (smoothstep), held
  // until 7 s, then a 12 s release. The glow follows it, so a star fades with its sound (gone at -48 dB).
  var STAR_ATTACK = 5, STAR_HOLD = 7, STAR_RELEASE = 12, STAR_FLOOR_DB = -48;
  var STAR_LIFE = STAR_HOLD - STAR_RELEASE * STAR_FLOOR_DB / 60;
  function starLevel(age) {
    if (age < STAR_HOLD) { var a = clamp(age / STAR_ATTACK, 0, 1); return a * a * (3 - 2 * a); }
    return clamp(1 - (-60 * (age - STAR_HOLD) / STAR_RELEASE) / STAR_FLOOR_DB, 0, 1);
  }
  function wrapHours(h) { return ((h + 12) % 24 + 24) % 24 - 12; }

  function hsl(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    function f(n) { var k = (n + h * 12) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }
    return [f(0) * 255, f(8) * 255, f(4) * 255];
  }

  var WHEEL = ['C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯', 'A♭', 'E♭', 'B♭', 'F'];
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
  // The wheel's chord figure: FIG_N points spaced evenly along the closed outline through the corners,
  // starting at the first (one corner gives n copies of it; two give the segment there and back).
  var FIG_N = 96;
  function resampleOutline(c, n) {
    var out = [], m = c.length, len = [], total = 0, k;
    if (m < 2) { for (k = 0; k < n; ++k) out.push({ x: c[0].x, y: c[0].y }); return out; }
    for (k = 0; k < m; ++k) { var d = Math.hypot(c[(k + 1) % m].x - c[k].x, c[(k + 1) % m].y - c[k].y); len.push(d); total += d; }
    if (total < 1e-6) { for (k = 0; k < n; ++k) out.push({ x: c[0].x, y: c[0].y }); return out; }
    var e = 0, e0 = 0;
    for (k = 0; k < n; ++k) {
      var s = total * k / n;
      while (e < m - 1 && s > e0 + len[e]) { e0 += len[e]; e += 1; }
      var a = c[e], b = c[(e + 1) % m], f = len[e] > 1e-9 ? clamp((s - e0) / len[e], 0, 1) : 0;
      out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
    }
    return out;
  }
  // The turn of `to` (in samples) closest to `from`, so a morph slides the outline the short way.
  function bestShift(from, to) {
    var n = Math.min(from.length, to.length), best = 0, bestCost = Infinity;
    for (var s = 0; s < n; ++s) {
      var cost = 0;
      for (var k = 0; k < n && cost < bestCost; ++k) { var dx = from[k].x - to[(k + s) % n].x, dy = from[k].y - to[(k + s) % n].y; cost += dx * dx + dy * dy; }
      if (cost < bestCost) { bestCost = cost; best = s; }
    }
    return best;
  }
  function noteRgb(pc, sat, light) {
    var h = hueOfPc(pc);
    return hsl(h, sat, light - 0.09 * Math.max(0, Math.cos((h - 110) * Math.PI / 180)));   // yellows and greens read brighter
  }

  // Sky by sun elevation: [degrees, zenith, horizon]. Kept deep at noon too.
  var SKY = [
    [-40, [3, 5, 10], [6, 9, 18]], [-18, [5, 8, 18], [10, 16, 34]], [-12, [8, 12, 28], [20, 28, 58]],
    [-6, [13, 20, 46], [56, 48, 86]], [-2, [21, 32, 66], [118, 76, 86]], [2, [28, 46, 86], [140, 94, 78]],
    [8, [27, 56, 102], [92, 106, 126]], [20, [22, 62, 112], [56, 100, 138]], [55, [15, 56, 110], [40, 96, 144]]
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
  // A day's path at Bergen's latitude, from the day's peak alone: elevation swings 29.6 degrees either side.
  var SWING = 29.6;
  function arcElev(h, peak) { return peak - SWING + SWING * Math.cos(h * Math.PI / 12); }
  function hourOnArc(elev, peak, sign) { return sign * Math.acos(clamp((elev - (peak - SWING)) / SWING, -1, 1)) * 12 / Math.PI; }

  var DRAWS = {
    inputs: ['temperature', 'dew_point', 'humidity', 'pressure', 'pressure_trend', 'cloud_low', 'cloud_mid', 'cloud_high', 'cloud_ahead', 'fog',
      'precip', 'rain_rate', 'thunder', 'wind', 'gust', 'wind_dir', 'lux', 'uv', 'wave_height', 'swell_period', 'sea_temp', 'tide', 'kp',
      'air_quality', 'traffic', 'sun', 'moon', 'moon_elevation', 'day', 'sun_peak', 'moon_phase', 'moon_peak'],
    settings: ['mix_night', 'vo_stagger', 'vo_attack', 'vo_cutoff', 'vo_drift', 'vo_swell', 'vo_shimmer_on', 'hm_root', 'hm_mode', 'hm_voices',
      'hm_valence', 'hm_tension', 'hm_nostalgia', 'hm_wonder', 'ph_depth', 'ph_swell', 'ar_presence', 'ml_presence', 'ml_density', 'nb_level',
      'nb_intensity', 'nb_woosh', 'nb_rate', 'nb_tone', 'nb_pan', 'rv_decay', 'rv_wet', 'sk_drone']
  };

  function create(canvas, source, options) {
    var ctx = canvas.getContext('2d');
    var ghost = document.createElement('canvas'), ghostCtx = ghost.getContext('2d');
    // horizon: 0..1 down the window. shape: 'wheel' | 'orbs' | 'ribbons' | 'ripples' | 'pillars'.
    // focusX, focusY, wheel: centre and radius of the circle of fifths (focusY 0 = middle of the sky; wheel is a
    // share of the shorter of window width and sky height). font: for the wheel's note names.
    // sleep: 0..1, how far the picture has gone down for the night (1 = almost black: a thin ring and one soft light).
    var opts = { horizon: 0.6, shape: 'wheel', focusX: 0.5, focusY: 0, wheel: 0.33, sleep: 0, font: 'ui-monospace, Menlo, monospace' };
    var wantCut = false, frames = 0;
    var wake = null, WAKE_MS = 2600;
    function setOptions(o) {
      if (!o) return;
      for (var k in o) {
        if (!((typeof o[k] === 'number' && isFinite(o[k])) || (typeof o[k] === 'string' && o[k]))) continue;
        if (k === 'shape' && o[k] !== opts.shape && frames > 0) wantCut = true;
        // Sleep off (a big step down): ease the picture back over WAKE_MS on a smoothstep, so it starts
        // gently and moves evenly even if a phone drops frames (Eirik, 2026-11-29: the exit was choppy).
        if (k === 'sleep' && place && o[k] < place.s - 0.2) wake = { from: place.s, at: performance.now() };
        if (k === 'sleep' && o[k] > opts.sleep) wake = null;
        opts[k] = o[k];
      }
    }
    setOptions(options);
    function src() { return source || window.weatherMachine || null; }

    var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    var interval = reduce ? 250 : 1000 / 30 - 2;
    var speed = reduce ? 0.25 : 1;

    var W = 0, H = 0, dpr = 1, scale = 1, lineScale = 1;
    function resize() {
      var w = canvas.clientWidth || 390, h = canvas.clientHeight || 844;
      // A pixel budget keeps the cost flat on big windows: the picture is soft, so it scales up well.
      var ratio = Math.max(0.5, Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(650000 / (w * h))));
      if (w === W && h === H && ratio === dpr) return;
      W = w; H = h; dpr = ratio;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      scale = clamp(Math.min(W, H) / 390, 1, 2.2);
      lineScale = Math.min(scale, 1.5);
    }

    // Slow values: targets from the snapshot, eased every frame.
    var T = { sun: -20, sunPeak: 20, moonEl: -10, moonPeak: 20, moonLit: 0.5, day: 1, hourLocal: 23, lux: 0.2, uv: 0, temp: 8, spread: 4, humidity: 0.7,
      pressure: 1013, trend: 0, cloudLow: 0.1, cloudMid: 0.05, cloudHigh: 0.1, cloudAhead: 0.1, fog: 0, thunder: 0, rain: 0, radar: 0, wind: 2, gust: 3,
      windX: 1, wave: 0.4, swell: 8, seaTemp: 8, tide: 0, kp: 0, air: 1, traffic: 0, starField: 0.2, valence: 0.5, tension: 0.2, nostalgia: 0.3,
      wonder: 0.15, modePos: 3, night: 1, stagger: 1, attack: 8, cutoff: 0.5, drift: 0.3, swellDb: 1.5, shimmer: 0, depth: 0.5, breath: 12, arp: 0,
      melody: 0, density: 0.3, noiseLevel: 0.4, noiseIntensity: 0.25, woosh: 0.4, wooshRate: 0.1, tone: 0.45, pan: 0, decay: 16, wet: 0.4 };
    var KEYS = Object.keys(T), P = null;
    var keyPc = 0, dronePc = 0, moonPhase = 0, chordOpen = false, chordMinor = false, chordWide = false;
    var keySm = null, droneSm = null;
    var voices = {};            // midi → { midi, level, target, order, audio, wait, open }
    var bars = [], barPos = -1, barLv = [];
    var pings = [], lastEvent = -1, firstRead = true, buf = null;
    var hadSnap = false, prevSample = null, prevHour = 0, prevSun = 0;

    function read(s) {
      var inp = s.inputs || {}, drv = s.driven || {}, sky = s.sky || {}, mood = s.mood || {}, key = s.key || {}, time = s.time || {};
      function iv(id, d) { var r = inp[id]; return r ? num(r.value, d) : d; }
      function is(id, d) { var r = inp[id]; return r ? clamp(num(r.share, d), 0, 1) : d; }
      function dv(id, d) { var r = drv[id]; return r ? num(r.value, d) : d; }
      function ds(id, d) { var r = drv[id]; return r && r.max > r.min ? clamp((num(r.value, r.min) - r.min) / (r.max - r.min), 0, 1) : d; }
      T.sun = num(sky.sunElevation, iv('sun', -20)); T.sunPeak = num(sky.sunPeakToday, iv('sun_peak', 20));
      T.moonEl = num(sky.moonElevation, iv('moon_elevation', -20)); T.moonPeak = iv('moon_peak', 20);
      T.moonLit = num(sky.moonIllumination, iv('moon', 0.5));
      T.day = num(time.dayOfYear, iv('day', 1));
      T.hourLocal = (num(time.hourUtc, 12) + osloOffset(time.piece, T.day)) % 24;      // Bergen, summer time from the time zone database
      T.lux = is('lux', 0.2); T.uv = iv('uv', 0);
      T.temp = iv('temperature', 8); T.spread = Math.max(0, T.temp - iv('dew_point', T.temp - 4)); T.humidity = iv('humidity', 70) / 100;
      T.pressure = iv('pressure', 1013); T.trend = iv('pressure_trend', 0);
      T.cloudLow = iv('cloud_low', 0) / 100; T.cloudMid = iv('cloud_mid', 0) / 100; T.cloudHigh = iv('cloud_high', 0) / 100;
      T.cloudAhead = iv('cloud_ahead', 0) / 100; T.fog = iv('fog', 0) / 100; T.thunder = iv('thunder', 0) / 100;
      T.rain = iv('precip', 0); T.radar = iv('rain_rate', 0);
      T.wind = iv('wind', 2); T.gust = iv('gust', 3);
      T.windX = -Math.sin(iv('wind_dir', 270) * Math.PI / 180);      // wind from the west moves left to right
      T.wave = iv('wave_height', 0.4); T.swell = iv('swell_period', 8); T.seaTemp = iv('sea_temp', 8); T.tide = iv('tide', 0);
      T.kp = iv('kp', 0); T.air = iv('air_quality', 1); T.traffic = is('traffic', 0);
      T.starField = num(sky.starField, 0);
      T.valence = num(mood.valence, 0.5); T.tension = num(mood.tension, 0.2); T.nostalgia = num(mood.nostalgia, 0.3); T.wonder = num(mood.wonder, 0.15);
      T.modePos = num(key.modePosition, 3) > 0 ? num(key.modePosition, 3) : 3;
      T.night = dv('mix_night', 0);
      T.stagger = ds('vo_stagger', 0.3); T.attack = dv('vo_attack', 8); T.cutoff = ds('vo_cutoff', 0.5); T.drift = ds('vo_drift', 0.3);
      T.swellDb = dv('vo_swell', 1.5); T.shimmer = dv('vo_shimmer_on', 0);
      T.depth = dv('ph_depth', 0.5); T.breath = clamp(dv('ph_swell', 12), 6, 90);
      T.arp = dv('ar_presence', 0); T.melody = dv('ml_presence', 0); T.density = dv('ml_density', 0.3);
      T.noiseLevel = clamp((dv('nb_level', -30) + 60) / 54, 0, 1);
      T.noiseIntensity = dv('nb_intensity', 0.3); T.woosh = dv('nb_woosh', 0.4); T.wooshRate = dv('nb_rate', 0.1);
      T.tone = clamp(Math.log(Math.max(150, dv('nb_tone', 600)) / 150) / Math.log(20), 0, 1);
      T.pan = dv('nb_pan', 0);
      T.decay = dv('rv_decay', 16); T.wet = dv('rv_wet', 40) / 100;
      keyPc = pcOfName(key.root || sky.keyRoot);
      dronePc = pcOfName(sky.droneRoot || key.root);
      moonPhase = num(sky.moonPhase, iv('moon_phase', 90));

      // A scene the picture cannot move to: dissolve instead.
      var sample = s.sample || '', hourNow = T.day * 24 + num(time.hourUtc, 12);
      if ((!hadSnap || sample !== prevSample || Math.abs(hourNow - prevHour) > 0.4 || Math.abs(T.sun - prevSun) > 4)) wantCut = true;
      hadSnap = true; prevSample = sample; prevHour = hourNow; prevSun = T.sun;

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
        if (!voices[m]) voices[m] = { midi: Number(m), level: 0, target: 0, order: sounding[m], audio: 0, wait: sounding[m] * lerp(0.3, 2, T.stagger), open: chordOpen ? 1 : 0 };
        voices[m].target = 1; voices[m].order = sounding[m];
      }
      for (var k in voices) if (!(k in sounding)) { voices[k].target = 0; voices[k].wait = 0; }

      bars = s.pattern || []; barPos = s.bar ? num(s.bar.position, -1) : -1;

      var ev = s.events || [];
      if (firstRead) { for (var e = 0; e < ev.length; ++e) lastEvent = Math.max(lastEvent, num(ev[e].time, 0)); firstRead = false; }
      for (var j = 0; j < ev.length; ++j) {
        var x = ev[j];
        if (num(x.time, 0) <= lastEvent) continue;
        lastEvent = num(x.time, 0);
        if (x.type === 'star') pings.push({ x: 0.08 + 0.84 * hash(num(x.hr, 1)), y: clamp(num(x.elevation, 40) / 90, 0.05, 0.95), pc: num(x.note, 72) % 12, born: t });
      }
      if (pings.length > 12) pings.splice(0, pings.length - 12);
    }

    function settle(dt) {
      if (!P) { P = {}; for (var i = 0; i < KEYS.length; ++i) P[KEYS[i]] = num(T[KEYS[i]], 0); return; }
      var a = 1 - Math.exp(-dt / 3.5);
      for (var j = 0; j < KEYS.length; ++j) {
        var k = KEYS[j], target = num(T[k], P[k]);
        if (k === 'hourLocal' && Math.abs(target - P[k]) > 12) P[k] = target;      // midnight wrap
        else P[k] += (target - P[k]) * a;
      }
    }
    function easeRgb(cur, target, dt, tau) {
      if (!cur) return target.slice();
      var a = 1 - Math.exp(-dt / tau);
      return [cur[0] + (target[0] - cur[0]) * a, cur[1] + (target[1] - cur[1]) * a, cur[2] + (target[2] - cur[2]) * a];
    }

    // Keep the picture as it is and let it fade over what comes next.
    function cut() {
      wantCut = false;
      if (canvas.width < 2 || canvas.height < 2) return;
      // Asleep the picture is dark: snap to the new scene with no cross-fade. A full-window blit each frame
      // for 5 s (after the phone was locked) made Sleep off stutter on iPhone (Eirik, 2026-11-29).
      if (frames > 1 && place && place.s > 0.9) fade = 0;
      else {
        ghost.width = canvas.width; ghost.height = canvas.height;
        if (frames > 1) ghostCtx.drawImage(canvas, 0, 0);
        else { ghostCtx.fillStyle = rgba(GROUND, 1); ghostCtx.fillRect(0, 0, ghost.width, ghost.height); }
        fade = 1;
      }
      P = null; keySm = null; droneSm = null; barLv = [];
      for (var k in voices) {
        if (voices[k].target > 0) { voices[k].level = 1; voices[k].wait = 0; voices[k].open = chordOpen ? 1 : 0; }
        else delete voices[k];
      }
      mel.trail = []; pings = [];
    }

    // Fixed fields, made once.
    var stars = [], streaks = [], drops = [], veils = [], motes = [];
    for (var i = 0; i < 340; ++i) stars.push({ rad: Math.sqrt(hash(i * 3 + 1)), ang: hash(i * 3 + 2) * TAU, mag: hash(i * 3 + 3), ph: hash(i * 7 + 5) * TAU });
    for (var q = 0; q < 150; ++q) streaks.push({ x: hash(q * 5 + 11), r: hash(q * 5 + 12) * 2 - 1, len: 0.5 + hash(q * 5 + 13), sp: 0.6 + 0.8 * hash(q * 5 + 14), rank: hash(q * 5 + 15) });
    for (var d = 0; d < 220; ++d) drops.push({ x: hash(d * 9 + 21), y: hash(d * 9 + 22), sp: 0.7 + 0.6 * hash(d * 9 + 23) });
    for (var c = 0; c < 12; ++c) veils.push({ layer: c % 3, x: hash(c * 4 + 31), y: hash(c * 4 + 32), size: 0.7 + 0.6 * hash(c * 4 + 33) });
    for (var mo = 0; mo < 30; ++mo) motes.push({ x: hash(mo * 6 + 41), y: hash(mo * 6 + 42), sp: 0.5 + hash(mo * 6 + 43) });

    var t = 0, last = 0, raf = 0, fade = 0;
    var mel = { trail: [], y: 0.4, target: 0.4, step: -1, alpha: 0 };
    var fig = { pts: [], pcs: '', shift: 0 };   // the wheel's chord figure on its spring
    var energy = 0, chordLevel = 0, place = null;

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
    function elevY(elev, hz) { return hz - (elev / 60) * (hz - H * 0.08); }
    function path(peak, hz, alpha, col) {            // the dotted path of the sun or the moon for today
      if (alpha < 0.01) return;
      ctx.fillStyle = rgba(col, alpha);
      for (var h = -7.5; h <= 7.5; h += 0.5) {
        var e = arcElev(h, peak);
        if (e > -1) ctx.fillRect(skyX(h) - 0.75, elevY(e, hz) - 0.75, 1.5, 1.5);
      }
    }
    function moon(x, y, r, phase, a) {
      var p = ((phase % 360) + 360) % 360, waxing = p <= 180, k = Math.cos(p * Math.PI / 180);
      var viaRight = waxing ? k > 0 : k < 0;
      ctx.fillStyle = rgba([36, 40, 52], a * 0.5);
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      ctx.fillStyle = rgba([214, 205, 186], a * 0.85);
      ctx.beginPath();
      ctx.arc(x, y, r, -Math.PI / 2, Math.PI / 2, !waxing);
      if (viaRight) ctx.ellipse(x, y, Math.max(0.01, r * Math.abs(k)), r, 0, Math.PI / 2, -Math.PI / 2, true);
      else ctx.ellipse(x, y, Math.max(0.01, r * Math.abs(k)), r, 0, Math.PI / 2, Math.PI * 1.5, false);
      ctx.closePath(); ctx.fill();
    }

    function draw(dt) {
      var glide = 1 - Math.exp(-dt / 1.4);
      if (!place) place = { h: opts.horizon, x: opts.focusX, y: opts.focusY, r: opts.wheel, s: opts.sleep, a: -0.9 };
      if (wake) {
        var wk = clamp((performance.now() - wake.at) / WAKE_MS, 0, 1);
        place.s = opts.sleep + (wake.from - opts.sleep) * (1 - wk * wk * (3 - 2 * wk));
        if (wk >= 1) wake = null;
      } else place.s += (opts.sleep - place.s) * glide;
      place.h += (opts.horizon - place.h) * glide; place.x += (opts.focusX - place.x) * glide;
      place.y += (opts.focusY - place.y) * glide; place.r += (opts.wheel - place.r) * glide;
      var hz = H * clamp(place.h, 0.3, 0.92) - P.tide * 7;
      // Fully asleep only the ring and its light are drawn: cheap enough for smooth frames on a phone
      // (Eirik, 2026-11-29: "still choppy in sleep mode"; it ran at 6 frames a second).
      if (place.s > 0.985) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = rgba([3, 4, 9], 1);
        ctx.fillRect(0, 0, W, H);
        sleepLight(dt, 1, W * place.x, opts.focusY > 0 ? H * place.y : hz * 0.52, Math.min(W, hz) * place.r);
        return;
      }
      var hzStop = clamp(hz / H, 0.05, 0.95);
      var cover = clamp(P.cloudLow * 0.5 + P.cloudMid * 0.3 + P.cloudHigh * 0.2 + P.fog * 0.3, 0, 1);
      var dayness = ease((P.sun + 6) / 14);
      var dark = ease((-4 - P.sun) / 8);                                   // 0 by day, 1 once the sun is 12° down
      var sat = clamp(0.5 + 0.35 * P.valence + (chordMinor ? 0.08 : 0), 0, 0.95);
      var light = 0.58 + (chordMinor ? -0.06 : 0.02);
      keySm = easeRgb(keySm, noteRgb(keyPc, 0.55, 0.32), dt, 5);
      droneSm = easeRgb(droneSm, noteRgb(dronePc, sat * 0.9, 0.46), dt, 5);
      var keyCol = keySm, humid = clamp((P.humidity - 0.5) / 0.5, 0, 1), bloom = 0.9 + 0.25 * humid;

      // Voices ease in and out; reverb decay and wet set how long a glow lingers, nostalgia holds it a little longer.
      var attackTau = clamp(P.attack / 4, 1.2, 5), releaseTau = clamp(P.decay / 6, 2, 7) * (0.7 + P.wet) * (1 + 0.5 * P.nostalgia);
      var active = [], sum = 0;
      for (var m in voices) {
        var v = voices[m];
        if (v.wait > 0 && v.target > 0) v.wait -= dt;
        else v.level += (v.target - v.level) * (1 - Math.exp(-dt / (v.target > v.level ? attackTau : releaseTau)));
        v.open += ((chordOpen ? 1 : 0) - v.open) * (1 - Math.exp(-dt / 3));
        if (v.level < 0.004 && v.target === 0) { delete voices[m]; continue; }
        active.push(v); sum += v.level;
      }
      active.sort(function (a, b) { return a.midi - b.midi; });
      chordLevel += (clamp(sum / 3, 0, 1) - chordLevel) * (1 - Math.exp(-dt / 2.5));

      // Sound, gently: the level at each note's frequency.
      var an = src() && src().analyser ? src().analyser() : null;
      if (an && frames % 2 === 0) {
        var bins = an.frequencyBinCount || 1024;
        if (!buf || buf.length !== bins) buf = new Uint8Array(bins);
        an.getByteFrequencyData(buf);
        var rate = (an.context && an.context.sampleRate) || an.sampleRate || 48000, fft = an.fftSize || bins * 2, total = 0;
        for (var b = 2; b < 160 && b < bins; ++b) total += buf[b];
        energy += (clamp(total / (158 * 140), 0, 1) - energy) * 0.1;
        for (var n = 0; n < active.length; ++n) {
          var bin = Math.round(440 * Math.pow(2, (active[n].midi - 69) / 12) * fft / rate);
          active[n].audio += ((bin < bins ? buf[bin] / 255 : 0) - active[n].audio) * 0.12;
        }
      }

      // Sky and sea. Lux sets the exposure, the mode the brightness, a rest dims it by the pause depth.
      var sky = skyAt(P.sun), top = sky[0], low = sky[1];
      var grey = mix([14, 16, 22], [74, 82, 92], dayness);
      top = mix(top, grey, cover * 0.7); low = mix(low, grey, cover * 0.75);
      top = mix(top, keyCol, 0.16); low = mix(low, keyCol, 0.1);
      var bright = (0.82 + 0.05 * (P.modePos - 1)) * (0.93 + 0.1 * P.lux) * (1 - 0.08 * clamp(P.depth, 0, 1) * (1 - chordLevel));
      top = [top[0] * bright, top[1] * bright, top[2] * bright]; low = [low[0] * bright, low[1] * bright, low[2] * bright];
      var sea = mix(mix([6, 22, 40], [12, 52, 60], clamp(P.seaTemp / 20, 0, 1)), low, 0.35);
      var g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, rgba(top, 1)); g.addColorStop(hzStop, rgba(low, 1));
      g.addColorStop(Math.min(1, hzStop + 0.012), rgba(mix(sea, [3, 5, 10], 0.45), 1)); g.addColorStop(1, rgba(mix(sea, [3, 5, 10], 0.9), 1));
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      // Temperature: a warm or a cold cast.
      ctx.fillStyle = rgba(P.temp >= 10 ? [255, 158, 84] : [112, 160, 255], clamp(Math.abs(P.temp - 10) / 22, 0, 1) * 0.07);
      ctx.fillRect(0, 0, W, H);

      // Pressure: isobars round a centre on the side the wind comes from.
      var spacing = W * lerp(0.14, 0.34, clamp((P.pressure - 975) / 60, 0, 1)), phase = ((t * P.trend * 0.006 * speed) % 1 + 1) % 1;
      var isoX = W * (0.5 - 0.95 * P.windX), isoY = hz * 0.18;
      ctx.lineWidth = 1;
      for (var ib = 0; ib < 8; ++ib) {
        var ir = (ib + phase) * spacing, ia = 0.055 * Math.sin(Math.PI * clamp((ib + phase) / 8, 0, 1));
        if (ir < 4 || ia < 0.004) continue;
        ctx.strokeStyle = rgba(SOFT, ia);
        ctx.beginPath(); ctx.arc(isoX, isoY, ir, 0, TAU); ctx.stroke();
      }

      // Stars turn about the pole with the day of the year and the hour. Wonder makes them twinkle more.
      var starAlpha = dark * (1 - cover * 0.92);
      if (starAlpha > 0.01) {
        var share = clamp(P.starField * 2.2 + 0.12, 0, 1), turn = TAU * (P.hourLocal / 24 + P.day / 365.25);
        var poleX = W * 0.5, poleY = -hz * 0.25, reach = Math.sqrt(W * W * 0.25 + hz * hz * 1.5625) + 8, twinkle = 0.15 + 0.5 * P.wonder;
        for (var s = 0; s < stars.length; ++s) {
          var st = stars[s];
          if (st.mag > share) continue;
          var sx0 = poleX + Math.cos(st.ang + turn) * st.rad * reach, sy0 = poleY + Math.sin(st.ang + turn) * st.rad * reach;
          if (sx0 < 0 || sx0 > W || sy0 < 0 || sy0 > hz * 0.98) continue;
          var tw = 1 - twinkle * (0.5 + 0.5 * Math.sin(t * (0.25 + st.mag * 0.5) + st.ph));
          var sz = (st.mag < 0.08 ? 1.6 : 1) * scale;
          ctx.fillStyle = rgba([200, 204, 222], 0.75 * starAlpha * tw * (0.35 + 0.65 * (1 - st.mag / Math.max(share, 0.01))));
          ctx.fillRect(sx0, sy0, sz, sz);
        }
      }
      ctx.globalCompositeOperation = 'lighter';
      for (var p = pings.length - 1; p >= 0; --p) {
        var pg = pings[p], secs = t - pg.born;
        if (secs >= STAR_LIFE) { pings.splice(p, 1); continue; }
        var lvl = starLevel(secs), grow = ease(secs / STAR_LIFE);
        var px = pg.x * W, py = hz * (1 - pg.y) * 0.96 + H * 0.03, pcol = noteRgb(pg.pc, 0.55, 0.68);
        glow(px, py, (8 + 60 * grow) * scale, pcol, 0.4 * lvl * Math.max(starAlpha, 0.25), true);
        glow(px, py, 5 * scale, mix(pcol, SOFT, 0.4), 0.5 * lvl);
      }

      // Sun and moon, each on today's path. UV draws slow rays, humidity a halo.
      var clock = wrapHours(P.hourLocal - 12.6);
      var sunHour = hourOnArc(P.sun, P.sunPeak, clock >= 0 ? 1 : -1), sunX = skyX(sunHour), sunY = elevY(P.sun, hz);
      ctx.globalCompositeOperation = 'source-over';
      path(P.sunPeak, hz, 0.16 * Math.max(dayness, ease((P.sun + 14) / 10)) * (1 - cover * 0.6), [255, 214, 160]);
      path(P.moonPeak, hz, 0.13 * dark * (1 - cover * 0.6), [190, 200, 226]);
      ctx.globalCompositeOperation = 'lighter';
      var twilight = ease((P.sun + 14) / 12) * ease((14 - P.sun) / 12) * (1 - cover * 0.7);
      if (twilight > 0.01) {
        ctx.save(); ctx.translate(sunX, hz); ctx.scale(2.2, 1);
        glow(0, 0, Math.min(W, H) * 0.55 * bloom, mix([255, 124, 92], [255, 184, 116], ease((P.sun + 4) / 12)), 0.24 * twilight);
        ctx.restore();
      }
      if (P.sun > -1.5) {
        var sunA = ease((P.sun + 1.5) / 3) * (1 - cover * 0.75);
        glow(sunX, sunY, Math.min(W, H) * 0.5 * bloom, [255, 206, 150], 0.26 * sunA);
        glow(sunX, sunY, 26 * scale, [255, 206, 150], 0.42 * sunA);
        glow(sunX, sunY, 56 * scale, [255, 220, 180], 0.2 * humid * sunA, true);
        if (P.uv > 0.3) {
          ctx.lineWidth = 1; ctx.strokeStyle = rgba([255, 214, 160], 0.07 * sunA);
          ctx.beginPath();
          for (var ray = 0; ray < 16; ++ray) {
            var ra0 = ray / 16 * TAU + t * 0.02 * speed, r0 = 30 * scale, r1 = r0 + (4 + P.uv * 6 * (0.8 + 0.2 * Math.sin(t * 0.3 + ray))) * scale;
            ctx.moveTo(sunX + Math.cos(ra0) * r0, sunY + Math.sin(ra0) * r0); ctx.lineTo(sunX + Math.cos(ra0) * r1, sunY + Math.sin(ra0) * r1);
          }
          ctx.stroke();
        }
      }
      if (P.moonEl > -2) {
        var moonHour = hourOnArc(P.moonEl, P.moonPeak, wrapHours(clock - moonPhase / 15) >= 0 ? 1 : -1);
        var moonX = skyX(moonHour), moonY = elevY(P.moonEl, hz);
        var moonA = ease((P.moonEl + 2) / 4) * (1 - cover * 0.8) * (0.35 + 0.65 * dark);
        glow(moonX, moonY, Math.min(W, H) * 0.3 * bloom, [180, 194, 224], 0.18 * moonA * P.moonLit);
        glow(moonX, moonY, 48 * scale, [196, 204, 226], 0.22 * humid * moonA * P.moonLit, true);
        ctx.globalCompositeOperation = 'source-over';
        moon(moonX, moonY, 10 * scale, moonPhase, moonA);
        ctx.globalCompositeOperation = 'lighter';
      }

      // Aurora.
      var aurora = clamp((P.kp - 2) / 3, 0, 1) * dark * (1 - cover);
      if (aurora > 0.02) {
        var stepX = Math.max(6, W / 80);
        for (var r = 0; r < 2; ++r) {
          for (var ax = 0; ax < W; ax += stepX) {
            var u = ax / W;
            var base = hz * (0.2 + 0.13 * r) + Math.sin(u * 5 + t * 0.07 + r * 2) * hz * 0.07 + Math.sin(u * 13 - t * 0.05) * hz * 0.02;
            var tall = hz * (0.22 + 0.1 * Math.sin(u * 9 + t * 0.11 + r));
            var fl = 0.75 + 0.25 * Math.sin(u * 7 + t * 0.25 + r * 3);
            var ag = ctx.createLinearGradient(0, base - tall, 0, base + tall * 0.25);
            var acol = r ? [140, 106, 216] : [84, 220, 160];
            ag.addColorStop(0, rgba(acol, 0)); ag.addColorStop(0.75, rgba(acol, 0.3 * aurora * fl)); ag.addColorStop(1, rgba(acol, 0));
            ctx.fillStyle = ag; ctx.fillRect(ax, base - tall, stepX + 0.5, tall * 1.25);
          }
        }
      }

      // Cloud: three veils, the bank that is on its way, slow light inside when thunder is likely.
      ctx.globalCompositeOperation = 'source-over';
      var cloudCol = mix(mix([34, 40, 54], [142, 152, 164], dayness), keyCol, 0.08);
      var covers = [P.cloudHigh, P.cloudMid, P.cloudLow], bandY = [0.14, 0.34, 0.6];
      for (var ci = 0; ci < veils.length; ++ci) {
        var ve = veils[ci], ca = covers[ve.layer] * 0.3;
        if (ca < 0.02) continue;
        var cx = ((ve.x + t * P.windX * (0.002 + P.wind * 0.0006) * (1 + ve.layer * 0.5) * speed) % 1 + 1) % 1;
        var cr = Math.min(W, H) * 0.34 * ve.size;
        ctx.save(); ctx.translate(cx * (W + cr * 4) - cr * 2, hz * (bandY[ve.layer] + (ve.y - 0.5) * 0.14)); ctx.scale(2.4, 1);
        glow(0, 0, cr, cloudCol, ca);
        ctx.restore();
      }
      if (P.cloudAhead > 0.05) {
        ctx.save(); ctx.translate(P.windX >= 0 ? -W * 0.05 : W * 1.05, hz * 0.42); ctx.scale(1, 2.1);
        glow(0, 0, Math.min(W, H) * (0.42 + 0.04 * Math.sin(t * 0.05)), mix(cloudCol, [20, 22, 30], 0.3), P.cloudAhead * 0.34);
        ctx.restore();
      }
      if (P.thunder > 0.03) {
        var beat = t / lerp(40, 14, clamp(P.thunder, 0, 1)), swellNo = Math.floor(beat), w3 = (beat - swellNo) * 3;
        if (w3 < 1) {
          ctx.globalCompositeOperation = 'lighter';
          glow((0.15 + 0.7 * hash(swellNo * 3.7)) * W, hz * (0.45 + 0.3 * hash(swellNo * 9.1)), Math.min(W, H) * 0.34, [176, 170, 232], P.thunder * 0.22 * Math.pow(Math.sin(Math.PI * w3), 2));
          ctx.globalCompositeOperation = 'source-over';
        }
      }
      if (P.fog > 0.02) {
        var fg = ctx.createLinearGradient(0, 0, 0, H), fc = mix([110, 116, 126], [176, 180, 186], dayness);
        fg.addColorStop(0, rgba(fc, P.fog * 0.16)); fg.addColorStop(hzStop, rgba(fc, P.fog * 0.4)); fg.addColorStop(1, rgba(fc, P.fog * 0.2));
        ctx.fillStyle = fg; ctx.fillRect(0, 0, W, H);
      }
      // Dew point close to the temperature: mist lies on the horizon. Poor air: a dull haze and motes.
      var mist = clamp(1 - P.spread / 5, 0, 1) * 0.2 * (0.8 + 0.2 * Math.sin(t * 0.07)), haze = clamp((P.air - 1) / 4, 0, 1);
      if (mist > 0.01 || haze > 0.02) {
        var mg = ctx.createLinearGradient(0, hz - H * 0.16, 0, hz + H * 0.05), mc = mix(mix([70, 76, 90], [164, 170, 180], dayness), [150, 120, 90], haze * 0.6);
        mg.addColorStop(0, rgba(mc, 0)); mg.addColorStop(0.76, rgba(mc, mist + haze * 0.16)); mg.addColorStop(1, rgba(mc, 0));
        ctx.fillStyle = mg; ctx.fillRect(0, hz - H * 0.16, W, H * 0.21);
      }
      for (var mi = 0; mi < Math.round(haze * 30) && mi < motes.length; ++mi) {
        var mt = motes[mi];
        mt.x = ((mt.x + (P.windX * (3 + P.wind) * mt.sp * dt * speed) / W) % 1 + 1) % 1;
        ctx.fillStyle = rgba([190, 170, 140], 0.16);
        ctx.fillRect(mt.x * W, hz * (0.45 + 0.5 * mt.y) + Math.sin(t * 0.2 + mi) * 6, 1.5 * scale, 1.5 * scale);
      }

      // Sea: slow lines, taller with the waves, longer and slower with the swell period. Radar rain leaves rings.
      ctx.lineWidth = 1;
      var pace = 9 / clamp(P.swell, 3, 20);
      for (var wl = 0; wl < 5; ++wl) {
        var wy = hz + (H - hz) * (0.08 + wl * 0.19), amp = (1 + P.wave * 2.2) * scale * (1 + wl * 0.3);
        ctx.strokeStyle = rgba(SOFT, 0.065 - wl * 0.008);
        ctx.beginPath();
        for (var wx = 0; wx <= W; wx += 12) {
          var yy = wy + Math.sin(wx * 0.012 * pace / scale + t * (0.22 + wl * 0.05) * pace * speed + wl * 1.7) * amp;
          if (wx === 0) ctx.moveTo(wx, yy); else ctx.lineTo(wx, yy);
        }
        ctx.stroke();
      }
      for (var rp = 0; rp < Math.min(12, Math.round(P.radar * 2.5)); ++rp) {
        var beatR = t / 3.4 + rp * 0.37, no = Math.floor(beatR), ur = beatR - no;
        ctx.strokeStyle = rgba(SOFT, (1 - ur) * 0.2);
        ctx.beginPath();
        ctx.ellipse(hash(no * 1.3 + rp * 17) * W, hz + (H - hz) * (0.06 + 0.8 * hash(no * 2.9 + rp * 5)), Math.max(0.5, ur * 20 * lineScale), Math.max(0.2, ur * 6 * lineScale), 0, 0, TAU);
        ctx.stroke();
      }
      // Traffic: warm lights along the far shore.
      ctx.globalCompositeOperation = 'lighter';
      for (var tr = 0; tr < Math.round(P.traffic * 10); ++tr) {
        var dir = tr % 2 ? 1 : -1, tx = ((hash(tr * 8.3) + dir * t * (5 + 9 * hash(tr * 2.1)) * speed / W) % 1 + 1) % 1;
        glow(tx * W, hz - 2, 5 * scale, [255, 186, 116], (0.2 + 0.25 * dark) * Math.sin(Math.PI * tx));
      }

      // Chord: one light per note, the drone under them, the key over the whole window.
      var radius = Math.min(W, H) * (W < 600 ? 0.44 : 0.3) * bloom * lerp(1.12, 0.88, P.cutoff);
      var dim = lerp(1, 0.6, dayness) / Math.sqrt(Math.max(1, active.length / 3)) * lerp(0.88, 1.08, P.cutoff);
      glow(W * 0.5, hz * 0.6, Math.max(W, H) * 0.8, mix(keyCol, noteRgb(keyPc, sat, 0.5), 0.6), 0.08 * chordLevel * dim);
      ctx.save(); ctx.translate(W * 0.5, hz + H * 0.02); ctx.scale(2.4, 1);
      glow(0, 0, Math.min(W, H) * 0.5, droneSm, 0.14 * chordLevel * dim);
      ctx.restore();

      var shape = opts.shape;
      var wheelR = Math.min(W, hz) * place.r, wheelX = W * place.x, wheelY = opts.focusY > 0 ? H * place.y : hz * 0.52;
      if (shape === 'wheel') {
        // The circle of fifths, C at the top. A chord is the figure its notes make on it.
        ctx.globalCompositeOperation = 'source-over';
        ctx.lineWidth = 1;
        ctx.strokeStyle = rgba(SOFT, 0.1);
        ctx.beginPath(); ctx.arc(wheelX, wheelY, wheelR, 0, TAU); ctx.stroke();
        ctx.font = Math.round(10 * lineScale) + 'px ' + opts.font;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        for (var wi = 0; wi < 12; ++wi) {
          var wa = wi / 12 * TAU - Math.PI / 2, wpc = (wi * 7) % 12, lit = 0;
          for (var wv = 0; wv < active.length; ++wv) if (active[wv].midi % 12 === wpc) lit = Math.max(lit, active[wv].level);
          ctx.fillStyle = rgba(SOFT, 0.3 + 0.5 * lit);
          ctx.fillText(WHEEL[wi], wheelX + Math.cos(wa) * (wheelR + 15 * lineScale), wheelY + Math.sin(wa) * (wheelR + 15 * lineScale));
          ctx.fillRect(wheelX + Math.cos(wa) * wheelR - 1, wheelY + Math.sin(wa) * wheelR - 1, 2, 2);
        }
        // The bars of the pattern as a ring: a chord is a full arc, a hold a dimmer one, a rest a faint dotted one.
        var count = bars.length, ringR = wheelR + 31 * lineScale;
        for (var bi = 0; bi < count; ++bi) {
          barLv[bi] = num(barLv[bi], 0) + ((bi === barPos ? 1 : 0) - num(barLv[bi], 0)) * (1 - Math.exp(-dt / 1.6));
          var kind = bars[bi].kind, gap = Math.min(0.05, TAU / count * 0.2);
          var b0 = -Math.PI / 2 + bi / count * TAU + gap, b1 = -Math.PI / 2 + (bi + 1) / count * TAU - gap;
          ctx.lineWidth = (kind === 'pause' ? 1 : 1.6) * lineScale + 0.8 * barLv[bi];
          ctx.strokeStyle = rgba(SOFT, (kind === 'chord' ? 0.26 : kind === 'hold' ? 0.15 : 0.12) + 0.3 * barLv[bi]);
          ctx.setLineDash(kind === 'pause' ? [1.5 * lineScale, 4 * lineScale] : []);
          ctx.beginPath(); ctx.arc(wheelX, wheelY, ringR, b0, b1); ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.globalCompositeOperation = 'lighter';
      }
      function ribbonY(px, baseY, midi) {
        return baseY + Math.sin(px * 5.5 / W + t * 0.18 + midi) * H * 0.014 * (1 + 2.5 * P.tension) + Math.sin(px * 13 / W - t * 0.11 + midi * 0.7) * H * 0.005;
      }
      function ribbon(baseY, midi, offset) {
        ctx.beginPath();
        for (var rx = -24; rx <= W + 24; rx += 16) {
          var ry = ribbonY(rx, baseY, midi) + offset;
          if (rx === -24) ctx.moveTo(rx, ry); else ctx.lineTo(rx, ry);
        }
        ctx.stroke();
      }
      var pts = [], wander = (0.5 + 2 * P.tension + 1.5 * P.drift);
      for (var vi = 0; vi < active.length; ++vi) {
        var vo = active[vi], pcN = vo.midi % 12, hollow = vo.open > 0.5;
        var fx = fifths(pcN) / 11, fy = clamp((vo.midi - 40) / 50, 0, 1);
        var wx0 = Math.sin(t * 0.11 + vo.midi) * wander, wy0 = Math.cos(t * 0.09 + vo.midi * 1.7) * wander;
        var x = W * (0.16 + 0.68 * fx) + wx0 * W * 0.006;
        var y = lerp(hz - H * 0.03, H * 0.13, fy) + wy0 * H * 0.004;
        var breath = 1 + (P.swellDb / 16) * Math.sin(t * TAU / P.breath + vo.midi * 0.9);
        var col = noteRgb(pcN, sat, light);
        var a = vo.level * (0.3 + 0.2 * P.valence) * breath * (0.75 + 0.5 * vo.audio + 0.25 * energy) * dim;
        var rr = radius * lerp(1.25, 0.78, fy) * (0.82 + 0.18 * vo.level), ang = 0;
        if (shape === 'wheel') {
          // Each note grows out from the centre to its place on the wheel. Low notes glow wider.
          ang = fifths(pcN) / 12 * TAU - Math.PI / 2;
          x = wheelX + Math.cos(ang) * wheelR * ease(vo.level) + wx0 * 1.5; y = wheelY + Math.sin(ang) * wheelR * ease(vo.level) + wy0 * 1.5;
          var wr = wheelR * 0.62 * lerp(1.2, 0.7, fy) * bloom;
          glow(x, y, wr, col, a * 0.9 * (1 - vo.open));
          glow(x, y, wr, col, a * 0.9 * vo.open, true);
        } else if (shape === 'ribbons') {
          var baseY = lerp(hz - H * 0.03, H * 0.13, fy), thick = H * lerp(0.1, 0.05, fy) * (0.7 + 0.3 * vo.level);
          for (var rb = 0; rb < (hollow ? 3 : 7); ++rb) {
            ctx.lineWidth = thick * Math.pow(1 - rb / 7, 1.3);
            ctx.strokeStyle = rgba(col, a * 0.16);
            ribbon(baseY, vo.midi, 0);
          }
          ctx.lineWidth = 1.2 * lineScale; ctx.strokeStyle = rgba(mix(col, SOFT, 0.3), a);
          if (hollow) { ribbon(baseY, vo.midi, -thick * 0.2); ribbon(baseY, vo.midi, thick * 0.2); }
          else ribbon(baseY, vo.midi, 0);
          x = W * (0.16 + 0.68 * fx); y = ribbonY(x, baseY, vo.midi);
        } else if (shape === 'ripples') {
          glow(x, y, rr * 0.45, col, a * 0.55);
          for (var rg = 0; rg < 3; ++rg) {
            var spread = (t / 10 + rg / 3 + hash(vo.midi)) % 1, ra = vo.level * (1 - spread) * (1 - spread) * lerp(1, 0.7, dayness);
            ctx.beginPath(); ctx.arc(x, y, Math.max(1, spread * rr * 1.3), 0, TAU);
            if (!hollow) { ctx.lineWidth = 10 * scale; ctx.strokeStyle = rgba(col, ra * 0.14); ctx.stroke(); }
            ctx.lineWidth = (hollow ? 1 : 1.8) * lineScale; ctx.strokeStyle = rgba(col, ra * 0.7); ctx.stroke();
          }
        } else if (shape === 'pillars') {
          var tallP = hz * lerp(0.5, 0.96, fy);
          x = W * (0.12 + 0.76 * fx);
          ctx.save(); ctx.translate(x, hz); ctx.scale(hollow ? 0.09 : 0.17, tallP / radius);
          glow(0, 0, radius, col, a * 1.7);
          ctx.restore();
          if (hollow) { ctx.save(); ctx.translate(x, hz); ctx.scale(0.24, tallP / radius); glow(0, 0, radius, col, a * 0.5); ctx.restore(); }
        } else {
          glow(x, y, rr, col, a * (1 - vo.open));
          glow(x, y, rr, col, a * vo.open, true);
          if (chordWide) glow(x, y, rr * 1.5, col, a * 0.22, true);
        }
        glow(x, y, 6 * scale, mix(col, SOFT, 0.35), vo.level * 0.6);
        var twin = false;
        if (shape === 'wheel') for (var pi = 0; pi < pts.length; ++pi) if (pts[pi].pc === pcN) { twin = true; pts[pi].level = Math.max(pts[pi].level, vo.level); }
        if (!twin) pts.push({ x: x, y: y, col: col, level: vo.level, pc: pcN, ang: ang });
      }
      if (shape === 'wheel') pts.sort(function (p1, p2) { return p1.ang - p2.ang; });
      if (P.shimmer > 0.3 && pts.length) {
        var hi = pts[pts.length - 1];
        for (var sh = 0; sh < 14; ++sh) {
          var sp = (t * 0.1 + hash(sh)) % 1, sang = hash(sh + 50) * TAU;
          glow(hi.x + Math.cos(sang) * sp * 70 * scale, hi.y + Math.sin(sang) * sp * 70 * scale - sp * 30 * scale, 3 * scale, SOFT, Math.sin(Math.PI * sp) * 0.3 * P.shimmer * hi.level);
        }
      }

      // The wheel's figure. Each corner rides with its note's light: out from the centre as the note sounds,
      // back to the centre as it fades. Corners still come and go (a light is born and dropped at the centre),
      // so the outline through them, resampled along its length, is only the target, and every sample follows
      // it on a critically damped spring: one shape morphs into the next with no jump.
      if (shape === 'wheel') {
        var corners = [], strongest = {};   // per pitch class, the voice with the most light (octave moves)
        for (var ci = 0; ci < active.length; ++ci) {
          var cv = active[ci], cpc = cv.midi % 12;
          if (!strongest[cpc] || strongest[cpc].level < cv.level) strongest[cpc] = cv;
        }
        Object.keys(strongest).forEach(function (key) {
          var sv = strongest[key], spc = sv.midi % 12, cang = fifths(spc) / 12 * TAU - Math.PI / 2, cr = wheelR * ease(sv.level);
          var cwx = Math.sin(t * 0.11 + sv.midi) * wander, cwy = Math.cos(t * 0.09 + sv.midi * 1.7) * wander;
          corners.push({ pc: spc, x: wheelX + Math.cos(cang) * cr + cwx * 1.5, y: wheelY + Math.sin(cang) * cr + cwy * 1.5 });
        });
        corners.sort(function (c1, c2) { return fifths(c1.pc) - fifths(c2.pc); });
        if (corners.length) {
          var outline = resampleOutline(corners, FIG_N), cpcs = corners.map(function (c) { return c.pc; }).join(',');
          if (fig.pts.length !== FIG_N) { fig.pts = outline.map(function (q) { return { x: q.x, y: q.y, vx: 0, vy: 0 }; }); fig.shift = 0; }
          else if (cpcs !== fig.pcs) fig.shift = bestShift(fig.pts, outline);
          fig.pcs = cpcs;
          // Lag about 2 / omega: corners stay on their lights.
          var omega = clamp(6 / attackTau, 2, 5), steps = Math.max(1, Math.ceil(dt / 0.02)), hs = dt / steps;
          for (var st = 0; st < steps; ++st) for (var fk = 0; fk < FIG_N; ++fk) {
            var fq = fig.pts[fk], fg = outline[(fk + fig.shift) % FIG_N];
            fq.vx += (omega * omega * (fg.x - fq.x) - 2 * omega * fq.vx) * hs;
            fq.vy += (omega * omega * (fg.y - fq.y) - 2 * omega * fq.vy) * hs;
            fq.x += fq.vx * hs; fq.y += fq.vy * hs;
          }
        }
        if (fig.pts.length === FIG_N) {
          ctx.beginPath(); ctx.moveTo(fig.pts[0].x, fig.pts[0].y);
          for (var fl = 1; fl < FIG_N; ++fl) ctx.lineTo(fig.pts[fl].x, fig.pts[fl].y);
          ctx.closePath();
          ctx.fillStyle = rgba(mix(keyCol, noteRgb(keyPc, sat, 0.6), 0.7), 0.1 * chordLevel); ctx.fill();
          ctx.lineWidth = 1.3 * lineScale; ctx.lineJoin = 'round'; ctx.strokeStyle = rgba(SOFT, 0.34 * chordLevel); ctx.stroke();
        }
      }

      // Arpeggio: the thread through the notes (the other shapes).
      if (shape !== 'wheel' && pts.length > 1) {
        ctx.lineWidth = shape === 'wheel' ? 1.3 * lineScale : 1;
        ctx.strokeStyle = rgba(SOFT, (shape === 'wheel' ? 0.34 : 0.07 + 0.26 * P.arp) * chordLevel);
        ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
        for (var li = 1; li < pts.length; ++li) ctx.lineTo(pts[li].x, pts[li].y);
        ctx.stroke();
        // (The bead that ran between the notes is gone: Eirik, 2026-11-29.)
      }

      // Melody: a line drawn across the window. Nostalgia lets it linger.
      var want = active.length ? clamp(P.melody * 1.6, 0, 1) * chordLevel : 0;
      mel.alpha += (want - mel.alpha) * (1 - Math.exp(-dt / 3));
      var noteLen = lerp(7, 2.2, clamp(P.density, 0, 1)), stepNo = Math.floor(t / noteLen);
      if (stepNo !== mel.step && pts.length) {
        mel.step = stepNo;
        var pick = pts[Math.min(pts.length - 1, Math.floor(hash(stepNo * 1.37) * pts.length))];
        mel.target = clamp((pick.y - (hash(stepNo * 2.11) < 0.4 ? H * 0.09 : 0)) / H, 0.06, 0.9);
      }
      mel.y += (mel.target - mel.y) * (1 - Math.exp(-dt / 1.6));
      var mx = ((t / 80) % 1) * W, my = mel.y * H + Math.sin(t * 0.8) * 3 * scale, linger = 14 + 26 * P.nostalgia;
      if (frames % 3 === 0) { mel.trail.push({ x: mx, y: my, born: t, a: mel.alpha }); if (mel.trail.length > 420) mel.trail.shift(); }
      var melCol = mix(SOFT, noteRgb(keyPc, 0.7, 0.66), 0.4);
      ctx.lineWidth = 1.3 * lineScale;
      for (var ti = 1; ti < mel.trail.length; ++ti) {
        var p0 = mel.trail[ti - 1], p1 = mel.trail[ti];
        if (p1.x < p0.x) continue;                                  // the line wraps at the right edge
        var ta = p1.a * (1 - clamp((t - p1.born) / linger, 0, 1)) * 0.42;
        if (ta < 0.01) continue;
        ctx.strokeStyle = rgba(melCol, ta);
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
      }
      glow(mx, my, 12 * scale, melCol, 0.55 * mel.alpha);

      // Noise: wind streaks. Gusts come as surges.
      var count2 = Math.round(14 + 136 * clamp(P.noiseIntensity, 0, 1));
      var pulse = lerp(1, 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(TAU * P.wooshRate * t)), clamp(P.woosh, 0, 1));
      var surge = 1 + clamp(P.gust / Math.max(P.wind, 1) - 1, 0, 2) * 0.5 * Math.max(0, 0.5 * (Math.sin(t * 0.23) + Math.sin(t * 0.071)));
      var streakA = lerp(0.04, 0.3, P.noiseLevel) * pulse;
      var vx = P.windX * (12 + 7 * P.wind) * surge * scale * speed, centre = lerp(0.78, 0.22, P.tone), len = (10 + P.gust * 2.4) * lineScale;
      var panX = 0.5 + 0.4 * P.pan, dirSign = P.windX < 0 ? -1 : 1;
      ctx.lineWidth = 1;
      for (var si = 0; si < count2 && si < streaks.length; ++si) {
        var sk = streaks[si];
        sk.x = ((sk.x + (vx * sk.sp * dt) / W) % 1 + 1) % 1;
        var sx = sk.x * (W + len * 2) - len, sy = (centre + sk.r * 0.3) * H + Math.sin(t * 0.3 + sk.rank * 9) * 8 * scale;
        var edge = Math.sin(Math.PI * sk.x);                       // streaks fade in and out at the edges
        ctx.strokeStyle = rgba([196, 204, 220], streakA * edge * clamp(1 - Math.abs(sk.x - panX) * 0.9, 0.25, 1) * (0.5 + 0.5 * sk.rank));
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx - dirSign * len * sk.len, sy + P.gust * 0.05 * sk.r * scale); ctx.stroke();
      }

      // Rain.
      if (P.rain > 0.05) {
        var rc = Math.min(drops.length, Math.round(50 + P.rain * 24)), slant = clamp(P.windX * P.wind / 30, -0.8, 0.8);
        ctx.strokeStyle = rgba([190, 202, 222], (0.1 + 0.012 * Math.min(P.rain, 10)) * ease(P.rain * 4));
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

      // Night mix: the edges of the window fall away.
      ctx.globalCompositeOperation = 'source-over';
      var vg = ctx.createRadialGradient(W * 0.5, H * 0.45, Math.min(W, H) * 0.45, W * 0.5, H * 0.45, Math.max(W, H) * 0.85);
      vg.addColorStop(0, rgba([2, 3, 8], 0)); vg.addColorStop(1, rgba([2, 3, 8], 0.12 + 0.3 * clamp(P.night, 0, 1)));
      ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);

      var asleep = clamp(place.s, 0, 1);
      if (asleep > 0.003) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = rgba([3, 4, 9], asleep * 0.97);
        ctx.fillRect(0, 0, W, H);
        sleepLight(dt, asleep, wheelX, wheelY, wheelR);
      }
    }

    // Sleep: the picture goes down to almost nothing. A thin ring stays, and one soft light on it
    // that moves one place for each bar of the piece and dims in a rest.
    function sleepLight(dt, asleep, wheelX, wheelY, wheelR) {
      {
        var resting = bars.length && barPos >= 0 && bars[barPos] && bars[barPos].kind === 'pause';
        var aim = bars.length && barPos >= 0 ? (barPos + 0.5) / bars.length * TAU - Math.PI / 2 : -0.9;
        place.a += (((aim - place.a + Math.PI) % TAU + TAU) % TAU - Math.PI) * (1 - Math.exp(-dt / 6));
        ctx.lineWidth = 1.2 * lineScale; ctx.strokeStyle = rgba(SOFT, 0.17 * asleep);
        ctx.beginPath(); ctx.arc(wheelX, wheelY, wheelR, 0, TAU); ctx.stroke();
        ctx.globalCompositeOperation = 'lighter';
        var lx = wheelX + Math.cos(place.a) * wheelR, ly = wheelY + Math.sin(place.a) * wheelR, glowA = asleep * (resting ? 0.55 : 1);
        glow(lx, ly, 64 * scale, [214, 200, 166], 0.15 * glowA);
        glow(lx, ly, 10 * scale, [214, 200, 166], 0.5 * glowA);
        ctx.globalCompositeOperation = 'source-over';
      }
    }

    function frame(now) {
      raf = requestAnimationFrame(frame);
      if (document.hidden) return;
      // Fully asleep the picture is a ring and one slow light, drawn cheaply at the normal rate so it moves smoothly.
      if (now - last < interval) return;
      if (last && now - last > 20000) wantCut = true;           // back from the background
      var dt = last ? Math.min(0.25, (now - last) / 1000) : 1 / 30;
      last = now;
      resize();
      if (W < 2 || H < 2) return;
      t += dt; ++frames;
      var s = src() && src().snapshot ? src().snapshot() : null;
      if (s) read(s);
      else for (var k in voices) voices[k].target = 0;
      if (frames === 1) wantCut = true;                        // the first picture comes up out of the dark
      if (wantCut) cut();
      settle(dt);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(dt);
      if (fade > 0) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = ease(fade);
        ctx.drawImage(ghost, 0, 0, canvas.width, canvas.height);
        ctx.globalAlpha = 1;
        fade -= dt / (reduce ? 2 : 5);
      }
    }
    raf = requestAnimationFrame(frame);

    return { setOptions: setOptions, destroy: function () { cancelAnimationFrame(raf); } };
  }

  window.WMVisual = { create: create, hueOfPitchClass: hueOfPc, pitchClassOfName: pcOfName, draws: DRAWS };
})();
