// Everything that shapes the music right now, as one plain object with names and units, built from
// the audio thread's read-out (web/worklet.js publish: monitor, mood, pattern, chord, log) four
// times a second. The page and any visualizer read only this (docs/design/HANDOVER.md has the
// field list). Index layouts: engine/Engine.h (MonitorIndex, MoodIndex, pattern).

export const MODES = ['', 'Phrygian', 'Aeolian', 'Dorian', 'Mixolydian', 'Ionian', 'Lydian'];
export const LIGHT = ['day', 'twilight', 'night', 'deep night'];
export const STAGES = ['none', 'hint', 'pivot', 'arrival'];
export const BAR_KINDS = ['chord', 'hold', 'pause'];
export const SOURCES = ['off', 'sliders', 'scenario', 'replay', 'live'];
const PITCH = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

const MOOD_HEADER = 43;
const MONITOR = { peakL: 0, peakR: 1, voices: 4, chordKind: 5, chordRoot: 6, keyRoot: 7, mode: 8, stage: 9, barKind: 10, position: 11, length: 12 };
const MOOD = {
  source: 0, day: 1, hour: 2, modeTarget: 4, brightness: 5, position: 6, light: 7, family: 8, transition: 9,
  leadIn: 10, weatherSpeed: 11, greyDays: 12, rising: 13, baseRoot: 14, keyRoot: 15, droneRoot: 16,
  daySteps: 17, dayLevel: 18, moonLevel: 19, nightKey: 20, starField: 21, moment: 22, momentLevel: 23,
  season: 24, summerSide: 25, yearFifths: 26, markedDay: 27, markedLevel: 28,
  solarEclipse: 29, lunarEclipse: 30, supermoon: 31, milkyWay: 32, noctilucent: 33, meteors: 34, constellation: 35,
  retrograde: 36, weekdayRuler: 37, hourRuler: 38, sunSign: 39, moonSign: 40, saros: 41, astrology: 42,
};
export const RULERS = ['sun', 'moon', 'mars', 'mercury', 'jupiter', 'venus', 'saturn'];
export const SIGNS = ['aries', 'taurus', 'gemini', 'cancer', 'leo', 'virgo', 'libra', 'scorpio', 'sagittarius', 'capricorn', 'aquarius', 'pisces'];
export const EXTENSIONS = ['ninth', 'eleventh', 'thirteenth', 'sus', 'sharp_eleventh'];
const ASPECTS = ['conjunction', 'opposition', 'trine', 'square', 'sextile'];
const BODIES = ['mercury', 'venus', 'mars', 'jupiter', 'saturn'];

export const pitchName = (pc) => (Number.isInteger(pc) && pc >= 0 ? PITCH[pc % 12] : null);
export const noteName = (midi) => (midi >= 0 ? `${PITCH[midi % 12]}${Math.floor(midi / 12) - 1}` : null);
const round = (x, d = 3) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);
const db = (x) => (x > 0 ? round(20 * Math.log10(x), 1) : -Infinity);

// Recent sky and phrase events from the decision log (CSV: sample,time_s,event,name,value).
export class EventLog {
  constructor(keep = 40) { this.keep = keep; this.list = []; this.star = null; }
  add(csv, pieceTime) {
    for (const line of csv.split('\n')) {
      const [, , event, name, value] = line.split(',');
      if (!event || event === 'mood' || event === 'weather') continue;
      const v = Number(value);
      if (event === 'star') {   // three lines per star: hr, note, elevation
        if (name === 'hr') this.star = { type: 'star', time: pieceTime, hr: v };
        else if (this.star && name === 'note') { this.star.note = v; this.star.noteName = noteName(v); }
        else if (this.star && name === 'elevation') { this.star.elevation = v; this.push(this.star); this.star = null; }
      } else if (event === 'planet') {
        this.push({ type: 'planet', time: pieceTime, planet: name, note: v, noteName: noteName(v), on: v >= 0 });
      } else if (event === 'bar' && name === 'kind') {
        this.push({ type: 'bar', time: pieceTime, kind: BAR_KINDS[v] ?? String(v) });
      } else if (event === 'pattern' && name === 'family') {
        this.push({ type: 'pattern', time: pieceTime, family: v });
      } else if (event === 'sky') {
        this.push({ type: 'sky', time: pieceTime, name, value: v });
      } else if (event === 'moment') {
        this.push({ type: 'moment', time: pieceTime, start: name === 'start', index: v - 1 });
      } else if (event === 'sky_event' && ASPECTS.includes(name)) {
        this.push({ type: 'aspect', time: pieceTime, aspect: name, pair: v });
      } else if (event === 'sky_event') {
        this.push({ type: 'skyEvent', time: pieceTime, kind: name, note: v, noteName: noteName(v) });
      } else if (event === 'astro') {
        this.push({ type: 'astro', time: pieceTime, name, value: v });
      } else if (event === 'harmony' && name === 'wonder_move') {
        this.push({ type: 'wonder', time: pieceTime, value: v });
      }
    }
  }
  push(e) { this.list.push(e); if (this.list.length > this.keep) this.list.shift(); }
}

// F4: the engine's place (wm_place JSON) as { name, lat, lon, utcOffset }; parsed once per text.
let placeText = null;
let placeValue = null;
function placeOf(text) {
  if (!text) return null;
  if (text !== placeText) {
    placeText = text;
    try {
      const p = JSON.parse(text);
      placeValue = { name: p.name, lat: p.lat, lon: p.lon, utcOffset: p.offset_now ?? p.utc_offset };
    } catch {
      placeValue = null;
    }
  }
  return placeValue;
}

// report: the worklet's monitor message. spec: params.json. context: { delayMs, source, events, familyNames, chordNames, momentNames, calendar }
// calendar: { seasons: [{ id, name }], days: [{ id, name }] } from config/calendar.json
export function snapshot(report, spec, context) {
  const m = report.values, mood = report.mood, p = report.pattern;
  const inputs = {};
  for (const i of spec.inputs) {
    const value = mood[MOOD_HEADER + i.index];
    inputs[i.id] = { name: i.name, value: round(value), unit: i.unit, min: i.min, max: i.max, share: round((value - i.min) / (i.max - i.min)) };
  }
  // What the weather and sky set each setting to now (settings that follow their own value are left out).
  const driven = {};
  const paramsAt = MOOD_HEADER + spec.inputs.length;
  for (const q of spec.params) {
    const value = mood[paramsAt + q.index];
    if (Number.isFinite(value)) driven[q.id] = { name: q.name, group: q.group, value: round(value), unit: q.unit, min: q.min, max: q.max };
  }
  const moodValue = (id) => driven[id]?.value ?? context.params?.[id] ?? spec.params.find((q) => q.id === id)?.default ?? null;

  const chordKind = Math.round(m[MONITOR.chordKind]);
  const barKind = Math.round(m[MONITOR.barKind]);
  const length = p[0];
  const rows = [];
  for (let r = 0; r < length && r < 64; ++r) {
    const at = 8 + r * 10;
    const kind = p[at];
    rows.push({
      kind: BAR_KINDS[kind] ?? 'unused', slot: p[at + 1],
      chord: p[at + 2] >= 0 ? (context.chordNames?.[p[at + 2]] ?? p[at + 2]) : null,
      root: p[at + 2] >= 0 ? pitchName(p[at + 3]) : null,
      notes: Array.from(p.subarray(at + 4, at + 10)).filter((n) => n >= 0),
    });
  }
  const current = rows[p[1]];
  const chord = report.chord;
  return {
    place: placeOf(report.place),
    time: { piece: report.pieceTime, delayMs: context.delayMs, hourUtc: round(mood[MOOD.hour], 2), dayOfYear: Math.round(mood[MOOD.day]) },
    playing: {
      chord: chord && barKind !== 2 ? { name: chord.name, camelot: chord.camelot === '-' ? null : chord.camelot, root: pitchName(Math.round(m[MONITOR.chordRoot])), kind: context.chordNames?.[chordKind] ?? null } : null,
      notes: barKind === 0 || barKind === 1 ? (current?.notes ?? []).map((n) => ({ midi: n, name: noteName(n) })) : [],
      voices: Math.round(m[MONITOR.voices]),
      peakDb: db(Math.max(m[MONITOR.peakL], m[MONITOR.peakR])),
    },
    key: {
      root: chord?.key ?? pitchName(Math.round(m[MONITOR.keyRoot])), mode: MODES[Math.round(m[MONITOR.mode])] ?? null,
      modePosition: Math.round(m[MONITOR.mode]), camelot: chord?.keyCamelot ?? null,
      transition: STAGES[Math.round(m[MONITOR.stage])] ?? 'none',
    },
    bar: {
      kind: BAR_KINDS[barKind] ?? null, position: Math.round(m[MONITOR.position]), patternLength: Math.round(m[MONITOR.length]),
      repeat: p[2], repeats: p[3], family: context.familyNames?.[p[4]] ?? p[4], sequenceLength: p[5], longPause: p[6] === 1,
      seconds: round(p[7] / 100, 2),
    },
    pattern: rows,
    mood: {
      valence: round(moodValue('hm_valence')), tension: round(moodValue('hm_tension')),
      nostalgia: round(moodValue('hm_nostalgia')), wonder: round(moodValue('hm_wonder')),
    },
    light: {
      phase: LIGHT[Math.round(mood[MOOD.light])] ?? null, brightness: round(mood[MOOD.brightness], 2), modeTarget: MODES[Math.round(mood[MOOD.modeTarget])] ?? null,
      sunRising: mood[MOOD.rising] >= 0.5, transitionMinutes: round(mood[MOOD.transition], 1), weatherSpeed: round(mood[MOOD.weatherSpeed], 2),
      greyDays: round(mood[MOOD.greyDays], 1), forecastMode: mood[MOOD.leadIn] > 0 ? MODES[Math.round(mood[MOOD.leadIn])] : null,
    },
    sky: {
      sunElevation: inputs.sun?.value ?? null, sunPeakToday: inputs.sun_peak?.value ?? null,
      moonElevation: inputs.moon_elevation?.value ?? null, moonIllumination: inputs.moon?.value ?? null,
      moonPhase: inputs.moon_phase?.value ?? null,
      baseRoot: pitchName(Math.round(mood[MOOD.baseRoot])), keyRoot: pitchName(Math.round(mood[MOOD.keyRoot])), droneRoot: pitchName(Math.round(mood[MOOD.droneRoot])),
      dayClimb: { level: Math.round(mood[MOOD.dayLevel]), steps: Math.round(mood[MOOD.daySteps]) },
      moonClimb: Math.round(mood[MOOD.moonLevel]), nightKey: mood[MOOD.nightKey] >= 0.5, starField: round(mood[MOOD.starField]),
    },
    // A convergence: a rare meeting of conditions (config/mapping.json "moments") with its own music.
    moment: (() => {
      const index = Math.round(mood[MOOD.moment]) - 1;
      if (index < 0) return null;
      const m = context.momentNames?.[index];
      return { id: m?.id ?? null, name: m?.name ?? null, level: round(mood[MOOD.momentLevel], 2) };
    })(),
    // The calendar (config/calendar.json): the Sámi season, the primstav half, a marked day if one plays.
    calendar: (() => {
      const season = context.calendar?.seasons?.[Math.round(mood[MOOD.season])] ?? null;
      const index = Math.round(mood[MOOD.markedDay]) - 1;
      const day = index >= 0 ? context.calendar?.days?.[index] : null;
      return {
        season: season ? { id: season.id, name: season.name } : null,
        primstav: mood[MOOD.summerSide] >= 0.5 ? 'summer' : 'winter',
        yearFifths: Math.round(mood[MOOD.yearFifths]),
        markedDay: index >= 0 ? { id: day?.id ?? null, name: day?.name ?? null, level: round(mood[MOOD.markedLevel], 2) } : null,
      };
    })(),
    // Phase 10: rare sky events, deep space and the symbolic sky (core/Astro.h). Fractions 0..1.
    space: {
      solarEclipse: round(mood[MOOD.solarEclipse], 2), lunarEclipse: round(mood[MOOD.lunarEclipse], 2),
      supermoon: round(mood[MOOD.supermoon], 2), milkyWay: round(mood[MOOD.milkyWay], 2),
      noctilucent: round(mood[MOOD.noctilucent], 2), meteors: round(mood[MOOD.meteors], 2),
      constellation: ['', 'orion', 'cygnus'][Math.round(mood[MOOD.constellation])] || null,
      yearExtension: EXTENSIONS[Math.round(mood[MOOD.saros])] ?? null,
      comet: (inputs.comet_mag?.value ?? 99) <= 6 ? { ra: inputs.comet_ra?.value ?? null, dec: inputs.comet_dec?.value ?? null, magnitude: inputs.comet_mag.value } : null,
      cosmicRays: inputs.cosmic_rays?.value ?? null,
    },
    astrology: mood[MOOD.astrology] >= 0.5 ? {
      dayRuler: RULERS[Math.round(mood[MOOD.weekdayRuler])] ?? null, hourRuler: RULERS[Math.round(mood[MOOD.hourRuler])] ?? null,
      sunSign: SIGNS[Math.round(mood[MOOD.sunSign])] ?? null, moonSign: SIGNS[Math.round(mood[MOOD.moonSign])] ?? null,
      retrograde: BODIES.filter((_, i) => (Math.round(mood[MOOD.retrograde]) >> i) & 1),
    } : null,
    inputs,
    driven,
    events: context.events?.list ?? [],
    source: context.source ?? null,
    engine: { load: round(report.load, 3), source: SOURCES[Math.round(mood[MOOD.source])] ?? null },
  };
}
