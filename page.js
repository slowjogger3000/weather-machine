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
 *   timer            #wm-sleep steps through its data-minutes; the last minute fades the volume down, then it stops
 *   sleep            #wm-night turns Sleep on and off. On: the picture goes down to a thin ring and one soft light
 *                    over body[data-sleep-dim-minutes], the text leaves after 20 s and comes back dimmer, and the
 *                    timer sets itself. The screen is left to lock by itself: no wake lock.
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
  var visual = null, joined = false, wheelAt = { x: 0, y: 0, r: 0 };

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
    text($('intro-line'), note || (state.playing ? state.status : (state.status || 'Press Start to listen.')));
    show($('shaping-group'), v.ready);
    swapText($('light'), note || v.lightLine, true);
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
    if (!state.playing && idle && !nightOver) wake();          // when the music stops, the text comes back (not after the timer, in Sleep)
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
    var look = { shape: 'wheel', font: getComputedStyle(document.body).fontFamily, horizon: horizon,
      focusX: skyW / 2 / W, focusY: (top + skyH / 2) / H, wheel: R / Math.min(W, H * horizon), sleep: dimLevel() };
    // Asleep with the text gone, the ring rests in the middle of the window.
    if (sleeping && idle) { look.focusX = 0.5; look.focusY = 0.5; look.wheel = Math.max(48, Math.min(W / 2 - 56, H / 2 - 90, 250)) / Math.min(W, H * horizon); }
    wheelAt = { x: look.focusX * W, y: look.focusY * H, r: look.wheel * Math.min(W, H * horizon) };
    visual.setOptions(look);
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
    if (e) nightOver = false;
    if (!idle) return;
    idle = false;
    document.body.classList.remove('idle');
    if (e && (e.type === 'pointerdown' || e.type === 'touchstart')) wokeAt = lastTouch;
    if (sleeping) fit();
  }
  function rest() {
    var after = sleeping ? Math.min(idleMs, 20000) : idleMs;      // in Sleep the text leaves sooner
    if (idle || !state.playing || state.panel || idleMs <= 0 || Date.now() - lastTouch < after) return;
    idle = true;
    document.body.classList.add('idle');
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    if (sleeping) fit();
  }
  ['pointerdown', 'pointermove', 'touchstart', 'keydown', 'wheel'].forEach(function (name) { window.addEventListener(name, wake, { passive: true, capture: true }); });
  document.addEventListener('focusin', wake);
  // A tap in the middle of the circle hides the text and controls; the next tap anywhere brings them back
  // (Eirik, 2026-11-29). That tap is swallowed above, so it only shows them.
  $('sky').addEventListener('click', function (e) {
    var dx = e.clientX - wheelAt.x, dy = e.clientY - wheelAt.y, reach = Math.max(56, wheelAt.r * 0.6);
    if (dx * dx + dy * dy > reach * reach || idle || state.panel || !state.playing) return;
    lastTouch = 0;
    rest();
  });
  document.addEventListener('click', function (e) { if (Date.now() - wokeAt < 600) { e.preventDefault(); e.stopPropagation(); } }, true);

  // Timer: the last minute fades the volume down, then the music stops and the volume is put back.
  var sleepSteps = ($('sleep').getAttribute('data-minutes') || '15,30,45,60,90').split(',').map(Number).filter(function (n) { return n > 0; });
  var sleepStep = -1, sleepEnd = 0, sleepFrom = null;
  function sliderDb() { return Number($('volume').value); }
  function sleepLabel() {
    if (sleepStep < 0) return 'Timer off';
    var left = Math.max(0, sleepEnd - Date.now());
    return 'Timer ' + (left < 60000 ? Math.ceil(left / 1000) + ' s' : Math.ceil(left / 60000) + ' min');
  }
  // Sleep on or the timer running: the hourly gong very faint and distant (Eirik).
  function sleepMode() { var p = wm(); if (p && p.setSleep) p.setSleep(sleeping || sleepStep >= 0); }
  function sleepClear() {
    if (sleepFrom !== null && wm()) wm().setVolume(sliderDb());
    sleepStep = -1; sleepFrom = null; timerByMode = false;
    text($('sleep'), sleepLabel());
    sleepMode();
  }
  function sleepTick() {
    if (sleepStep < 0) return;
    var p = wm(), left = sleepEnd - Date.now(), ramp = Math.min(60000, sleepSteps[sleepStep] * 60000);
    if (left <= 0) {
      // In Sleep the night stays as it is: the picture stays dark and the text stays away until a touch.
      // Set before pause(): the status event may arrive inside that call.
      var wasPlaying = state.playing;
      if (sleeping) { nightOver = true; dimHeld = 1; }
      state.playing = false;
      if (p && wasPlaying) Promise.resolve(p.pause()).catch(function () {});
      sleepClear();
      render();
      return;
    }
    if (p && state.playing && left < ramp) { sleepFrom = sliderDb(); p.setVolume(-60 + (sleepFrom + 60) * (left / ramp)); }
    text($('sleep'), sleepLabel());
  }
  function sleepSet(step) { sleepStep = step; sleepEnd = Date.now() + sleepSteps[step] * 60000; text($('sleep'), sleepLabel()); sleepMode(); }
  $('sleep').addEventListener('click', function () {
    var next = sleepStep + 1;
    sleepClear();
    if (next < sleepSteps.length) sleepSet(next);
    else timerDeclined = true;      // turned off by hand: Sleep does not set it again
  });

  // Sleep, on or off. On: the picture goes down to a thin ring and one soft light over data-sleep-dim-minutes
  // (while the music plays; a stop holds it where it is), the text leaves after 20 s and comes back dimmer,
  // the timer sets itself to data-sleep-minutes, full screen where the browser allows it (not on iPhone).
  // No wake lock: the phone is left to lock its screen (Eirik, 2026-11-29).
  var sleeping = false, dimMs = Math.max(1, Number(document.body.getAttribute('data-sleep-dim-minutes') || 2) * 60000);
  var dimFrom = 0, dimHeld = 0, dimShown = -1, nightOver = false, timerByMode = false, timerDeclined = false;
  var note = '', noteUntil = 0, fullscreenByUs = false;
  var sleepMinutes = Number($('night').getAttribute('data-sleep-minutes') || 45);
  function dimLevel() {
    if (!sleeping) return 0;
    if (!state.playing || !dimFrom) return dimHeld;
    return clamp((Date.now() - dimFrom) / dimMs, 0, 1);
  }
  // The timer step Sleep sets: the first one of at least data-sleep-minutes, else the longest.
  function sleepTimerStep() {
    for (var i = 0; i < sleepSteps.length; ++i) if (sleepSteps[i] >= sleepMinutes) return i;
    return sleepSteps.length - 1;
  }
  function dimTick() {
    if (note && Date.now() > noteUntil) { note = ''; render(); }
    if (sleeping && state.playing) {
      if (!dimFrom) dimFrom = Date.now() - dimHeld * dimMs;      // go on from where a stop left it
      dimHeld = dimLevel();
      if (sleepStep < 0 && !timerDeclined && sleepSteps.length) { sleepSet(sleepTimerStep()); timerByMode = true; }
    } else dimFrom = 0;
    var d = Math.round(dimLevel() * 200) / 200;
    if (d === dimShown) return;
    dimShown = d;
    document.body.style.setProperty('--sleep', String(d));
    if (visual) visual.setOptions({ sleep: d });
  }
  function dimText() { var m = dimMs / 60000; return m >= 1 ? Math.round(m) + ' min' : Math.round(m * 60) + ' s'; }
  function setSleep(on) {
    if (sleeping === on) return;
    sleeping = on;
    if (timerByMode) sleepClear();
    timerDeclined = false; nightOver = false; dimFrom = 0; dimHeld = 0;
    document.body.classList.toggle('sleeping', on);
    $('night').setAttribute('aria-pressed', String(on));
    text($('night-label'), on ? 'Sleep on' : 'Sleep off');
    sleepMode();
    var pl = wm(); if (pl && pl.setSleepSound) pl.setSleepSound(on);
    lastTouch = Date.now();
    var root = document.documentElement;
    if (on) {
      var p = wm();
      if (p && !state.playing) Promise.resolve(p.toggle()).catch(function () {});   // sleep means: play
      var go = root.requestFullscreen || root.webkitRequestFullscreen;
      if (go) { try { var r = go.call(root); fullscreenByUs = true; if (r && r.catch) r.catch(function () { fullscreenByUs = false; }); } catch (e) { fullscreenByUs = false; } }
      var stops = sleepStep >= 0 ? Math.ceil(Math.max(0, sleepEnd - Date.now()) / 60000) : sleepSteps.length ? sleepSteps[sleepTimerStep()] : 0;
      note = 'Sleep on · dark in ' + dimText() + (stops ? ' · music stops in ' + stops + ' min' : '');
      noteUntil = Date.now() + 9000;
    } else {
      note = '';
      var inFull = document.fullscreenElement || document.webkitFullscreenElement;
      var leave = document.exitFullscreen || document.webkitExitFullscreen;
      if (fullscreenByUs && inFull && leave) { try { var q = leave.call(document); if (q && q.catch) q.catch(function () {}); } catch (e) {} }
      fullscreenByUs = false;
    }
    dimTick();
    fit();
    render();
  }
  function fullscreenChanged() { if (!(document.fullscreenElement || document.webkitFullscreenElement)) fullscreenByUs = false; }
  document.addEventListener('fullscreenchange', fullscreenChanged);
  document.addEventListener('webkitfullscreenchange', fullscreenChanged);
  $('night').addEventListener('click', function () { setSleep(!sleeping); });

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
    dimTick();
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
  setInterval(function () { rest(); sleepTick(); dimTick(); }, 1000);

  if (window.WMVisual) { visual = window.WMVisual.create($('sky'), null, { shape: 'wheel' }); fit(); }
  render();
  if (!join()) { var wait = setInterval(function () { if (join()) clearInterval(wait); }, 100); }
})();
