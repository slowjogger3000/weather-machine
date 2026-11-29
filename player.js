// The public player (Phase 7). Reads the Mac's states (state.json on GitHub), has the helper thread
// work out where the piece is, and plays it in an AudioWorklet with the same engine as the Mac.
// No API keys here, and no calls to MET: everything comes from the state file.
//
// The page talks to it through window.weatherMachine (start, pause, setVolume, snapshot, analyser)
// and two window events: "weathermachine:update" (detail: the snapshot, 4 times a second) and
// "weathermachine:status" (detail: { text, error, playing }). Elements with the ids below are filled
// in when they exist, so a new design can keep or drop them. docs/design/HANDOVER.md has the details.
const version = new URL(import.meta.url).search;   // same build as this file
const plan = await import(`./plan.js${version}`);
const { snapshot: describe, EventLog } = await import(`./snapshot.js${version}`);

const $ = (id) => document.getElementById(id);
const setText = (id, text) => { const e = $(id); if (e) e.textContent = text; };
const settings = await (await fetch('config.json', { cache: 'no-store' })).json();
const stateUrl = new URL(new URLSearchParams(location.search).get('state') ?? settings.stateUrl, location.href).href;
const v = (file) => `${file}?v=${settings.build ?? ''}`;   // a new build never mixes with cached files
const spec = await (await fetch(v('params.json'))).json();
const wasmBytes = await (await fetch(v('wm.wasm'))).arrayBuffer();
const configNames = (await (await fetch(v('config/index.json'))).json()).filter((file) => file !== 'live.json');
const configs = await Promise.all(configNames.map(async (file) => ({ name: file.replace(/\.(json|csv)$/, ''), text: await (await fetch(v(`config/${file}`))).text() })));
const masterIndex = spec.params.find((p) => p.id === 'mix_master').index;
const familyNames = (spec.params.find((p) => p.id === 'ph_family')?.labels ?? '').split('|');
const chordNames = (() => { try { return JSON.parse(configs.find((c) => c.name === 'chords').text).chords.map((c) => c.name); } catch { return []; } })();
const calendar = (() => { try { const c = JSON.parse(configs.find((x) => x.name === 'calendar').text); return { seasons: c.seasons.list.map((x) => ({ id: x.id, name: x.name })), days: c.days.map((x) => ({ id: x.id, name: x.name })) }; } catch { return { seasons: [], days: [] }; } })();
const momentNames = (() => { try { return JSON.parse(configs.find((c) => c.name === 'mapping').text).moments.map((m) => ({ id: m.id, name: m.name })); } catch { return []; } })();

let context = null, node = null, helper = null;
let wanted = false;          // the listener pressed Start (and not Pause)
let log = null;              // the last answer from the state store
let clockOffset = null;      // the store's clock minus this device's, in ms
let line = null;             // the base the audio thread plays from: { key, at, handover, base }
let pending = null;          // a helper job under way: { key }
let jobId = 0;
let sentInputs = new Set();
let lastPollOk = 0;
let analyser = null;         // the sound, for visualizers (an AnalyserNode)
let latest = null;           // the last snapshot
const events = new EventLog();
let outGain = null;
let volumeDb = Math.max(-40, Math.min(0, spec.params[masterIndex].default));
let statusNow = { text: 'Loading…', error: false, playing: false };

function status(text, isError = false) {
  statusNow = { text, error: isError, playing: wanted };
  setText('status', text);
  $('status')?.classList.toggle('error', isError);
  dispatchEvent(new CustomEvent('weathermachine:status', { detail: statusNow }));
}

// This listener's own engine settings, kept over the Mac's: the gong strikes early by the player's
// delay so it sounds on the true hour, and sleep mode makes it faint and far away.
const local = new Map();
function setLocal(id, value) {
  const p = spec.params.find((q) => q.id === id);
  if (!p) return;
  local.set(p.index, value);
  node?.port.postMessage({ type: 'local', index: p.index, value });
}
setLocal('gg_offset_s', plan.DELAY_MS / 1000);
function setSleep(on) { setLocal('gg_sleep', on ? 1 : 0); }
function setSleepSound(on) { setLocal('mix_sleep', on ? 1 : 0); }   // quieter and darker over 2 min

function master() {
  return volumeDb;
}

function setVolume(db) {
  volumeDb = Math.max(-60, Math.min(0, Number(db)));
  if ($('volume') && Number($('volume').value) !== volumeDb) $('volume').value = String(volumeDb);
  node?.port.postMessage({ type: 'master', value: volumeDb });
}

// ---------------------------------------------------------------- the state store

async function poll() {
  try {
    const sent = Date.now();
    // One address a minute, shared by every listener: fresher than the 5-minute cache where the
    // server keys on it, and no more requests than one a minute per cache.
    const reply = await fetch(`${stateUrl}?t=${Math.floor(sent / 60000)}`, { cache: 'no-store' });
    if (!reply.ok && reply.status !== 404) throw new Error(`state file ${reply.status}`);
    const body = reply.ok ? await reply.json() : { states: [], fallback: [] };   // 404: nothing written yet
    // The server's clock, when the browser lets the page see its Date (whole seconds only).
    const date = Date.parse(reply.headers.get('Date') ?? '');
    if (Number.isFinite(date)) {
      const offset = date + 500 - (sent + Date.now()) / 2;
      clockOffset = clockOffset === null ? offset : clockOffset + 0.2 * (offset - clockOffset);
    }
    log = body;
    lastPollOk = Date.now();
    plan_();
  } catch (error) {
    if (!log) status(`Cannot read the state file (${error.message}). Trying again.`, true);
  }
  showLive();
}

const refused = new Set();   // state keys this build's engine would not load

function now() {
  return plan.playerTime(Date.now(), clockOffset ?? 0);
}

// Is a new base due (a new Mac state, or a fresh start), and is it not already being worked out?
function plan_() {
  if (!wanted || !log || !helper?.ready || !node) return;
  const P = now();
  const first = line === null;
  const usable = plan.withoutRefused(log, refused);
  const base = first ? plan.chooseJoin(usable, P) : plan.chooseBase(usable, P);
  if (line?.key === base.key || pending?.key === base.key) return sendInputs();
  const { atBase, after } = plan.inputTimeline(usable, base, spec.inputs);
  const params = plan.paramVector(spec, base, master());
  const until = plan.switchTime(base, P, first);
  const id = ++jobId;
  pending = { key: base.key, id, base, params, first };
  helper.worker.postMessage({ type: 'job', id, job: { base, params, atBase, after, until, latest: first } });
  if (first) status('Joining the piece…');
}

function onHelper({ data }) {
  if (data.type === 'ready') { helper.ready = true; return plan_(); }
  if (!pending || data.id !== pending.id) return;
  const job = pending;
  pending = null;
  if (data.type === 'failed') {
    // A state from an older build: leave it out and plan again (a fresh start if no state is left).
    if (job.base.kind === 'state' && !refused.has(job.base.key)) {
      refused.add(job.base.key);
      console.warn(`Weather Machine: state ${job.base.key} refused (${data.text}); planning without it`);
      return plan_();
    }
    return status(`Could not join: ${data.text}`, true);
  }
  // Timed inputs after the state's time travel with it (the helper may hand back an earlier bar).
  const { after } = plan.inputTimeline(plan.withoutRefused(log, refused), job.base, spec.inputs);
  const inputs = after.filter((e) => e.at > data.at).slice(0, 8);
  node.port.postMessage({ type: 'sync', id: data.id, json: data.json, at: data.at, params: job.params, now: job.first, inputs });
  line = { key: job.base.key, base: job.base, handover: data.at, takenAt: null };
  sentInputs = new Set(inputs.map((e) => e.at));
}

// Timed inputs after the hand-over go to the audio thread, which takes them at their time.
function sendInputs() {
  if (!line || !log) return;
  const { after } = plan.inputTimeline(plan.withoutRefused(log, refused), line.base, spec.inputs);
  for (const e of after) {
    if (e.at <= line.handover || sentInputs.has(e.at) || sentInputs.size >= 8) continue;
    sentInputs.add(e.at);
    node.port.postMessage({ type: 'inputs', at: e.at, values: e.values });
  }
}

// ---------------------------------------------------------------- what is playing

const INPUT_LINE = [['temperature', '°C', 0], ['wind', 'm/s', 0], ['cloud_low', '% low cloud', 0], ['precip', 'mm/h', 1]];
// Where the music's data comes from now, for the page and the snapshot.
function sourceInfo() {
  const states = log?.states ?? [];
  const newest = states[states.length - 1];
  const health = newest?.health ?? {};
  const age = newest ? Math.max(0, now() + plan.DELAY_MS - Number(newest.at)) : null;
  return {
    kind: !newest ? 'own' : age > plan.OLD_STATE_MS ? ((log.fallback ?? []).length ? 'forecast' : 'held') : 'mac',
    macSource: newest?.source ?? null,
    stateAgeMinutes: age === null ? null : Math.round(age / 60000),
    liveInputs: Object.values(health).filter((h) => h === 'live').length,
    inputCount: Object.keys(health).length,
    origins: health,
    forecastEntries: (log?.fallback ?? []).length,
    text: liveText,
  };
}

function showLive() {
  if (!log) return;
  const states = log.states ?? [];
  const newest = states[states.length - 1];
  const P = now();
  let text = '';
  if (!newest) text = 'The Mac has not sent a state yet: the piece runs on its own from the forecast.';
  else {
    const age = Math.max(0, P + plan.DELAY_MS - Number(newest.at));
    const minutes = Math.round(age / 60000);
    const health = newest.health ? Object.values(newest.health) : [];
    const live = health.filter((h) => h === 'live').length;
    const source = newest.source === 'live' ? `Live from Bergen${health.length ? ` (${live} of ${health.length} inputs live)` : ''}` : `The Mac plays ${newest.source ?? 'its simulator'}`;
    if (age > plan.OLD_STATE_MS) {
      const fallback = (log.fallback ?? []).length > 0;
      text = `The Mac has been away for ${minutes >= 120 ? `${Math.round(minutes / 60)} hours` : `${minutes} minutes`}: `
        + (fallback ? 'the piece follows the forecast, with the sun and moon worked out here.' : 'the piece holds the last weather, with the sun and moon worked out here.');
    } else {
      const values = INPUT_LINE.filter(([id]) => newest.inputs?.[id] !== undefined).map(([id, unit, d]) => `${Number(newest.inputs[id]).toFixed(d)} ${unit}`);
      text = `${source}, ${minutes <= 1 ? 'just now' : `${minutes} minutes ago`}. ${values.join(', ')}.`;
    }
  }
  if (lastPollOk && Date.now() - lastPollOk > 5 * plan.POLL_MS) text += ' The state file has not been read for a while.';
  liveText = text;
  setText('live', text);
}

// For checking two players against each other from the console: weatherMachine().
let liveText = '';

function onEngine({ data }) {
  if (data.type === 'monitor') {
    if (data.log) events.add(data.log, data.pieceTime);
    const source = { ...sourceInfo(), text: liveText };
    latest = line?.takenAt ? describe(data, spec, { delayMs: plan.DELAY_MS, source, events, familyNames, chordNames, momentNames, calendar, params: line.base.state?.params }) : null;
    if (latest) dispatchEvent(new CustomEvent('weathermachine:update', { detail: latest }));
    const c = data.chord;
    setText('chord', c ? c.name : (line ? '–' : ''));
    setText('camelot', c && c.camelot !== '-' ? c.camelot : '');
    setText('key', c ? `${c.key} ${c.mode}` : '');
    setText('keyCamelot', c ? c.keyCamelot : '');
    if (latest?.bar.kind === 'pause') setText('chord', 'Pause');
  } else if (data.type === 'synced') {
    if (line) line.takenAt = data.pieceTime;
    if (wanted) status('Playing');
    sendInputs();
  } else if (data.type === 'error') {
    status(data.text, true);
  }
}

// ---------------------------------------------------------------- audio

// iOS: play through the silent switch, and keep playing with the screen locked where Safari allows.
function phoneAudio() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older Safari */ }
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: 'Weather Machine', artist: 'Bergen' });
    navigator.mediaSession.setActionHandler('play', () => setPlaying(true));
    navigator.mediaSession.setActionHandler('pause', () => setPlaying(false));
  }
}

async function start() {
  context = new AudioContext({ sampleRate: spec.sampleRate, latencyHint: 'playback' });
  if (!context.audioWorklet) throw new Error('No sound: this page must be opened over https.');
  if (context.sampleRate !== spec.sampleRate) throw new Error(`This device runs at ${context.sampleRate} Hz; the engine needs ${spec.sampleRate}.`);
  phoneAudio();
  await context.audioWorklet.addModule(v('worklet.js'));
  const params = Float32Array.from(spec.params.map((p) => p.default));   // silent until the first state
  params[masterIndex] = master();
  node = new AudioWorkletNode(context, 'weather-machine', {
    numberOfInputs: 0, outputChannelCount: [2],
    processorOptions: { wasm: wasmBytes, params, configs, seed: 1, clockMs: now(), masterIndex },
  });
  node.port.onmessage = onEngine;
  node.port.postMessage({ type: 'master', value: master() });
  for (const [index, value] of local) node.port.postMessage({ type: 'local', index, value });
  // A gain after the engine, so Stop fades out before the device is suspended: a hard suspend on
  // iPhone left a short high buzz (Eirik, 2026-11-29).
  outGain = context.createGain();
  node.connect(outGain);
  outGain.connect(context.destination);
  analyser = context.createAnalyser();   // a tap for visualizers; it does not change the sound
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.85;
  node.connect(analyser);
  context.onstatechange = () => { if (wanted && context.state !== 'running') status('Paused by the device. Tap Start to go on.'); };
  helper = { worker: new Worker(v('sync.js'), { type: 'module' }), ready: false };
  helper.worker.onmessage = onHelper;
  helper.worker.onerror = (e) => status(`Helper failed: ${e.message}`, true);
  helper.worker.postMessage({ type: 'init', wasm: wasmBytes, configs });
}

async function setPlaying(on) {
  wanted = on;
  setText('start', on ? 'Pause' : 'Start');
  if (on) {
    if (!context) await start();
    await context.resume();
    fadeOut(false);
    status(line ? 'Playing' : 'Joining the piece…');
    plan_();
  } else if (context) {
    await fadeOut(true);
    if (wanted) return;                     // Start again during the fade: setPlaying(true) took over
    await context.suspend();
    status('Paused');
  }
}

// Fade the output down (true) or up (false) over FADE_S; resolves when a fade down is done.
const FADE_S = 0.35;
function fadeOut(down) {
  if (!outGain) return Promise.resolve();
  const g = outGain.gain, t = context.currentTime;
  g.cancelScheduledValues(t);
  g.setValueAtTime(g.value, t);
  g.linearRampToValueAtTime(down ? 0 : 1, t + FADE_S);
  return down ? new Promise((resolve) => setTimeout(resolve, FADE_S * 1000 + 60)) : Promise.resolve();
}

// Back from a call or another app: go on if the listener had it playing.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wanted && context && context.state !== 'running') context.resume().catch(() => {});
});

function play(on) {
  return setPlaying(on).catch((error) => status(error.message ?? String(error), true));
}

// The page's handle on the player (docs/design/HANDOVER.md).
globalThis.weatherMachine = {
  start: () => play(true),          // must come from a tap or click (browsers only start sound then)
  pause: () => play(false),
  toggle: () => play(!wanted),
  playing: () => wanted,
  setVolume,                        // dB, -60 to 0
  setSleep,                         // true: sleep mode (the hourly gong very faint and far)
  setSleepSound,                    // true: Sleep's sound (6 dB quieter, darker on top, over 2 min)
  volume: () => volumeDb,
  snapshot: () => latest,           // null until the first state is playing
  analyser: () => analyser,         // AnalyserNode, null until Start
  status: () => statusNow,
};

$('start')?.addEventListener('click', () => weatherMachine.toggle());
$('volume')?.addEventListener('input', () => setVolume($('volume').value));
if ($('volume')) $('volume').value = String(volumeDb);
setInterval(poll, plan.POLL_MS);
setInterval(plan_, 5000);   // epochs and late states are noticed between polls too
poll();
status('Press Start to listen.');
