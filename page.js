/* Weather Machine player page: puts WMUi.view() on the page and wires the controls to window.weatherMachine.
 *
 * Uses only the public API and events from HANDOVER.md (toggle, pause, playing, setVolume, volume, snapshot, status,
 * weathermachine:update, weathermachine:status), so it runs the same with player.js and with mock.js.
 * The page's elements have wm- ids of their own: none of the ids player.js fills in (start, status, chord, camelot,
 * key, keyCamelot, live, volume) exist here, so nothing is written or wired twice.
 *
 * Made for listening in the dark:
 *   text never cuts: when what it says changes, it fades out, changes and fades back in
 *   idle             after body[data-idle-seconds] without touch the text fades away; any touch brings it back
 *   sleep timer      #wm-sleep steps through its data-minutes; the last minute fades the volume down, then it stops
 */
(function () {
  'use strict';

  var ui = window.WMUi;
  function $(id) { return document.getElementById('wm-' + id); }
  function wm() { return window.weatherMachine || null; }
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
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
    return add(el('div', 'row'), head(r.title, r.value, 'row-value'), meter(r.pct), why);
  }
  function moodRow(r) { return add(el('div', 'row'), head(r.name, r.text, ''), meter(r.pct), el('p', '', r.note)); }
  function fact(f) { return add(el('div', 'fact'), el('span', '', f.name), el('span', '', f.text)); }
  function cell(c) {
    var label = add(el('span', 'label'), el('span', '', c.name), c.origin ? el('span', '', c.origin) : null);
    var value = add(el('span', 'value', c.text), c.unit ? el('small', '', ' ' + c.unit) : null);
    return add(el('div', 'cellbox'), label, value, meter(c.pct));
  }
  function picture(p) { return add(el('div', 'cellbox'), add(el('span', 'label'), el('span', '', p.name)), el('span', 'note', p.text)); }
  function trackerRow(r) {
    var cls = (r.current ? 'current' : '') + (r.kind === 'pause' ? ' rest-bar' : '');
    return add(el('div', cls.trim()), el('span', '', r.row), el('span', '', r.mark), el('span', '', r.text));
  }
  function mode(m) { return el('span', m.on ? 'on' : m.asked ? 'asked' : ''); }

  var state = { playing: false, status: 'Loading…', error: false, panel: false, snapshot: null };
  var visual = null, joined = false;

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
    list($('pictures'), v.pictures, picture);
    list($('set-harmony'), v.setHarmony, cell);
    list($('set-tone'), v.setTone, cell);
    list($('set-phrase'), v.setPhrase, cell);
    list($('set-voices'), v.setVoices, cell);
    list($('set-space'), v.setSpace, cell);
    text($('source-text'), v.sourceText);
    list($('source-facts'), v.sourceFacts, fact);
  }

  // The strip. Each line changes on its own (Eirik, 2026-11-29: the whole strip fading at every bar was janky):
  // a line whose meaning changes (a new chord, other weather) fades out, changes and fades in by itself;
  // a line that only counts on (bar 5 of 8, the next chord in 3 bars, the sun's degrees) changes in place.
  var FADE_OUT = 450;
  function lead(v) { v = v.replace(', held', ''); var at = v.indexOf(' · '); return at < 0 ? v : v.slice(0, at); }   // a hold is the same chord
  function swapText(node, value, counts) {
    value = value == null ? '' : String(value);
    if (!node) return;
    var showing = node.wmTarget !== undefined ? node.wmTarget : node.textContent;
    if (showing === value) return;
    node.wmTarget = value;
    if (document.hidden || !showing || !value || (counts && lead(showing) === lead(value))) {
      clearTimeout(node.wmTimer); node.wmTimer = 0;
      node.classList.remove('fading');
      text(node, value);
      return;
    }
    if (node.wmTimer) return;   // already on its way out: it comes back with the newest text
    node.classList.add('fading');
    node.wmTimer = setTimeout(function () {
      node.wmTimer = 0;
      text(node, node.wmTarget);
      node.classList.remove('fading');
    }, FADE_OUT);
  }
  var shownNow = null;
  function renderStrip(v) {
    var now = state.playing && v.ready;
    show($('intro'), !now);
    show($('now'), now);
    text($('intro-line'), state.playing ? state.status : (state.status || 'Press Start to listen.'));
    show($('shaping-group'), v.ready);
    swapText($('light'), v.lightLine, true);
    text($('moment'), v.momentLine);
    show($('moment'), !!v.momentLine);
    swapText($('chord'), v.chordName);
    $('chord').classList.toggle('resting', !!v.resting);
    swapText($('chord-sub'), v.resting ? v.chordLine : [v.chordLine, v.chordCamelot, 'key ' + v.keyLine + (v.keyCamelot ? ' ' + v.keyCamelot : '')].filter(Boolean).join(' · '), true);
    swapText($('bar'), v.patternLabel, true);
    swapText($('weather'), v.weatherLine);
    swapText($('shaping'), v.shaping && v.shaping[0] ? v.shaping[0].text : '');
    if (shownNow !== now) { shownNow = now; fit(); }   // the layout moves only when the strip's content does
  }

  function render() {
    var v = ui.view(state.snapshot, { playing: state.playing, status: state.status });
    var live = state.playing && v.ready && !state.error;
    text($('status'), live ? state.status + ' · ' + v.headline : state.error ? state.status : v.ready ? v.headline : '');
    $('status').classList.toggle('error', !!state.error);
    text($('start'), state.playing ? 'Stop' : 'Start');
    if (!state.playing && idle) wake();                       // when the music stops, the text comes back
    renderStrip(v);
    if (state.panel && v.ready) renderPanel(v);
  }

  // The wheel sits in the middle of the sky that the strip (and the panel, on a wide window) leaves free.
  // The horizon lies just under the top of the strip, so the text rests on the sea.
  function fit() {
    if (!visual) return;
    var W = window.innerWidth, H = window.innerHeight, top = 48;
    var stripH = Math.max(0, $('strip').offsetHeight - 64), rail = state.panel && W >= 900 ? 420 : 0;
    var skyW = W - rail, skyH = H - stripH - top;
    var R = Math.max(48, Math.min(skyW / 2 - 56, skyH / 2 - 60, 250)), horizon = clamp((H - stripH + 10) / H, 0.4, 0.9);
    visual.setOptions({ shape: 'wheel', font: getComputedStyle(document.body).fontFamily, horizon: horizon,
      focusX: skyW / 2 / W, focusY: (top + skyH / 2) / H, wheel: R / Math.min(W, H * horizon) });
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
    fit();
    if (open) { render(); setTimeout(function () { if (state.panel) $('panel-close').focus({ preventScroll: true }); }, 60); }
    else $('panel-open').focus({ preventScroll: true });
  }

  // Idle: after a while without touch the text fades away. The first touch only brings it back.
  var idleMs = Number(document.body.getAttribute('data-idle-seconds') || 60) * 1000, lastTouch = Date.now(), idle = false, wokeAt = 0;
  function wake(e) {
    lastTouch = Date.now();
    if (!idle) return;
    idle = false;
    document.body.classList.remove('idle');
    if (e && (e.type === 'pointerdown' || e.type === 'touchstart')) wokeAt = lastTouch;
  }
  function rest() {
    if (night) return;
    if (idle || !state.playing || state.panel || idleMs <= 0 || Date.now() - lastTouch < idleMs) return;
    idle = true;
    document.body.classList.add('idle');
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  }
  ['pointerdown', 'pointermove', 'touchstart', 'keydown', 'wheel'].forEach(function (name) { window.addEventListener(name, wake, { passive: true, capture: true }); });
  document.addEventListener('focusin', wake);
  document.addEventListener('click', function (e) { if (Date.now() - wokeAt < 600) { e.preventDefault(); e.stopPropagation(); } }, true);

  // Sleep timer: the last minute fades the volume down, then the music stops and the volume is put back.
  var sleepSteps = ($('sleep').getAttribute('data-minutes') || '15,30,45,60,90').split(',').map(Number).filter(function (n) { return n > 0; });
  var sleepStep = -1, sleepEnd = 0, sleepFrom = null;
  function sliderDb() { return Number($('volume').value); }
  function sleepLabel() {
    if (sleepStep < 0) return 'Timer off';
    var left = Math.max(0, sleepEnd - Date.now());
    return 'Timer ' + (left < 60000 ? Math.ceil(left / 1000) + ' s' : Math.ceil(left / 60000) + ' min');
  }
  // Sleep mode (night mode or the timer running): the hourly gong very faint and distant (Eirik).
  function sleepMode() { var p = wm(); if (p && p.setSleep) p.setSleep(night || sleepStep >= 0); }
  function sleepClear() {
    if (sleepFrom !== null && wm()) wm().setVolume(sliderDb());
    sleepStep = -1; sleepFrom = null;
    text($('sleep'), sleepLabel());
    sleepMode();
  }
  function sleepTick() {
    if (sleepStep < 0) return;
    var p = wm(), left = sleepEnd - Date.now(), ramp = Math.min(60000, sleepSteps[sleepStep] * 60000);
    if (left <= 0) {
      if (p && state.playing) Promise.resolve(p.pause()).catch(function () {});
      sleepClear();
      unlockScreen();   // the music is over: the screen may sleep now
      return;
    }
    if (p && state.playing && left < ramp) { sleepFrom = sliderDb(); p.setVolume(-60 + (sleepFrom + 60) * (left / ramp)); }
    text($('sleep'), sleepLabel());
    if (night) text($('night-sleep'), sleepStep >= 0 ? sleepLabel() : '');
  }
  $('sleep').addEventListener('click', function () {
    var next = sleepStep + 1;
    sleepClear();
    if (next < sleepSteps.length) { sleepStep = next; sleepEnd = Date.now() + sleepSteps[next] * 60000; }
    text($('sleep'), sleepLabel());
    sleepMode();
  });

  // Night: the picture alone, full screen where the browser allows it (not on iPhone), the screen kept awake
  // while the music plays. A tap shows the way out for 4 s; Escape or leaving full screen ends it.
  var night = false, wakeLock = null, nightTimer = 0, fullscreenByUs = false;
  function lockScreen() {
    if (!night || wakeLock || !navigator.wakeLock || document.hidden || !state.playing) return;
    navigator.wakeLock.request('screen').then(function (l) {
      wakeLock = l;
      l.addEventListener('release', function () { wakeLock = null; });
    }).catch(function () {});
  }
  function unlockScreen() { if (wakeLock) { wakeLock.release().catch(function () {}); wakeLock = null; } }
  function flashNight() {
    if (!night) return;
    text($('night-sleep'), sleepStep >= 0 ? sleepLabel() : '');
    document.body.classList.add('night-show');
    clearTimeout(nightTimer);
    nightTimer = setTimeout(function () { document.body.classList.remove('night-show'); }, 4000);
  }
  function setNight(on) {
    if (night === on) return;
    night = on;
    sleepMode();
    if (on && state.panel) setPanel(false);
    if (on) { idle = false; document.body.classList.remove('idle'); }
    document.body.classList.toggle('night', on);
    show($('night-bar'), on);
    var root = document.documentElement;
    if (on) {
      var p = wm();
      if (p && !state.playing) Promise.resolve(p.toggle()).catch(function () {});   // night means: play
      var go = root.requestFullscreen || root.webkitRequestFullscreen;
      if (go) { try { var r = go.call(root); fullscreenByUs = true; if (r && r.catch) r.catch(function () { fullscreenByUs = false; }); } catch (e) { fullscreenByUs = false; } }
      lockScreen();
      flashNight();
    } else {
      clearTimeout(nightTimer);
      document.body.classList.remove('night-show');
      unlockScreen();
      var inFull = document.fullscreenElement || document.webkitFullscreenElement;
      var leave = document.exitFullscreen || document.webkitExitFullscreen;
      if (fullscreenByUs && inFull && leave) { try { var q = leave.call(document); if (q && q.catch) q.catch(function () {}); } catch (e) {} }
      fullscreenByUs = false;
      wake();
      $('night').focus({ preventScroll: true });
    }
  }
  function fullscreenChanged() {
    if (night && fullscreenByUs && !(document.fullscreenElement || document.webkitFullscreenElement)) { fullscreenByUs = false; setNight(false); }
  }
  document.addEventListener('fullscreenchange', fullscreenChanged);
  document.addEventListener('webkitfullscreenchange', fullscreenChanged);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) lockScreen(); });
  document.addEventListener('pointerdown', function (e) { if (night && !e.target.closest('#wm-night-exit')) flashNight(); });
  document.addEventListener('keydown', function (e) { if (night && e.key === 'Escape') setNight(false); else if (night) flashNight(); });
  $('night').addEventListener('click', function () { setNight(true); });
  $('night-exit').addEventListener('click', function () { setNight(false); });

  // player.js arrives through the loader, so wait for it.
  function join() {
    var p = wm();
    if (!p || joined) return !!p;
    joined = true;
    $('start').disabled = false;
    applyStatus(p.status && p.status());
    var db = p.volume ? Number(p.volume()) : NaN;
    if (isFinite(db)) { $('volume').value = String(clamp(db, -40, 0)); text($('volume-text'), volumeText(sliderDb())); }
    state.snapshot = p.snapshot ? p.snapshot() : null;
    render();
    return true;
  }

  window.addEventListener('weathermachine:update', function (e) {
    join();
    state.snapshot = e.detail || (wm() && wm().snapshot ? wm().snapshot() : null);
    if (wm() && wm().playing) state.playing = !!wm().playing();
    sleepTick();
    if (!document.hidden) render();
  });
  window.addEventListener('weathermachine:status', function (e) {
    join();
    applyStatus(e.detail);
    if (state.playing) lockScreen(); else unlockScreen();
    render();
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { wake(); render(); } });

  $('start').addEventListener('click', function () {
    var p = wm();
    if (!p) return;
    if (state.playing && sleepStep >= 0) sleepClear();
    Promise.resolve(p.toggle()).catch(function () {});
  });
  $('volume').addEventListener('input', function () {
    text($('volume-text'), volumeText(sliderDb()));
    if (wm() && sleepFrom === null) wm().setVolume(sliderDb());
  });
  $('panel-open').addEventListener('click', function () { setPanel(!state.panel); });
  $('panel-close').addEventListener('click', function () { setPanel(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && state.panel) setPanel(false); });
  window.addEventListener('resize', fit);
  setInterval(function () { rest(); sleepTick(); }, 1000);

  if (window.WMVisual) { visual = window.WMVisual.create($('sky'), null, { shape: 'wheel' }); fit(); }
  render();
  if (!join()) { var wait = setInterval(function () { if (join()) clearInterval(wait); }, 100); }
})();
