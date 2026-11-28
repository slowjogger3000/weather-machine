// The player's helper: runs the engine's decisions (no sound) from a base to the point where the
// audio thread takes over, and hands back that state. Runs in a Web Worker (sync.js) so a long
// catch-up never holds up the sound; node runs it in the tests.

// The module imports a few WASI stdio calls that libc++ only uses before an abort: no-ops.
export function stubImports(module) {
  const imports = {};
  for (const { module: name, name: field, kind } of WebAssembly.Module.imports(module)) {
    if (kind !== 'function') throw new Error(`Unexpected import ${name}.${field}`);
    (imports[name] ??= {})[field] = () => 0;
  }
  return imports;
}

export class Helper {
  constructor(wasmBytes, configs) {
    const module = new WebAssembly.Module(wasmBytes);
    this.w = new WebAssembly.Instance(module, stubImports(module)).exports;
    this.w._initialize?.();
    this.w.wmw_init(0, 0);
    const memory = this.w.memory.buffer;
    this.text = new Uint8Array(memory, this.w.wmw_text(), this.w.wmw_text_capacity());
    this.params = new Float32Array(memory, this.w.wmw_params(), this.w.wmw_param_count());
    this.inputs = new Float32Array(memory, this.w.wmw_inputs(), this.w.wmw_input_count());
    // The tables once: every later wmw_init starts from them.
    for (const { name, text } of configs) {
      this.writeText(name);
      this.writeText(text, 64);
      if (this.w.wmw_load_config() !== 0) throw new Error(`Config ${name} refused: ${this.readText(this.text.indexOf(0))}`);
    }
  }

  writeText(s, offset = 0) {
    const bytes = new TextEncoder().encode(s);
    if (offset + bytes.length + 1 > this.text.length) throw new Error('Text too large');
    this.text.set(bytes, offset);
    this.text[offset + bytes.length] = 0;
  }

  readText(length) {
    return new TextDecoder().decode(this.text.subarray(0, length));
  }

  // job: { base: { kind, at, seed, state }, params (Float32Array), atBase (inputs), after: [{ at, values }],
  //        until (ms), latest (true: the last bar start at or before until; false: the first at or after) }
  // Returns { json, at, ranMs }.
  run(job) {
    const w = this.w;
    const seed = job.base.kind === 'cold' ? job.base.seed : 1;
    w.wmw_set_clock(job.base.at / 1000);   // before wmw_init, which takes the clock
    w.wmw_init(Math.floor(seed / 2 ** 32), seed >>> 0);
    this.params.set(job.params);
    this.inputs.set(job.atBase);
    w.wmw_set_inputs();
    const began = w.wmw_piece_time();
    if (job.base.kind === 'state') {
      this.writeText(JSON.stringify(job.base.state));
      if (w.wmw_sync(job.base.at, 0) < 0) throw new Error(`State refused: ${this.readText(this.text.indexOf(0))}`);
    }
    // Timed inputs up to the hand-over go in on the way; the audio thread queues the later ones.
    for (const e of job.after) {
      if (e.at > job.until) break;
      w.wmw_catch_up(e.at - 1, 24 * 3600000);
      this.inputs.set(e.values);
      w.wmw_queue_inputs(e.at);
    }
    w.wmw_catch_up(job.until, 24 * 3600000);
    let state = this.save();
    // The first bar at or after the hand-over: run on a second at a time until one has started.
    for (let guard = 0; !job.latest && (!state || Number(state.at) < job.until) && guard < 600; ++guard) {
      w.wmw_catch_up(w.wmw_piece_time() + 1000, 24 * 3600000);
      state = this.save();
    }
    if (!state) throw new Error('No bar has started yet');
    return { json: JSON.stringify(state), at: Number(state.at), ranMs: w.wmw_piece_time() - began };
  }

  save() {
    const n = this.w.wmw_save_state();
    if (n <= 0) return null;
    const state = JSON.parse(this.readText(n));
    return state.checkpoint ? state : null;
  }
}
