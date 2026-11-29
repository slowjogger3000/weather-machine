/* Weather Machine player page: puts WMUi.view() on the page and wires the controls to window.weatherMachine.
 *
 * Uses only the public API and events from HANDOVER.md (start/pause/toggle, playing, setVolume, volume, snapshot,
 * status, weathermachine:update, weathermachine:status), so it runs the same with player.js and with mock.js.
 * The page's elements have wm- ids of their own: none of the ids player.js fills in (start, status, chord,
 * camelot, key, keyCamelot, live, volume) exist here, so nothing is written or wired twice.
 */
(function () {
  'use strict';

  var ui = window.WMUi;
  function $(id) { return document.getElementById('wm-' + id); }
  function wm() { return window.weatherMachine || null; }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function add(parent) { for (var i = 1; i < arguments.length; ++i) if (arguments[i]) parent.appendChild(arguments[i]); return parent; }
  function text(node, value) { value = value == null ? '' : String(value); if (node && node.textContent !== value) node.textContent = value; }
  function show(node, on) { if (node && node.hidden === !!on) node.hidden = !on; }
  // A list is rebuilt only when its content has changed.
  function list(node, items, make) {
    if (!node) return;
    var key = JSON.stringify(items);
    if (node.wmKey === key) return;
    node.wmKey = key;
    node.replaceChildren.apply(node, items.map(make));
  }

  function meter(pct) {
    var m = el('div', 'meter'), bar = el('span');
    m.setAttribute('aria-hidden', 'true');
    bar.style.width = pct;
    return add(m, bar);
  }
  function head(title, value, cls) { return add(el('div', 'row-head'), el('span', 'row-title', title), el('span', cls, value)); }
  function soundRow(r) {
    var why = add(el('dl', 'why'), el('dt', '', 'Driven by'), el('dd', '', r.driver), el('dt', '', 'In the picture'), el('dd', '', r.picture));
    return add(el('div', 'row'), head(r.title, r.value, 'row-value mono'), meter(r.pct), why);
  }
  function moodRow(r) { return add(el('div', 'row'), head(r.name, r.text, 'mono'), meter(r.pct), el('p', '', r.note)); }
  function fact(f) { return add(el('div', 'fact'), el('span', '', f.name), el('span', '', f.text)); }
  function cell(c) {
    var label = add(el('span', 'label'), el('span', '', c.name), c.origin ? el('span', '', c.origin) : null);
    var value = add(el('span', 'value', c.text), c.unit ? el('small', '', ' ' + c.unit) : null);
    return add(el('div', 'cellbox'), label, value, meter(c.pct));
  }
  function trackerRow(r) {
    var cls = (r.current ? 'current' : '') + (r.kind === 'pause' ? ' pause-bar' : '');
    return add(el('div', cls.trim()), el('span', '', r.row), el('span', '', r.mark), el('span', '', r.text));
  }
  function note(n) {
    var dot = el('span', 'dot');
    dot.setAttribute('aria-hidden', 'true');
    dot.style.background = n.colour;
    dot.style.boxShadow = '0 0 10px ' + n.colour;
    return add(el('span', 'note'), dot, document.createTextNode(n.name));
  }
  function mode(m) { return el('span', m.on ? 'on' : m.asked ? 'asked' : ''); }
  // Pattern bars are updated in place so the current bar eases from one to the next.
  function bars(node, items) {
    while (node.children.length > items.length) node.removeChild(node.lastChild);
    while (node.children.length < items.length) node.appendChild(el('span', 'cell'));
    for (var i = 0; i < items.length; ++i) {
      var cls = 'cell' + (items[i].kind === 'chord' ? ' chord-bar' : items[i].kind === 'hold' ? ' hold-bar' : '') + (items[i].current ? ' current' : '');
      if (node.children[i].className !== cls) node.children[i].className = cls;
    }
  }

  var state = { playing: false, status: 'Loading…', error: false, panel: false, snapshot: null };
  var visual = null, joined = false, night = false;

  function renderPanel(v) {
    list($('sound'), v.sound, soundRow);
    list($('mood'), v.mood, moodRow);
    text($('mode-now'), v.modeNow);
    list($('modes'), v.modes, mode);
    list($('key-facts'), v.keyFacts, fact);
    list($('tracker'), v.tracker, trackerRow);
    list($('phrase-facts'), v.phraseFacts, fact);
    list($('in-weather'), v.inWeather, cell);
    list($('in-earth'), v.inEarth, cell);
    list($('in-sky'), v.inSky, cell);
    list($('set-harmony'), v.setHarmony, cell);
    list($('set-tone'), v.setTone, cell);
    list($('set-phrase'), v.setPhrase, cell);
    list($('set-voices'), v.setVoices, cell);
    list($('set-space'), v.setSpace, cell);
    text($('source-text'), v.sourceText);
    list($('source-facts'), v.sourceFacts, fact);
  }

  function render() {
    var v = ui.view(state.snapshot, { playing: state.playing, status: state.status });
    var now = state.playing && v.ready;
    text($('status'), state.status);
    $('status').classList.toggle('error', !!state.error);
    text($('start'), state.playing ? 'Pause' : 'Start');
    text($('headline'), v.headline);
    text($('live'), [v.liveLabel, v.delayLabel].filter(Boolean).join(' · '));
    show($('intro'), !now);
    show($('now'), now);
    show($('weather'), v.ready);
    if (!v.ready) return;
    text($('light'), v.lightLine);
    text($('moment'), v.momentLine);
    show($('moment'), !!v.momentLine);
    text($('chord'), v.chordName);
    text($('camelot'), v.chordCamelot);
    show($('camelot'), v.hasCamelot);
    text($('chord-line'), v.chordLine);
    list($('notes'), v.notes, note);
    text($('key'), v.keyLine);
    text($('key-camelot'), v.keyCamelot);
    text($('transition'), v.transition);
    bars($('pattern'), v.pattern);
    text($('pattern-label'), v.patternLabel);
    text($('weather-line'), v.weatherLine);
    list($('shaping'), v.shaping, function (s) { return el('p', '', s.text); });
    if (state.panel) renderPanel(v);
  }

  function applyStatus(d) {
    if (!d) return;
    state.status = d.text || '';
    state.error = !!d.error;
    state.playing = !!d.playing;
  }

  function volumeText(db) { return (db < 0 ? '−' : '') + Math.abs(db).toFixed(1) + ' dB'; }

  function setPanel(open) {
    state.panel = open;
    var panel = $('panel');
    panel.classList.toggle('open', open);
    panel.inert = !open;
    document.body.classList.toggle('panel-open', open);
    $('panel-open').setAttribute('aria-expanded', String(open));
    if (open) { render(); setTimeout(function () { if (state.panel) $('panel-close').focus({ preventScroll: true }); }, 60); }
    else $('panel-open').focus({ preventScroll: true });
  }

  function fit() { if (visual) visual.setOptions({ horizon: night || window.innerWidth >= 900 ? 0.62 : 0.5 }); }

  // player.js arrives through the loader, so wait for it.
  function join() {
    var p = wm();
    if (!p || joined) return !!p;
    joined = true;
    $('start').disabled = false;
    applyStatus(p.status && p.status());
    var db = p.volume ? Number(p.volume()) : NaN;
    if (isFinite(db)) { $('volume').value = String(Math.max(-40, Math.min(0, db))); text($('volume-text'), volumeText(Number($('volume').value))); }
    state.snapshot = p.snapshot ? p.snapshot() : null;
    render();
    return true;
  }

  window.addEventListener('weathermachine:update', function (e) {
    join();
    state.snapshot = e.detail || (wm() && wm().snapshot ? wm().snapshot() : null);
    if (wm() && wm().playing) state.playing = !!wm().playing();
    if (!document.hidden) render();
  });
  window.addEventListener('weathermachine:status', function (e) {
    join();
    var was = state.playing;
    applyStatus(e.detail);
    if (was && !state.playing && sleep.end && !sleep.fading) stopSleep(true);   // paused by hand: the timer goes too
    if (state.playing && night) lockScreen();
    render();
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) render(); });

  $('start').addEventListener('click', function () {
    var p = wm();
    if (!p) return;
    Promise.resolve(p.toggle()).catch(function () {});
  });
  $('volume').addEventListener('input', function () {
    var db = Number($('volume').value);
    text($('volume-text'), volumeText(db));
    if (wm()) wm().setVolume(db);
  });
  $('panel-open').addEventListener('click', function () { setPanel(!state.panel); });
  $('panel-close').addEventListener('click', function () { setPanel(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && state.panel) setPanel(false); });
  window.addEventListener('resize', fit);

  // ---- Sleep timer: fades the music out so it is gone at the chosen minute, then pauses.
  // Temporary on purpose: not remembered, back to off after it runs or on reload.
  var FADE_MS = 90000;
  var sleep = { end: 0, fading: false, fadeStart: 0, from: 0, timer: null };
  function sleepText() {
    if (!sleep.end) return '';
    if (sleep.fading) return 'fading out';
    return Math.max(1, Math.ceil((sleep.end - Date.now()) / 60000)) + ' min left';
  }
  function showSleep() {
    text($('sleep-left'), sleepText());
    text($('night-sleep'), sleep.end ? 'Sleep: ' + sleepText() : '');
  }
  function stopSleep(restore) {
    clearInterval(sleep.timer);
    if (sleep.fading && restore && wm()) wm().setVolume(sleep.from);
    sleep = { end: 0, fading: false, fadeStart: 0, from: 0, timer: null };
    $('sleep').value = '0';
    showSleep();
  }
  function tickSleep() {
    var p = wm();
    if (!p || !sleep.end) return;
    var now = Date.now();
    if (!sleep.fading && now >= sleep.end - FADE_MS) {
      sleep.fading = true;
      sleep.fadeStart = now;
      sleep.from = Number(p.volume());
      clearInterval(sleep.timer);
      sleep.timer = setInterval(tickSleep, 250);
    }
    if (sleep.fading) {
      var t = (now - sleep.fadeStart) / FADE_MS;
      if (t >= 1) {
        var from = sleep.from;
        Promise.resolve(p.pause()).catch(function () {}).then(function () { p.setVolume(from); });   // the next Start plays at the old volume
        clearInterval(sleep.timer);
        sleep = { end: 0, fading: false, fadeStart: 0, from: 0, timer: null };
        $('sleep').value = '0';
        unlockScreen();   // the screen may sleep now
        showSleep();
        return;
      }
      var gain = (1 - t) * (1 - t);   // even to the ear: slow at first, then away
      p.setVolume(Math.max(-60, sleep.from + 20 * Math.log10(Math.max(gain, 0.001))));
    }
    showSleep();
  }
  $('sleep').addEventListener('change', function () {
    var minutes = Number($('sleep').value);
    stopSleep(true);
    if (!(minutes > 0)) return;
    $('sleep').value = String(minutes);
    sleep.end = Date.now() + minutes * 60000;
    sleep.timer = setInterval(tickSleep, 1000);
    var p = wm();
    if (p && !state.playing) Promise.resolve(p.start()).catch(function () {});   // a timer means: play until then
    tickSleep();
  });

  // ---- Night mode: the picture alone, full screen where the browser allows it, the screen kept awake.
  var wakeLock = null, nightTimer = null, fullscreenByUs = false;
  function lockScreen() {
    if (!night || wakeLock || !navigator.wakeLock || document.hidden) return;
    navigator.wakeLock.request('screen').then(function (l) {
      wakeLock = l;
      l.addEventListener('release', function () { wakeLock = null; });
    }).catch(function () {});
  }
  function unlockScreen() { if (wakeLock) { wakeLock.release().catch(function () {}); wakeLock = null; } }
  function flashNightBar() {
    if (!night) return;
    showSleep();
    document.body.classList.add('night-show');
    clearTimeout(nightTimer);
    nightTimer = setTimeout(function () { document.body.classList.remove('night-show'); }, 4000);
  }
  function setNight(on) {
    if (night === on) return;
    night = on;
    if (on && state.panel) setPanel(false);
    document.body.classList.toggle('night', on);
    show($('night-bar'), on);
    fit();
    var root = document.documentElement;
    if (on) {
      var p = wm();
      if (p && !state.playing) Promise.resolve(p.start()).catch(function () {});
      var go = root.requestFullscreen || root.webkitRequestFullscreen;
      if (go) { try { var r = go.call(root); fullscreenByUs = true; if (r && r.catch) r.catch(function () { fullscreenByUs = false; }); } catch (e) { fullscreenByUs = false; } }
      if (state.playing) lockScreen();
      flashNightBar();
    } else {
      clearTimeout(nightTimer);
      document.body.classList.remove('night-show');
      unlockScreen();
      var inFull = document.fullscreenElement || document.webkitFullscreenElement;
      var leave = document.exitFullscreen || document.webkitExitFullscreen;
      if (fullscreenByUs && inFull && leave) { try { var q = leave.call(document); if (q && q.catch) q.catch(function () {}); } catch (e) {} }
      fullscreenByUs = false;
      $('night').focus({ preventScroll: true });
    }
  }
  function fullscreenChanged() {
    if (night && fullscreenByUs && !(document.fullscreenElement || document.webkitFullscreenElement)) { fullscreenByUs = false; setNight(false); }
  }
  document.addEventListener('fullscreenchange', fullscreenChanged);
  document.addEventListener('webkitfullscreenchange', fullscreenChanged);
  document.addEventListener('visibilitychange', function () { if (!document.hidden && night && state.playing) lockScreen(); });
  document.addEventListener('pointerdown', function (e) { if (night && !e.target.closest('#wm-night-exit')) flashNightBar(); });
  document.addEventListener('keydown', function (e) { if (night && e.key === 'Escape') setNight(false); else if (night) flashNightBar(); });
  $('night').addEventListener('click', function () { setNight(true); });
  $('night-exit').addEventListener('click', function () { setNight(false); });

  if (window.WMVisual) { visual = window.WMVisual.create($('sky')); fit(); }
  render();
  if (!join()) { var wait = setInterval(function () { if (join()) clearInterval(wait); }, 100); }
})();
