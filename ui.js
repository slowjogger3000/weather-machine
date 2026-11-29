/* Weather Machine player: snapshot to display values.
 *
 *   WMUi.view(snapshot, { playing, status })   everything the page shows, as strings and lists
 *   WMUi.noteColour(midi)                      the visualizer's colour for a note
 *
 * view() reads the snapshot shape from HANDOVER.md. No DOM here: page.js puts the values on the page.
 */
(function () {
  'use strict';

  var NOTE = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  var MODES = ['Phrygian', 'Aeolian', 'Dorian', 'Mixolydian', 'Ionian', 'Lydian'];

  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function fix(v, d) {
    if (!isNum(v)) return '–';
    var s = v.toFixed(d);
    if (Number(s) === 0) s = (0).toFixed(d);
    return s.charAt(0) === '-' ? '−' + s.slice(1) : s;
  }
  function auto(v) {
    if (!isNum(v)) return '–';
    var a = Math.abs(v);
    return fix(v, Math.round(v) === v || a >= 100 ? 0 : a >= 10 ? 1 : 2);
  }
  function unit(u) { return u === 'C' ? '°C' : u === 'deg' ? '°' : !u || u === '-' ? '' : u; }
  function pct(share) { return (Math.max(0, Math.min(1, isNum(share) ? share : 0)) * 100).toFixed(1) + '%'; }
  function pc(n) { return ((Math.round(n) % 12) + 12) % 12; }
  function midiName(m) { return NOTE[pc(m)] + (Math.floor(Math.round(m) / 12) - 1); }
  function compass(deg) { return isNum(deg) ? ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8] : ''; }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }
  function lower(s) { return s ? s.charAt(0).toLowerCase() + s.slice(1) : ''; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function yes(b) { return b ? 'yes' : 'no'; }
  // Bergen's offset from UTC in hours (summer time from the time zone database), at the piece's time.
  function osloOffset(ms, day) {
    try {
      var at = new Date(isNum(ms) ? ms : Date.now());
      var parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Oslo', hour: 'numeric', hourCycle: 'h23' }).formatToParts(at);
      var h = Number(parts.filter(function (p) { return p.type === 'hour'; })[0].value);
      return ((h - at.getUTCHours()) % 24 + 24) % 24;
    } catch (e) { return day > 88 && day < 299 ? 2 : 1; }
  }

  // Circle of fifths, as in visual.js.
  function hue(n) { return (pc(n) * 7 % 12) * 30; }
  function noteColour(midi) {
    var h = hue(midi), l = 68 - 9 * Math.max(0, Math.cos((h - 110) * Math.PI / 180));
    return 'hsl(' + h + ', 80%, ' + l.toFixed(0) + '%)';
  }

  var EMPTY = { ready: false, playing: false, paused: true, startLabel: 'Start', status: 'Loading…', headline: 'Bergen', lightLine: '', chordName: '–', chordLine: '',
    chordCamelot: '', hasCamelot: false, keyLine: '–', keyCamelot: '', transition: '', hasTransition: false, notes: [], pattern: [], patternLabel: '',
    weatherLine: '', momentLine: '', shaping: [], pictures: [], resting: false, liveLabel: '', delayLabel: '', sound: [], mood: [], modes: [], modeNow: '', keyFacts: [], tracker: [], phraseFacts: [],
    inWeather: [], inEarth: [], inSky: [], setHarmony: [], setTone: [], setPhrase: [], setVoices: [], setSpace: [], sourceText: '', sourceFacts: [] };

  var SECTIONS = { Chord: 'setHarmony', Harmony: 'setHarmony', Mix: 'setTone', Notes: 'setTone', Tone: 'setTone', Extras: 'setTone', Phrase: 'setPhrase',
    Arp: 'setVoices', Melody: 'setVoices', Noise: 'setVoices', Reverb: 'setSpace', Clouds: 'setSpace', Sky: 'setSpace' };
  var PREFIX = { Arp: 1, Melody: 1, Noise: 1, Reverb: 1, Sky: 1, Mix: 1 };
  var EARTH = { wave_height: 1, swell_period: 1, sea_temp: 1, tide: 1, kp: 1, air_quality: 1, traffic: 1 };
  var SKY = { sun: 1, moon: 1, moon_elevation: 1, day: 1, sun_peak: 1, moon_phase: 1, moon_peak: 1 };
  // What each reading moves in the picture (visual.js).
  var PICTURE = {
    temperature: 'A warm or a cold cast over the sky', dew_point: 'Mist on the horizon as it nears the temperature', humidity: 'Wider glows, a halo round sun and moon',
    pressure: 'Isobars: wide apart when high, tight when low', pressure_trend: 'The isobars spread while it rises, close in while it falls',
    cloud_low: 'The low veil', cloud_mid: 'The middle veil', cloud_high: 'The high veil', cloud_ahead: 'A bank waiting on the side the wind comes from',
    fog: 'A pale wash, thickest at the horizon', precip: 'Rain strokes', rain_rate: 'Rings where drops land on the sea', thunder: 'Slow swells of light inside the cloud',
    wind: 'The speed of the streaks', gust: 'Their length, and surges', wind_dir: 'Which way they travel', lux: 'The exposure of the whole sky', uv: 'Slow rays round the sun',
    wave_height: 'The height of the sea lines', swell_period: 'Their length and pace', sea_temp: 'The colour of the sea', tide: 'The waterline',
    kp: 'Aurora on a dark, clear sky', air_quality: 'Haze and drifting motes', traffic: 'Warm lights along the far shore',
    sun: 'The sun', sun_peak: 'The dotted path the sun takes today', moon: 'The glow of the moon', moon_elevation: 'The moon',
    moon_phase: 'The shape of the moon', moon_peak: 'The dotted path the moon takes', day: 'The star field turns with the day and the hour'
  };

  function view(s, o) {
    o = o || {};
    var playing = o.playing !== false;
    if (!s) { var e = {}; for (var k in EMPTY) e[k] = EMPTY[k]; e.status = o.status || EMPTY.status; return e; }

    var inp = s.inputs || {}, drv = s.driven || {}, sky = s.sky || {}, light = s.light || {}, key = s.key || {}, bar = s.bar || {};
    var mood = s.mood || {}, now = s.playing || {}, source = s.source || {}, time = s.time || {}, origins = source.origins || {};
    function iv(id) { return inp[id] && isNum(inp[id].value) ? inp[id].value : NaN; }
    function dv(id) { return drv[id] && isNum(drv[id].value) ? drv[id].value : NaN; }

    var day = isNum(time.dayOfYear) ? time.dayOfYear : 1;
    var local = ((isNum(time.hourUtc) ? time.hourUtc : 0) + osloOffset(time.piece, day)) % 24;
    var clock = two(Math.floor(local)) + ':' + two(Math.floor((local % 1) * 60));
    var phase = light.phase || '';
    var sunEl = sky.sunElevation, moonEl = sky.moonElevation;
    var skyLine = sunEl > -1 ? 'sun ' + fix(sunEl, 0) + '° up'
      : moonEl > 0 ? 'moon ' + fix(moonEl, 0) + '° up, ' + fix(sky.moonIllumination * 100, 0) + ' % lit'
      : 'sun ' + fix(-sunEl, 0) + '° below the horizon';

    var chord = now.chord, position = isNum(bar.position) ? bar.position : 0;
    // A rest is part of the piece. Say so, and say when the next chord comes.
    var ahead = 0, pat = s.pattern || [];
    for (var step = 1; step <= pat.length; ++step) { if (pat[(position + step) % pat.length].kind !== 'pause') { ahead = step; break; } }
    var restLine = 'A silence in the piece' + (ahead === 1 ? ' · the next chord comes in the next bar' : ahead > 1 ? ' · the next chord comes in ' + ahead + ' bars' : '');
    var rain = Math.max(iv('precip') || 0, iv('rain_rate') || 0), wind = iv('wind'), cloudLow = iv('cloud_low');
    var nightly = phase === 'night' || phase === 'deep night';

    // The two strongest influences now, in plain words (rules from the handover).
    var shaping = [];
    function say(test, text) { if (test && shaping.length < 2) shaping.push({ text: text }); }
    var moment = s.moment && s.moment.name ? s.moment : null;
    say(moment, 'A rare meeting of conditions: ' + (moment ? lower(moment.name) : '') + '. It brings chords and a motif of its own.');
    say(wind >= 10, 'Wind at ' + fix(wind, 0) + ' m/s drives the noise and unsettles the rhythm.');
    say(iv('pressure_trend') <= -2, 'Pressure falling ' + fix(-iv('pressure_trend'), 1) + ' hPa in 3 h raises the tension.');
    say(iv('fog') >= 50, 'Fog opens the chords to fifths without thirds.');
    say(rain >= 0.3, 'Rain at ' + fix(rain, 1) + ' mm/h feeds the noise bed.');
    say(sky.dayClimb && sky.dayClimb.level > 0, 'The key has climbed ' + (sky.dayClimb ? sky.dayClimb.level : 0) + ' of ' + (sky.dayClimb ? sky.dayClimb.steps : 0) + ' whole tones with the sun.');
    say(sky.nightKey, 'The night key is on: the relative minor, following the moon.');
    say(cloudLow >= 60 && light.modeTarget, 'Low cloud at ' + fix(cloudLow, 0) + ' % darkens the mode towards ' + light.modeTarget + '.');
    say(cloudLow < 20 && sunEl > 0 && light.modeTarget, 'Clear sun brightens the mode towards ' + light.modeTarget + '.');
    say(wind < 3 && nightly, 'Still air and night stretch the rests and the reverb.');
    say(wind < 3 && !nightly, 'Still air lengthens the rests.');
    say(sky.starField > 0.1, 'Stars play single high notes on the clear sky.');
    say(iv('humidity') >= 85, 'Humidity at ' + fix(iv('humidity'), 0) + ' % wets the reverb.');

    var v = {
      ready: true, playing: playing, paused: !playing, startLabel: playing ? 'Stop' : 'Start',
      status: o.status || (playing ? 'Playing' : 'Press Start to listen.'),
      sample: s.sample || '',
      headline: 'Bergen · ' + clock,
      lightLine: cap(phase) + (phase ? ' · ' : '') + skyLine,
      momentLine: moment ? moment.name : '',
      resting: !chord,
      chordName: chord ? chord.name : 'Rest',
      chordLine: chord ? (chord.kind || '') + (bar.kind === 'hold' ? ', held' : '') : restLine,
      chordCamelot: chord && chord.camelot ? chord.camelot : '',
      hasCamelot: !!(chord && chord.camelot),
      keyLine: (key.root || '–') + (key.mode ? ' ' + key.mode : ''),
      keyCamelot: key.camelot || '',
      transition: key.transition && key.transition !== 'none' ? 'key change: ' + key.transition : '',
      hasTransition: !!(key.transition && key.transition !== 'none'),
      notes: (now.notes || []).map(function (n) { return { name: n.name, colour: noteColour(n.midi) }; }),
      pattern: (s.pattern || []).map(function (b, i) {
        return { kind: b.kind, current: i === position };
      }),
      patternLabel: (bar.family || 'Pattern') + ' · bar ' + (position + 1) + ' of ' + (bar.patternLength || '–') + ' · repeat ' + ((bar.repeat || 0) + 1) + ' of ' + (bar.repeats || '–'),
      weatherLine: [fix(iv('temperature'), 0) + ' °C', 'wind ' + fix(wind, 0) + ' m/s from ' + compass(iv('wind_dir')), 'low cloud ' + fix(cloudLow, 0) + ' %',
        iv('fog') >= 50 ? 'fog' : rain >= 0.05 ? 'rain ' + fix(rain, 1) + ' mm/h' : 'dry'].join(' · '),
      shaping: shaping,
      liveLabel: source.macSource === 'scenario' ? 'Sample data' : ({ mac: 'Live from Bergen', held: 'Weather held', forecast: 'From the forecast', own: 'Running on its own' })[source.kind] || '',
      delayLabel: isNum(time.delayMs) ? Math.round(time.delayMs / 60000) + ' min behind' : ''
    };

    // Sound: the parts you hear, how they show in the picture, and what drives them now.
    v.sound = [
      { title: 'Chord', value: (chord ? chord.name : 'rest') + ' · ' + (now.voices || 0) + ' voices', pct: pct((dv('hm_voices') - 3) / 3),
        picture: 'The figure its notes make on the circle of fifths, one light per note. Chords without a third glow as rings.',
        driver: 'Sun at ' + fix(sunEl, 0) + '° and low cloud at ' + fix(cloudLow, 0) + ' % set the mode' + (key.mode ? ': ' + key.mode : '') + '. Attack ' + auto(dv('vo_attack')) + ' s.' },
      { title: 'Melody', value: 'presence ' + fix(dv('ml_presence'), 2) + ' · density ' + fix(dv('ml_density'), 2), pct: pct(dv('ml_presence')),
        picture: 'The line drawn across the window.', driver: 'Comes and goes with day, wind and twilight: ' + (phase || 'now') + ', wind ' + fix(wind, 0) + ' m/s.' },
      { title: 'Arpeggio', value: 'presence ' + fix(dv('ar_presence'), 2), pct: pct(dv('ar_presence')),
        picture: 'The bead running round the chord figure.', driver: 'Comes and goes with day, wind and twilight.' },
      { title: 'Noise', value: auto(dv('nb_level')) + ' dB · tone ' + auto(dv('nb_tone')) + ' Hz', pct: pct(dv('nb_intensity')),
        picture: 'Wind streaks: speed from wind, length from gusts, height from the tone, pulse from the woosh.',
        driver: 'Wind ' + fix(wind, 1) + ' m/s, gusts ' + fix(iv('gust'), 1) + ' m/s, rain ' + fix(rain, 1) + ' mm/h.' },
      { title: 'Reverb', value: 'decay ' + auto(dv('rv_decay')) + ' s · wet ' + fix(dv('rv_wet'), 0) + ' %', pct: pct(dv('rv_wet') / 100),
        picture: 'How long a glow lingers after its note ends.', driver: 'Humidity at ' + fix(iv('humidity'), 0) + ' %. Still air and night lengthen it.' },
      { title: 'Rests', value: 'share ' + fix(dv('ph_pause'), 2) + ' · depth ' + fix(dv('ph_depth'), 2), pct: pct(dv('ph_pause')),
        picture: 'Stillness: the figure fades and the sky dims a little. The dotted arcs in the ring are rests.', driver: 'Wind ' + fix(wind, 1) + ' m/s, ' + (phase || 'now') + '. Still air and night bring longer, deeper rests.' },
      { title: 'Stars and planets', value: 'star field ' + fix(sky.starField, 2), pct: pct(sky.starField),
        picture: 'Points of light. A star that plays a note opens a slow ring.', driver: 'They play on clear nights. Pitch from height, left and right from direction.' }
    ];

    v.mood = [
      { name: 'Valence', text: fix(mood.valence, 2), pct: pct(mood.valence), note: 'Dark to bright. High pressure and warmth raise it: ' + fix(iv('pressure'), 0) + ' hPa, ' + fix(iv('temperature'), 0) + ' °C.' },
      { name: 'Tension', text: fix(mood.tension, 2), pct: pct(mood.tension), note: 'Falling pressure raises it: ' + fix(iv('pressure_trend'), 1) + ' hPa in 3 h.' },
      { name: 'Nostalgia', text: fix(mood.nostalgia, 2), pct: pct(mood.nostalgia), note: 'Twilight, rain in still air and autumn raise it.' },
      { name: 'Wonder', text: fix(mood.wonder, 2), pct: pct(mood.wonder), note: 'Clearing after grey days, aurora on a clear night, frost on a clear morning.' }
    ];

    v.modeNow = key.mode || '–';
    v.modes = MODES.map(function (m) { return { name: m, on: m === key.mode, asked: m === light.modeTarget }; });
    v.keyFacts = [
      { name: 'Key', text: v.keyLine + (key.camelot ? ' · ' + key.camelot : '') },
      { name: 'Mode the weather asks for', text: (light.modeTarget || '–') + ' · brightness ' + fix(light.brightness, 2) + ' of 5' },
      { name: 'Mode the forecast leads to', text: light.forecastMode || 'no change' },
      { name: 'Key change under way', text: key.transition || 'none' },
      { name: 'Transition time', text: fix(light.transitionMinutes, 0) + ' min' },
      { name: 'Season\'s key (sea temperature)', text: sky.baseRoot || '–' },
      { name: 'Day climb with the sun', text: sky.dayClimb ? sky.dayClimb.level + ' of ' + sky.dayClimb.steps + ' whole tones' : '–' },
      { name: 'Moon climb', text: auto(sky.moonClimb) },
      { name: 'Night key (relative minor)', text: sky.nightKey ? 'on' : 'off' },
      { name: 'Drone', text: sky.droneRoot || '–' },
      { name: 'Light', text: (phase || '–') + ', sun ' + (light.sunRising ? 'rising' : 'sinking') },
      { name: 'Weather speed', text: fix(light.weatherSpeed, 2) },
      { name: 'Grey days in a row', text: auto(light.greyDays) }
    ];

    v.tracker = (s.pattern || []).map(function (b, i) {
      var cur = i === position;
      return { kind: b.kind, current: cur, row: two(i), mark: b.kind === 'chord' ? (b.root || '·') : b.kind === 'hold' ? '···' : '───',
        text: b.kind === 'pause' ? 'rest' : b.chord ? b.chord + (b.kind === 'hold' ? ', held' : '') : b.kind === 'hold' ? 'hold' : 'not played yet' };
    });
    v.phraseFacts = [
      { name: 'Pattern family', text: bar.family || '–' },
      { name: 'Bar', text: (position + 1) + ' of ' + (bar.patternLength || '–') + ' · ' + (bar.kind || '–') },
      { name: 'Repeat', text: ((bar.repeat || 0) + 1) + ' of ' + (bar.repeats || '–') },
      { name: 'Bar length', text: auto(bar.seconds) + ' s' },
      { name: 'Chords in the sequence', text: auto(bar.sequenceLength) },
      { name: 'Long rest', text: yes(bar.longPause) },
      { name: 'Convergence', text: moment ? moment.name + ' · ' + fix((moment.level || 0) * 100, 0) + ' %' : 'none now' }
    ];

    v.inWeather = []; v.inEarth = []; v.inSky = []; v.pictures = [];
    for (var id in inp) {
      var r = inp[id];
      if (PICTURE[id]) v.pictures.push({ name: r.name, text: PICTURE[id] });
      (EARTH[id] ? v.inEarth : SKY[id] ? v.inSky : v.inWeather).push({ name: r.name, text: auto(r.value), unit: unit(r.unit), pct: pct(r.share), origin: origins[id] || '' });
    }

    v.setHarmony = []; v.setTone = []; v.setPhrase = []; v.setVoices = []; v.setSpace = [];
    for (var did in drv) {
      var d = drv[did], val = d.value, text = auto(val), u = unit(d.unit);
      if (did === 'hm_root') text = NOTE[pc(val)];
      if (did === 'sk_drone') text = val >= 1 ? NOTE[pc(val - 1)] : 'none';
      if (did === 'hm_mode') text = MODES[Math.max(0, Math.min(5, Math.round(val) - 1))];
      if (did === 'hm_centre') { text = midiName(val); u = ''; }
      var label = PREFIX[d.group] && d.name.indexOf(d.group) !== 0 ? d.group + ' ' + lower(d.name) : d.name;
      (v[SECTIONS[d.group] || 'setSpace']).push({ name: label, text: text, unit: u, pct: pct((val - d.min) / ((d.max - d.min) || 1)) });
    }

    v.sourceText = source.text || '';
    v.sourceFacts = [
      { name: 'Source', text: source.kind || '–' },
      { name: 'State age', text: auto(source.stateAgeMinutes) + ' min' },
      { name: 'Live inputs', text: auto(source.liveInputs) + ' of ' + auto(source.inputCount) },
      { name: 'Behind the Mac', text: v.delayLabel || '–' },
      { name: 'Output level', text: isNum(now.peakDb) ? fix(now.peakDb, 1) + ' dB' : 'silent' },
      { name: 'Engine load', text: s.engine && isNum(s.engine.load) ? fix(s.engine.load * 100, 0) + ' %' : '–' }
    ];
    return v;
  }

  window.WMUi = { view: view, noteColour: noteColour, empty: EMPTY };
})();
