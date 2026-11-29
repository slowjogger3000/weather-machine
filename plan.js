// The web player's timing rules (Phase 7), as plain functions so every player works out the same
// thing from the same state log, and node can test them (web/player/test.mjs).
//
// The Mac writes a state (a checkpoint of every decision at a bar start) every 2 minutes into
// state.json on GitHub, which serves it with up to 5 minutes of caching. Players run DELAY_MS behind
// the wall clock, start from a state and run its decisions on; all players on the same state, with
// the same timed inputs, make the same decisions. A new state is taken at the first bar starting
// SWITCH_AFTER_MS after the state's own time, so all players change line at the same bar; a state
// must therefore reach every player within DELAY_MS + SWITCH_AFTER_MS - LEAD_MS (530 s; GitHub's
// cache, the bar and the Mac's 2 minutes take at most about 430 s). A player that sees it late
// joins the same line a little later. While the Mac is away, the players go on from its last state
// with the fallback's timed inputs; after STALE_MS they start afresh every EPOCH_MS from a seed
// that the time gives.

export const DELAY_MS = 240000;
export const SWITCH_AFTER_MS = 300000;
export const LEAD_MS = 10000;          // a switch is never planned sooner than this ahead
export const STALE_MS = 6 * 3600000;
export const EPOCH_MS = 6 * 3600000;
export const POLL_MS = 60000;
export const OLD_STATE_MS = 30 * 60000; // older than this: the page says the piece runs on its own

// Where a new listener joins: the newest state the other players have already switched to, so the
// newcomer plays what they play. With none that old, the newest at or before P.
export function chooseJoin(log, P) {
  const settled = { ...log, states: (log.states ?? []).filter((s) => Number(s?.at) + SWITCH_AFTER_MS <= P) };
  const base = chooseBase(settled, P);
  return base.kind === 'state' ? base : chooseBase(log, P);
}

// The log without the states this build's engine refused (written by an older build): every player
// on the same build drops the same ones, so they still agree on a fresh start.
export function withoutRefused(log, refused) {
  if (!refused?.size) return log;
  return { ...log, states: (log.states ?? []).filter((s) => !refused.has(`state:${s?.at}`)) };
}

// The newest Mac state at or before the player's time P, or a fresh start.
export function chooseBase(log, P) {
  const states = [...(log.states ?? [])].filter((s) => Number.isFinite(Number(s?.at))).sort((a, b) => Number(a.at) - Number(b.at));
  let state = null;
  for (const s of states) if (Number(s.at) <= P) state = s;
  if (state && P - Number(state.at) < STALE_MS) return { kind: 'state', at: Number(state.at), state, key: `state:${state.at}` };
  // Fresh starts at whole epochs after the last state (or since 1970 with none), so all players agree.
  const anchor = state ? Number(state.at) : 0;
  const at = anchor + Math.floor((P - anchor) / EPOCH_MS) * EPOCH_MS;
  return { kind: 'cold', at, state, seed: Math.floor(at / 1000), key: `cold:${at}` };
}

// A full input vector (core/Inputs.h order) from the table's defaults and an object of values by id.
export function inputVector(inputTable, values, from = null) {
  const v = from ? Float32Array.from(from) : Float32Array.from(inputTable.map((i) => i.default));
  for (const i of inputTable) if (Number.isFinite(values?.[i.id])) v[i.index] = values[i.id];
  return v;
}

// The inputs at the base, and the timed inputs after it: the fallback's entries in order, each a full
// vector (the entries only hold what the forecast gives; the rest carries on).
export function inputTimeline(log, base, inputTable) {
  let current = inputVector(inputTable, base.state?.inputs ?? {});
  const entries = [...(log.fallback ?? [])].sort((a, b) => a.at - b.at);
  const after = [];
  for (const e of entries) {
    if (base.state && e.at <= Number(base.state.at)) continue;   // the Mac's state already has it
    current = inputVector(inputTable, e.values, current);
    if (e.at <= base.at) continue;                                // before a fresh start: folded in
    after.push({ at: e.at, values: current });
  }
  // For a fresh start, the inputs in effect at its time.
  let atBase = inputVector(inputTable, base.state?.inputs ?? {});
  for (const e of entries) {
    if (e.at > base.at) break;
    if (base.state && e.at <= Number(base.state.at)) continue;
    atBase = inputVector(inputTable, e.values, atBase);
  }
  return { atBase, after };
}

// The parameter values a player uses: the table's defaults, the Mac's differences, then the
// listener's volume. A fresh start always plays, from live inputs.
export function paramVector(spec, base, master) {
  const v = Float32Array.from(spec.params.map((p) => p.default));
  const diff = base.state?.params ?? {};
  for (const p of spec.params) if (Number.isFinite(diff[p.id])) v[p.index] = diff[p.id];
  const index = (id) => spec.params.find((p) => p.id === id).index;
  // A listener who pressed Start wants sound, whatever the Mac's own Play switch was when it wrote the
  // state (states from a Mac with Play off carry no vo_play, and the default is off: silent players).
  v[index('vo_play')] = 1;
  if (base.kind === 'cold') v[index('wx_source')] = 4;
  v[index('mix_master')] = master;
  return v;
}

// When to take the base: at once for the first one (the player is still silent), else at the first
// bar starting at or after this time.
export function switchTime(base, P, first) {
  if (first) return P;
  return Math.max(base.at + SWITCH_AFTER_MS, P + LEAD_MS);
}

// The player's time: the wall clock (corrected by the server's Date when the browser shows it), minus the delay.
export function playerTime(localNow, offset) {
  return localNow + offset - DELAY_MS;
}
