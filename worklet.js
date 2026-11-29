// The audio thread of the web pages: the Weather Machine engine (WebAssembly) in an AudioWorklet.
// The page sends parameter values; this sends back monitor values and the decision log.
// The player (web/player) also sends states to take at a set time (sync), timed inputs and the
// listener's volume; it gets back the engine's piece time and the chord's names.

const MONITOR_INTERVAL_SECONDS = 1 / 4;

class WeatherMachineProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { wasm, params, configs, seed, clockMs } = options.processorOptions;
    if (sampleRate !== 48000) {
      this.port.postMessage({ type: 'error', text: `The engine needs 48 kHz; this context runs at ${sampleRate} Hz.` });
    }
    const module = new WebAssembly.Module(wasm);
    this.wasm = new WebAssembly.Instance(module, stubImports(module)).exports;
    this.wasm._initialize?.();
    const w = this.wasm;
    // Memory never grows, so these views stay valid and nothing is allocated per block.
    const memory = w.memory.buffer;
    this.maxBlock = w.wmw_max_block();
    this.params = new Float32Array(memory, w.wmw_params(), w.wmw_param_count());
    this.left = new Float32Array(memory, w.wmw_left(), this.maxBlock);
    this.right = new Float32Array(memory, w.wmw_right(), this.maxBlock);
    this.monitor = new Float32Array(memory, w.wmw_monitor(), w.wmw_monitor_count());
    this.text = new Uint8Array(memory, w.wmw_text(), w.wmw_text_capacity());
    this.params.set(params);
    // The bar grid follows wall-clock time (UTC), so every player is on the same bar. The clock goes
    // in before wmw_init, which takes it; the player runs a little behind the wall clock.
    w.wmw_set_clock((clockMs ?? Date.now()) / 1000);
    w.wmw_init(Math.floor(seed / 2 ** 32), seed >>> 0);
    this.pattern = new Int32Array(memory, w.wmw_pattern(), w.wmw_pattern_count());
    this.mood = new Float32Array(memory, w.wmw_mood(), w.wmw_mood_count());
    for (const { name, text } of configs) this.loadConfig(name, text);
    const chords = configs.find((c) => c.name === 'chords');
    this.chordKinds = chords ? JSON.parse(chords.text).chords.map((k) => k.intervals) : [];
    this.inputs = new Float32Array(memory, w.wmw_inputs(), w.wmw_input_count());
    this.ints = new Int32Array(memory, w.wmw_ints(), 16);
    this.master = null;   // the listener's volume, kept over every state's own
    this.masterIndex = options.processorOptions.masterIndex ?? 0;
    this.local = new Map();   // this listener's own settings (gong offset, sleep mode): kept over the Mac's params
    this.pendingSync = null;
    this.chordKey = '';
    this.chord = null;
    this.peak = 0;
    this.sinceMonitor = 0;
    this.busyMs = 0;
    // performance.now() is missing in some worklet scopes; Date.now() is coarse but averages out.
    this.clock = globalThis.performance?.now ? () => globalThis.performance.now() : () => Date.now();
    this.report = { type: 'monitor', values: new Float32Array(this.monitor.length), log: '', load: 0, pattern: new Int32Array(this.pattern.length), mood: new Float32Array(this.mood.length), pieceTime: 0, chord: null, place: '' };
    this.port.onmessage = ({ data }) => {
      if (data.type === 'params') this.setParams(data.values);
      else if (data.type === 'master') { this.master = data.value; this.params[this.masterIndex] = data.value; }
      else if (data.type === 'local') { this.local.set(data.index, data.value); this.params[data.index] = data.value; }
      else if (data.type === 'sync') this.pendingSync = data;
      else if (data.type === 'inputs') {
        this.inputs.set(data.values);
        if (w.wmw_queue_inputs(data.at) !== 0) this.port.postMessage({ type: 'error', text: 'Timed inputs dropped: the queue is full' });
      }
    };
  }

  setParams(values) {
    this.params.set(values);
    if (this.master !== null) this.params[this.masterIndex] = this.master;
    for (const [index, value] of this.local) this.params[index] = value;
  }

  // A state from the player's helper: taken at its time (or now), then run on to this engine's own
  // piece time, so the timeline stays this player's.
  takeSync() {
    const sync = this.pendingSync;
    this.pendingSync = null;
    this.setParams(sync.params);
    const bytes = utf8(sync.json);
    if (bytes.length + 1 > this.text.length) return this.port.postMessage({ type: 'error', text: 'State too large' });
    this.text.set(bytes, 0);
    this.text[bytes.length] = 0;
    // Timed inputs after the state's time go in first: taking the state keeps the later ones.
    for (const e of sync.inputs ?? []) {
      this.inputs.set(e.values);
      this.wasm.wmw_queue_inputs(e.at);
    }
    const own = this.wasm.wmw_piece_time();
    const began = this.clock();
    const advanced = this.wasm.wmw_sync(own, 6 * 3600000);
    if (advanced < 0) return this.port.postMessage({ type: 'error', text: `State refused: ${this.readText(this.text.indexOf(0))}` });
    this.port.postMessage({ type: 'synced', at: sync.at, id: sync.id, caughtUpMs: advanced, tookMs: this.clock() - began, pieceTime: this.wasm.wmw_piece_time() });
  }

  // The chord's names (core/Theory: standard and Camelot), worked out when the chord changes.
  chordNames() {
    const [kind, root, key, mode] = [this.monitor[5], this.monitor[6], this.monitor[7], this.monitor[8]].map(Math.round);
    const id = `${kind} ${root} ${key} ${mode}`;
    if (id === this.chordKey) return this.chord;
    this.chordKey = id;
    const intervals = this.chordKinds[kind];
    if (kind < 0 || !intervals) return (this.chord = null);
    this.ints[0] = Math.min(intervals.length, 15);
    for (let i = 0; i < this.ints[0]; ++i) this.ints[i + 1] = intervals[i];
    const [name, camelot, keyName, modeName, keyCamelot] = this.readUtf8(this.wasm.wmw_chord_text(root, key, mode)).split('|');
    return (this.chord = { name, camelot, key: keyName, mode: modeName, keyCamelot });
  }

  // TextEncoder and TextDecoder are missing in some worklet scopes, so bytes are copied by hand (ASCII and UTF-8 safe).
  loadConfig(name, text) {
    this.text.fill(0, 0, 64);
    for (let i = 0; i < name.length && i < 63; ++i) this.text[i] = name.charCodeAt(i);
    const bytes = utf8(text);
    if (bytes.length + 65 > this.text.length) return this.port.postMessage({ type: 'error', text: `${name} is too large` });
    this.text.set(bytes, 64);
    this.text[64 + bytes.length] = 0;
    const failed = this.wasm.wmw_load_config();
    const message = this.readText(this.text.indexOf(0));
    this.port.postMessage({ type: 'config', name, ok: !failed, text: message });
  }

  readText(length) {
    let s = '';
    for (let i = 0; i < length; ++i) s += String.fromCharCode(this.text[i]);
    return s;
  }

  readUtf8(length) {
    let s = '';
    for (let i = 0; i < length;) {
      const b = this.text[i];
      const extra = b >= 0xf0 ? 3 : b >= 0xe0 ? 2 : b >= 0xc0 ? 1 : 0;
      let c = extra === 0 ? b : b & (0x3f >> extra);
      for (let k = 1; k <= extra; ++k) c = (c << 6) | (this.text[i + k] & 63);
      s += String.fromCodePoint(c);
      i += extra + 1;
    }
    return s;
  }

  process(inputs, outputs) {
    const channels = outputs[0];
    const frames = channels[0].length;
    if (this.pendingSync && (this.pendingSync.now || this.wasm.wmw_piece_time() >= this.pendingSync.at)) this.takeSync();
    const began = this.clock();
    for (let start = 0; start < frames; start += this.maxBlock) {
      const count = Math.min(this.maxBlock, frames - start);
      this.wasm.wmw_process(count);
      channels[0].set(count === this.maxBlock ? this.left : this.left.subarray(0, count), start);
      if (channels.length > 1) channels[1].set(count === this.maxBlock ? this.right : this.right.subarray(0, count), start);
      this.peak = Math.max(this.peak, this.monitor[0], this.monitor[1]);
    }
    this.busyMs += this.clock() - began;
    this.sinceMonitor += frames / sampleRate;
    if (this.sinceMonitor >= MONITOR_INTERVAL_SECONDS) this.publish();
    return true;
  }

  publish() {
    this.report.values.set(this.monitor);
    this.report.values[0] = this.peak;
    this.report.values[1] = this.peak;
    this.wasm.wmw_read_pattern();
    this.report.pattern.set(this.pattern);
    this.wasm.wmw_read_mood();
    this.report.mood.set(this.mood);
    this.report.pieceTime = this.wasm.wmw_piece_time();
    this.report.chord = this.chordNames();
    const placeLength = this.wasm.wmw_place ? this.wasm.wmw_place() : 0;
    this.report.place = placeLength > 0 ? this.readUtf8(placeLength) : '';
    const length = this.wasm.wmw_read_log();
    this.report.log = length > 0 ? this.readText(length) : '';
    // Share of the available time the engine used: 1 means it can only just keep up.
    this.report.load = this.busyMs / (1000 * this.sinceMonitor);
    this.busyMs = 0;
    this.port.postMessage(this.report);
    this.peak = 0;
    this.sinceMonitor = 0;
  }
}

// The module imports a few WASI stdio calls that libc++ only uses to print before an abort.
// Nothing is printed in normal running, so each becomes a no-op returning 0.
function stubImports(module) {
  const imports = {};
  for (const { module: name, name: field, kind } of WebAssembly.Module.imports(module)) {
    if (kind !== 'function') throw new Error(`Unexpected import ${name}.${field}`);
    (imports[name] ??= {})[field] = () => 0;
  }
  return imports;
}

function utf8(text) {
  const bytes = [];
  for (const ch of text) {
    let c = ch.codePointAt(0);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(bytes);
}

registerProcessor('weather-machine', WeatherMachineProcessor);
