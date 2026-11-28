// The state file the web player reads (Phase 7): state.json on the "state" branch of the public
// player repository, served by raw.githubusercontent.com (cached up to 5 minutes).
//
//   { states: [Mac state files, oldest first, each with "posted"], fallback: [{ at, values }],
//     forecast: { fetched, lastModified } }
//
// The Mac (app/StateStore.cpp) adds a state every 2 minutes; while it is quiet, a GitHub Actions job
// (fallback.mjs) adds MET Locationforecast values as timed inputs. These are the shared rules; the
// Mac's C++ copy of addState must match them.

export const KEEP_STATES = 8;          // 16 minutes: players need one at least 9 minutes old
export const KEEP_FALLBACK = 150;      // 30 minutes apart: 3 days
export const MAC_QUIET_MS = 10 * 60000;
export const FORECAST_EVERY_MS = 30 * 60000;   // MET: Locationforecast at most every 30 minutes

export const BERGEN = { lat: 60.39, lon: 5.32, altitude: 12 };   // config/live.json "location"
const CLOUD_WEIGHTS = [0.5, 0.3, 0.2];                           // config/mapping.json "cloud_weights"

export function emptyLog() {
  return { states: [], fallback: [], forecast: {} };
}

export function parseLog(text) {
  if (!text) return emptyLog();
  const log = JSON.parse(text);
  return { states: log.states ?? [], fallback: log.fallback ?? [], forecast: log.forecast ?? {} };
}

// A Mac state in: refuses what players cannot use, keeps the newest few, drops the fallback entries
// the state already holds. Returns an error text or null.
export function addState(log, state, now) {
  const at = Number(state?.at);
  if (state?.version !== 4 || typeof state.checkpoint !== 'string' || !Number.isFinite(at)) {
    return 'Needs a version 4 state with a checkpoint (the harmony engine must be playing)';
  }
  if (Math.abs(at - now) > 6 * 3600000) return 'The state is far from the current time: check the Mac clock';
  log.states = log.states.filter((s) => Number(s.at) < at);
  log.states.push({ ...state, posted: now });
  log.states = log.states.slice(-KEEP_STATES);
  log.fallback = log.fallback.filter((f) => f.at > at);
  return null;
}

// While the Mac is quiet, the forecast's slow inputs go to the players as timed inputs. The players
// run on from the Mac's last state with these, the same way, so they stay together.
// Returns { result, changed }.
export async function fallbackStep(log, now, contact, fetcher = fetch) {
  const last = log.states[log.states.length - 1];
  if (last && now - Number(last.posted ?? last.at) < MAC_QUIET_MS) return { result: 'mac', changed: false };
  if (!contact) return { result: 'no contact', changed: false };
  if (log.forecast.fetched && now - log.forecast.fetched < FORECAST_EVERY_MS - 60000) return { result: 'cached', changed: false };
  const url = `https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${BERGEN.lat}&lon=${BERGEN.lon}&altitude=${BERGEN.altitude}`;
  const headers = { 'User-Agent': `WeatherMachine/1.0 ${contact}` };
  if (log.forecast.lastModified) headers['If-Modified-Since'] = log.forecast.lastModified;
  const reply = await fetcher(url, { headers });
  log.forecast.fetched = now;
  if (reply.status === 304) return { result: 'not modified', changed: true };
  if (!reply.ok) return { result: `MET ${reply.status}`, changed: true };   // no retry before the 30 minutes are up
  log.forecast.lastModified = reply.headers.get('Last-Modified') ?? undefined;
  const values = forecastInputs(await reply.json(), now);
  if (!values) return { result: 'no data', changed: true };
  const previous = log.fallback[log.fallback.length - 1]?.values;
  if (previous && sameValues(previous, values)) return { result: 'unchanged', changed: true };
  log.fallback.push({ at: Math.floor(now / 1000) * 1000, values });
  log.fallback = log.fallback.slice(-KEEP_FALLBACK);
  return { result: 'stored', changed: true };
}

// The inputs Locationforecast gives (core/Live.cpp parseForecast and the computed rules), at now.
// Units as core/Inputs.h. Inputs it has no value for are left out: the players keep theirs.
export function forecastInputs(data, now) {
  const series = data?.properties?.timeseries;
  if (!Array.isArray(series) || series.length === 0) return null;
  const at = (t) => {
    let best = series[0];
    for (const row of series) if (Date.parse(row.time) <= t) best = row;
    return best;
  };
  const row = at(now);
  const d = row.data?.instant?.details ?? {};
  const next = row.data?.next_1_hours?.details ?? {};
  const v = {};
  const set = (id, x, scale = 1) => { if (Number.isFinite(x)) v[id] = Math.round(x * scale * 1000) / 1000; };
  set('temperature', d.air_temperature);
  set('dew_point', d.dew_point_temperature);
  set('humidity', d.relative_humidity);
  set('pressure', d.air_pressure_at_sea_level);
  set('cloud_low', d.cloud_area_fraction_low);
  set('cloud_mid', d.cloud_area_fraction_medium);
  set('cloud_high', d.cloud_area_fraction_high);
  set('fog', d.fog_area_fraction);
  set('wind', d.wind_speed);
  set('gust', d.wind_speed_of_gust);
  set('wind_dir', d.wind_from_direction);
  set('uv', d.ultraviolet_index_clear_sky);
  set('precip', next.precipitation_amount);
  set('rain_rate', next.precipitation_amount);
  set('thunder', next.probability_of_thunder, 0.01);
  const ahead = at(now + 2 * 3600000).data?.instant?.details ?? {};
  const layers = [ahead.cloud_area_fraction_low, ahead.cloud_area_fraction_medium, ahead.cloud_area_fraction_high];
  if (layers.every(Number.isFinite)) set('cloud_ahead', layers.reduce((sum, c, i) => sum + CLOUD_WEIGHTS[i] * c, 0));
  // The forecast's slope over 3 hours stands in for the measured trend.
  const later = at(now + 3 * 3600000).data?.instant?.details?.air_pressure_at_sea_level;
  if (Number.isFinite(later) && Number.isFinite(d.air_pressure_at_sea_level)) set('pressure_trend', later - d.air_pressure_at_sea_level);
  return v;
}

function sameValues(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (a[k] !== b[k]) return false;
  return true;
}
