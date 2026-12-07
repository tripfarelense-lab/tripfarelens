/*
 * TripFareLens API layer.
 * One request handler shared by the Netlify Function (production) and
 * scripts/serve.mjs (local). Keeps API keys server-side, caches upstream
 * responses, throttles OpenStreetMap services, and falls back to clearly
 * labeled demo data when a key is missing or TFL_DEMO=1.
 *
 * Upstream services (all free):
 *   Airport search  Aviasales autocomplete (no key)     autocomplete.travelpayouts.com
 *   Recent fares    Travelpayouts / Aviasales Data API   api.travelpayouts.com   TRAVELPAYOUTS_TOKEN
 *   Exchange rates  Frankfurter (ECB reference rates)    api.frankfurter.dev
 *   Geocoding       OpenStreetMap Nominatim              nominatim.openstreetmap.org  (max 1 req/s)
 *   Driving route   OSRM on FOSSGIS                      routing.openstreetmap.de     (max 1 req/s)
 *   Delay history   AeroDataBox via RapidAPI             aerodatabox.p.rapidapi.com   AERODATABOX_RAPIDAPI_KEY
 */

const VERSION = '0.2.0';

function env(name, fallback = '') {
  const v = typeof process !== 'undefined' && process.env ? process.env[name] : undefined;
  return v === undefined || v === '' ? fallback : v;
}
const isDemo = () => env('TFL_DEMO') === '1';
const userAgent = () => `TripFareLens/${VERSION} (+https://tripfarelens.com; ${env('CONTACT_EMAIL', 'hello@tripfarelens.com')})`;

// ------------------------------------------------------------------ helpers

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, { headers = {}, timeoutMs = 8000 } = {}) {
  let res;
  try {
    res = await fetch(url, {
      headers: { Accept: 'application/json', 'Accept-Encoding': 'gzip, deflate', ...headers },
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (e) {
    throw new ApiError(502, 'The data service could not be reached. Try again in a moment.');
  }
  if (res.status === 429) throw new ApiError(503, 'The data service is busy (rate limit). Try again in a minute.');
  if (res.status === 401 || res.status === 403) throw new ApiError(502, 'The data service rejected our API key. Check the key in your environment settings.');
  if (!res.ok) throw new ApiError(502, `The data service returned an error (${res.status}).`);
  try { return await res.json(); } catch { throw new ApiError(502, 'The data service returned an unreadable answer.'); }
}

// Promise cache with TTL. Failed lookups are not cached.
const cache = new Map();
function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.promise;
  const promise = fn();
  cache.set(key, { promise, exp: Date.now() + ttlMs });
  promise.catch(() => cache.delete(key));
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return promise;
}
export function _clearCache() { cache.clear(); rate.clear(); }

// OpenStreetMap community servers allow at most 1 request per second.
let osmChain = Promise.resolve();
let lastOsm = 0;
function osmThrottle(fn) {
  const run = osmChain.then(async () => {
    const wait = lastOsm + 1100 - Date.now();
    if (wait > 0) await sleep(wait);
    lastOsm = Date.now();
    return fn();
  });
  osmChain = run.catch(() => {});
  return run;
}

// Simple per-IP rate limit to protect free quotas.
const rate = new Map();
function rateLimit(ip, limit = 60, windowMs = 60000) {
  const now = Date.now();
  const entry = rate.get(ip) || { count: 0, reset: now + windowMs };
  if (now > entry.reset) { entry.count = 0; entry.reset = now + windowMs; }
  entry.count++;
  rate.set(ip, entry);
  if (entry.count > limit) throw new ApiError(429, 'Too many requests. Please wait a minute.');
}

const IATA = /^[A-Z]{3}$/;
const DATE = /^\d{4}-\d{2}(-\d{2})?$/;
const CURRENCY = /^[A-Z]{3}$/;
const FLIGHT = /^[A-Z0-9]{2,3}\s?\d{1,4}[A-Z]?$/;

function haversineKm(a, b) {
  const R = 6371, rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// ------------------------------------------------------------- demo data

const DEMO_AIRPORTS = [
  ['JFK', 'John F. Kennedy International Airport', 'New York', 'United States', 'US', 40.6413, -73.7781],
  ['EWR', 'Newark Liberty International Airport', 'Newark', 'United States', 'US', 40.6895, -74.1745],
  ['ORD', "O'Hare International Airport", 'Chicago', 'United States', 'US', 41.9742, -87.9073],
  ['IAD', 'Washington Dulles International Airport', 'Washington', 'United States', 'US', 38.9531, -77.4565],
  ['SFO', 'San Francisco International Airport', 'San Francisco', 'United States', 'US', 37.6213, -122.379],
  ['LAX', 'Los Angeles International Airport', 'Los Angeles', 'United States', 'US', 33.9416, -118.4085],
  ['SEA', 'Seattle-Tacoma International Airport', 'Seattle', 'United States', 'US', 47.4502, -122.3088],
  ['BOS', 'Logan International Airport', 'Boston', 'United States', 'US', 42.3656, -71.0096],
  ['ATL', 'Hartsfield-Jackson Atlanta International Airport', 'Atlanta', 'United States', 'US', 33.6407, -84.4277],
  ['DFW', 'Dallas/Fort Worth International Airport', 'Dallas', 'United States', 'US', 32.8998, -97.0403],
  ['IAH', 'George Bush Intercontinental Airport', 'Houston', 'United States', 'US', 29.9902, -95.3368],
  ['DEL', 'Indira Gandhi International Airport', 'Delhi', 'India', 'IN', 28.5562, 77.1],
  ['BOM', 'Chhatrapati Shivaji Maharaj International Airport', 'Mumbai', 'India', 'IN', 19.0896, 72.8656],
  ['BLR', 'Kempegowda International Airport', 'Bengaluru', 'India', 'IN', 13.1986, 77.7066],
  ['HYD', 'Rajiv Gandhi International Airport', 'Hyderabad', 'India', 'IN', 17.2403, 78.4294],
  ['MAA', 'Chennai International Airport', 'Chennai', 'India', 'IN', 12.9941, 80.1709],
  ['CCU', 'Netaji Subhas Chandra Bose International Airport', 'Kolkata', 'India', 'IN', 22.6547, 88.4467],
  ['AMD', 'Sardar Vallabhbhai Patel International Airport', 'Ahmedabad', 'India', 'IN', 23.0772, 72.6347],
  ['COK', 'Cochin International Airport', 'Kochi', 'India', 'IN', 10.152, 76.4019],
  ['DXB', 'Dubai International Airport', 'Dubai', 'United Arab Emirates', 'AE', 25.2532, 55.3657],
  ['AUH', 'Zayed International Airport', 'Abu Dhabi', 'United Arab Emirates', 'AE', 24.433, 54.6511],
  ['DOH', 'Hamad International Airport', 'Doha', 'Qatar', 'QA', 25.2731, 51.6081],
  ['LHR', 'Heathrow Airport', 'London', 'United Kingdom', 'GB', 51.47, -0.4543],
  ['FRA', 'Frankfurt Airport', 'Frankfurt', 'Germany', 'DE', 50.0379, 8.5622],
  ['CDG', 'Charles de Gaulle Airport', 'Paris', 'France', 'FR', 49.0097, 2.5479],
  ['AMS', 'Amsterdam Airport Schiphol', 'Amsterdam', 'Netherlands', 'NL', 52.3105, 4.7683],
  ['IST', 'Istanbul Airport', 'Istanbul', 'Turkey', 'TR', 41.2753, 28.7519],
  ['SIN', 'Singapore Changi Airport', 'Singapore', 'Singapore', 'SG', 1.3644, 103.9915]
].map(([code, name, city, country, countryCode, lat, lon]) => ({ type: 'airport', code, name, city, country, countryCode, lat, lon }));

function demoAirports(q) {
  const t = q.toLowerCase();
  return DEMO_AIRPORTS.filter((a) => a.code.toLowerCase().startsWith(t) || a.city.toLowerCase().includes(t) || a.name.toLowerCase().includes(t)).slice(0, 8);
}

function demoFares({ origin, destination, date, currency }) {
  const a = DEMO_AIRPORTS.find((x) => x.code === origin);
  const b = DEMO_AIRPORTS.find((x) => x.code === destination);
  const km = a && b ? haversineKm(a, b) : 8000;
  const fx = currency === 'INR' ? 88 : 1;
  const airlines = ['AI', 'UA', 'EK', 'QR', 'LH'];
  const day = date && date.length === 10 ? date : (date || new Date().toISOString().slice(0, 7)) + '-15';
  return airlines.map((airline, i) => {
    const transfers = i === 0 ? 0 : i < 3 ? 1 : 2;
    return {
      price: Math.round((90 + km * 0.07) * (1 - i * 0.06 + transfers * 0.02) * fx),
      currency,
      airline,
      flightNumber: airline + (100 + i * 17),
      departureAt: `${day}T${String(8 + i * 3).padStart(2, '0')}:30:00`,
      transfers,
      durationMin: Math.round((km / 820) * 60 + 45 + transfers * 170),
      originAirport: origin,
      destinationAirport: destination,
      bookingUrl: null
    };
  }).sort((x, y) => x.price - y.price);
}

const DEMO_DELAY = { medianDelayMin: 14, p80Min: 41, p90Min: 68, numFlights: 82, airport: 'Demo airport' };

const BASE_AIRLINES = {
  AI: 'Air India', UA: 'United Airlines', EK: 'Emirates', QR: 'Qatar Airways', LH: 'Lufthansa', BA: 'British Airways',
  EY: 'Etihad Airways', TK: 'Turkish Airlines', AA: 'American Airlines', DL: 'Delta Air Lines', VS: 'Virgin Atlantic',
  KL: 'KLM', AF: 'Air France', SQ: 'Singapore Airlines', WY: 'Oman Air', GF: 'Gulf Air', IX: 'Air India Express',
  '6E': 'IndiGo', LX: 'Swiss', OS: 'Austrian Airlines', SV: 'Saudia', MS: 'EgyptAir', CX: 'Cathay Pacific', AC: 'Air Canada'
};

// Small deterministic pseudo-random generator so demo results are stable per route.
function seeded(str) {
  let h = 2166136261;
  for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}
function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysBetween(a, b) { return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000); }

function demoSearch({ origin, destination, depart, ret, currency, direct }) {
  const rnd = seeded(origin + destination + depart + (ret || '') + currency);
  const a = DEMO_AIRPORTS.find((x) => x.code === origin);
  const b = DEMO_AIRPORTS.find((x) => x.code === destination);
  const km = a && b ? haversineKm(a, b) : 8000;
  const fx = currency === 'INR' ? 88 : 1;
  const codes = ['AI', 'UA', 'EK', 'QR', 'LH', 'BA', 'EY', 'TK', 'AA', 'VS'];
  const hubs = { EK: 'DXB', QR: 'DOH', LH: 'FRA', BA: 'LHR', EY: 'AUH', TK: 'IST', AA: 'LHR', VS: 'LHR', UA: 'EWR', AI: 'DEL' };
  const results = [];
  for (let i = 0; i < 16; i++) {
    const airline = codes[Math.floor(rnd() * codes.length)];
    const transfers = direct ? 0 : rnd() < 0.25 ? 0 : rnd() < 0.8 ? 1 : 2;
    const dayOffset = i < 9 ? 0 : Math.round(rnd() * 6) - 3 || 1;
    const day = addDays(depart, dayOffset);
    const hour = 6 + Math.floor(rnd() * 17);
    const durTo = Math.round((km / 830) * 60 + 30 + rnd() * 35 + transfers * (110 + rnd() * 160));
    const durBack = ret ? Math.round(durTo * (0.95 + rnd() * 0.15)) : 0;
    const base = (95 + km * 0.068) * (1.15 - transfers * 0.08) * (0.85 + rnd() * 0.35);
    results.push({
      price: Math.round(base * (ret ? 1.75 : 1) * fx),
      currency,
      airline,
      airlineName: BASE_AIRLINES[airline] || airline,
      flightNumber: airline + (100 + Math.floor(rnd() * 800)),
      departureAt: `${day}T${String(hour).padStart(2, '0')}:${rnd() < 0.5 ? '05' : '40'}:00`,
      returnAt: ret ? `${addDays(ret, dayOffset)}T${String(8 + Math.floor(rnd() * 12)).padStart(2, '0')}:15:00` : '',
      transfers,
      returnTransfers: ret ? transfers : null,
      via: transfers ? (hubs[airline] && hubs[airline] !== origin && hubs[airline] !== destination ? hubs[airline] : 'DOH') : '',
      durationToMin: durTo,
      durationBackMin: ret ? durBack : null,
      durationMin: durTo + durBack,
      originAirport: origin,
      destinationAirport: destination,
      sameDay: dayOffset === 0,
      bookingUrl: null
    });
  }
  const calendar = [];
  const month = depart.slice(0, 7);
  for (let d = 1; d <= 31; d++) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    if (date.slice(0, 7) !== addDays(date, 0).slice(0, 7)) break;
    if (rnd() < 0.12) continue; // some days have no recent price, like real data
    calendar.push({ date, price: Math.round((95 + km * 0.068) * (0.75 + rnd() * 0.5) * (ret ? 1.75 : 1) * fx) });
  }
  results.sort((x, y) => x.price - y.price);
  return { mode: 'demo', results, calendar, note: 'Demo results with made-up prices. Add TRAVELPAYOUTS_TOKEN to search recent real prices.' };
}

// --------------------------------------------------------------- handlers

export async function airports(q) {
  q = String(q || '').trim().slice(0, 40);
  if (q.length < 2) return { results: [] };
  if (isDemo()) return { mode: 'demo', results: demoAirports(q) };
  const results = await cached('ap:' + q.toLowerCase(), 24 * 3600e3, async () => {
    const url = 'https://autocomplete.travelpayouts.com/places2?locale=en&types[]=airport&types[]=city&term=' + encodeURIComponent(q);
    const data = await fetchJson(url);
    if (!Array.isArray(data)) throw new ApiError(502, 'Unexpected airport search response.');
    return data.slice(0, 8).map((p) => ({
      type: p.type,
      code: p.code,
      name: p.name,
      city: p.city_name || p.name,
      country: p.country_name || '',
      countryCode: p.country_code || '',
      lat: p.coordinates ? Number(p.coordinates.lat) : null,
      lon: p.coordinates ? Number(p.coordinates.lon) : null
    })).filter((p) => p.code);
  });
  return { mode: 'live', results };
}

async function airportByCode(code) {
  const { results } = await airports(code);
  const exact = results.filter((r) => r.code === code);
  const hit = exact.find((r) => r.type === 'airport') || exact[0];
  if (!hit || hit.lat == null) throw new ApiError(404, `Airport ${code} was not found.`);
  return hit;
}

export async function fares({ origin, destination, date, currency = 'USD', direct = false }) {
  origin = String(origin || '').toUpperCase();
  destination = String(destination || '').toUpperCase();
  currency = String(currency || 'USD').toUpperCase();
  if (!IATA.test(origin) || !IATA.test(destination)) throw new ApiError(400, 'Enter 3-letter airport codes for both departure and arrival.');
  if (date && !DATE.test(date)) throw new ApiError(400, 'Date must look like 2027-03-15.');
  if (!CURRENCY.test(currency)) throw new ApiError(400, 'Invalid currency.');
  const token = env('TRAVELPAYOUTS_TOKEN');
  if (!token || isDemo()) {
    return { mode: 'demo', results: demoFares({ origin, destination, date, currency }), note: 'Demo prices. Add TRAVELPAYOUTS_TOKEN for recent real prices.' };
  }
  const market = env('TRAVELPAYOUTS_MARKET', currency === 'INR' ? 'in' : 'us');
  const marker = env('TRAVELPAYOUTS_MARKER');
  const query = async (departureAt) => {
    const p = new URLSearchParams({
      origin, destination, currency: currency.toLowerCase(), market,
      one_way: 'true', direct: direct ? 'true' : 'false', sorting: 'price', limit: '10', page: '1'
    });
    if (departureAt) p.set('departure_at', departureAt);
    const key = 'fares:' + p.toString();
    return cached(key, 3600e3, async () => {
      const data = await fetchJson('https://api.travelpayouts.com/aviasales/v3/prices_for_dates?' + p, { headers: { 'X-Access-Token': token } });
      if (!data || data.success === false) throw new ApiError(502, (data && data.error) || 'The fare service returned an error.');
      return Array.isArray(data.data) ? data.data : [];
    });
  };
  let rows = await query(date || '');
  let note = 'Recent prices other travelers found in the last few days. Fares change, so confirm before booking.';
  if (!rows.length && date && date.length === 10) {
    rows = await query(date.slice(0, 7));
    if (rows.length) note = 'No recent prices for that exact day, so these are the lowest recent prices for the month. ' + note;
  }
  const results = rows.map((r) => {
    let bookingUrl = null;
    if (r.link) {
      bookingUrl = 'https://www.aviasales.com' + (r.link.startsWith('/') ? r.link : '/' + r.link);
      if (marker) bookingUrl += (bookingUrl.includes('?') ? '&' : '?') + 'marker=' + encodeURIComponent(marker);
    }
    return {
      price: Number(r.price),
      currency,
      airline: r.airline || '',
      flightNumber: r.flight_number ? `${r.airline || ''}${r.flight_number}` : '',
      departureAt: r.departure_at || '',
      transfers: Number(r.transfers ?? 0),
      durationMin: Number(r.duration_to ?? r.duration ?? 0) || null,
      originAirport: r.origin_airport || origin,
      destinationAirport: r.destination_airport || destination,
      bookingUrl
    };
  }).filter((r) => Number.isFinite(r.price) && r.price > 0);
  return { mode: 'live', results, note, affiliate: !!marker };
}

// ------------------------------------------------------- in-site search

async function airlineNames() {
  if (isDemo()) return BASE_AIRLINES;
  return cached('airlines', 7 * 24 * 3600e3, async () => {
    const data = await fetchJson('https://api.travelpayouts.com/data/en/airlines.json', { timeoutMs: 12000 });
    const map = { ...BASE_AIRLINES };
    if (Array.isArray(data)) for (const a of data) if (a && a.code && a.name) map[a.code] = a.name;
    return map;
  }).catch(() => BASE_AIRLINES);
}

function bookingLink(link, marker) {
  if (!link) return null;
  let url = 'https://www.aviasales.com' + (link.startsWith('/') ? link : '/' + link);
  if (marker) url += (url.includes('?') ? '&' : '?') + 'marker=' + encodeURIComponent(marker);
  return url;
}

export function toOffer(r, { currency, marker, names = {}, depart = '', origin = '', destination = '' }) {
  const durTo = Number(r.duration_to ?? 0) || null;
  const durBack = Number(r.duration_back ?? 0) || null;
  const total = Number(r.duration ?? 0) || (durTo || 0) + (durBack || 0) || null;
  const departureAt = r.departure_at || '';
  return {
    price: Number(r.price),
    currency,
    airline: r.airline || '',
    airlineName: names[r.airline] || r.airline || '',
    flightNumber: r.flight_number ? `${r.airline || ''}${r.flight_number}` : '',
    departureAt,
    returnAt: r.return_at || '',
    transfers: Number(r.transfers ?? 0),
    returnTransfers: r.return_transfers == null ? null : Number(r.return_transfers),
    via: '',
    durationToMin: durTo || (r.return_at ? null : total),
    durationBackMin: durBack,
    durationMin: total,
    originAirport: r.origin_airport || origin,
    destinationAirport: r.destination_airport || destination,
    sameDay: depart ? departureAt.slice(0, 10) === depart : true,
    bookingUrl: bookingLink(r.link, marker)
  };
}

/**
 * Full search for the results page: offers on the chosen day, offers on nearby
 * days, and a month price calendar. Recent cached prices, not live quotes.
 */
export async function search({ origin, destination, depart, ret = '', currency = 'USD', direct = false }) {
  origin = String(origin || '').toUpperCase();
  destination = String(destination || '').toUpperCase();
  currency = String(currency || 'USD').toUpperCase();
  ret = ret || '';
  if (!IATA.test(origin) || !IATA.test(destination)) throw new ApiError(400, 'Choose a departure and an arrival airport (3-letter codes).');
  if (origin === destination) throw new ApiError(400, 'Departure and arrival airports must be different.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(depart || '')) throw new ApiError(400, 'Choose a departure date.');
  if (ret && (!/^\d{4}-\d{2}-\d{2}$/.test(ret) || ret < depart)) throw new ApiError(400, 'The return date must be on or after the departure date.');
  if (!CURRENCY.test(currency)) throw new ApiError(400, 'Invalid currency.');
  const token = env('TRAVELPAYOUTS_TOKEN');
  if (!token || isDemo()) return { ...demoSearch({ origin, destination, depart, ret, currency, direct }), origin, destination, depart, ret, affiliate: false };

  const market = env('TRAVELPAYOUTS_MARKET', currency === 'INR' ? 'in' : 'us');
  const marker = env('TRAVELPAYOUTS_MARKER');
  const headers = { 'X-Access-Token': token };
  const base = { origin, destination, currency: currency.toLowerCase(), market, direct: direct ? 'true' : 'false' };
  const call = (path, params, ttl = 3600e3) => {
    const p = new URLSearchParams({ ...base, ...params });
    return cached(path + '?' + p, ttl, async () => {
      const data = await fetchJson(`https://api.travelpayouts.com/aviasales/v3/${path}?` + p, { headers });
      if (!data || data.success === false) throw new ApiError(502, (data && data.error) || 'The fare service returned an error.');
      return data.data;
    });
  };
  const tripDays = ret ? daysBetween(depart, ret) : null;
  const dayParams = { departure_at: depart, one_way: 'false', sorting: 'price', limit: '30', page: '1' };
  if (ret) dayParams.return_at = ret;
  const monthParams = { departure_at: depart.slice(0, 7), one_way: ret ? 'false' : 'true', sorting: 'price', limit: '60', page: '1' };
  if (ret) monthParams.return_at = ret.slice(0, 7);
  const calParams = { departure_at: depart.slice(0, 7), group_by: 'departure_at' };
  if (ret) { calParams.min_trip_duration = String(tripDays); calParams.max_trip_duration = String(tripDays); }

  const [names, day, month, cal] = await Promise.all([
    airlineNames(),
    call('prices_for_dates', dayParams),
    call('prices_for_dates', monthParams).catch(() => []),
    call('grouped_prices', calParams, 6 * 3600e3).catch(() => ({}))
  ]);
  const ctx = { currency, marker, names, depart, origin, destination };
  const seen = new Set();
  const results = [];
  for (const r of [...(Array.isArray(day) ? day : []), ...(Array.isArray(month) ? month : [])]) {
    const o = toOffer(r, ctx);
    if (!Number.isFinite(o.price) || o.price <= 0) continue;
    // Keep the chosen day plus up to 3 days either side.
    const off = Math.abs(daysBetween(depart, o.departureAt.slice(0, 10) || depart));
    if (off > 3) continue;
    const key = [o.airline, o.flightNumber, o.departureAt, o.returnAt, o.price].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(o);
  }
  results.sort((x, y) => (y.sameDay - x.sameDay) || (x.price - y.price));
  const calendar = cal && typeof cal === 'object'
    ? Object.keys(cal).sort().map((date) => ({ date, price: Number(cal[date] && cal[date].price) })).filter((c) => Number.isFinite(c.price) && c.price > 0)
    : [];
  return {
    mode: 'live', origin, destination, depart, ret, results, calendar, affiliate: !!marker,
    note: 'Recent prices other travelers found in the last few days, for economy. Fares change, so the final price is shown on the booking site.'
  };
}

export async function fx({ from = 'USD', to = 'INR' }) {
  from = String(from).toUpperCase(); to = String(to).toUpperCase();
  if (!CURRENCY.test(from) || !CURRENCY.test(to)) throw new ApiError(400, 'Invalid currency.');
  if (from === to) return { rate: 1, date: new Date().toISOString().slice(0, 10), source: 'same currency' };
  if (isDemo()) {
    const r = from === 'USD' && to === 'INR' ? 88 : to === 'USD' && from === 'INR' ? 1 / 88 : 1;
    return { mode: 'demo', rate: r, date: 'demo', source: 'Demo rate' };
  }
  return cached(`fx:${from}:${to}`, 6 * 3600e3, async () => {
    const data = await fetchJson(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`);
    const rate = data && data.rates ? Number(data.rates[to]) : NaN;
    if (!Number.isFinite(rate)) throw new ApiError(502, 'Exchange rate not available.');
    return { mode: 'live', rate, date: data.date, source: 'Frankfurter (ECB reference rate)' };
  });
}

async function geocode(address) {
  return cached('geo:' + address.toLowerCase(), 30 * 24 * 3600e3, () => osmThrottle(async () => {
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=' + encodeURIComponent(address);
    const data = await fetchJson(url, { headers: { 'User-Agent': userAgent(), Referer: 'https://tripfarelens.com/' } });
    if (!Array.isArray(data) || !data.length) throw new ApiError(404, 'We could not find that address. Try a street and city, or a ZIP/PIN code and city.');
    return { lat: Number(data[0].lat), lon: Number(data[0].lon), label: String(data[0].display_name || '').split(',').slice(0, 3).join(',').trim() };
  }));
}

async function route(a, b) {
  const key = `rt:${a.lat.toFixed(4)},${a.lon.toFixed(4)};${b.lat.toFixed(4)},${b.lon.toFixed(4)}`;
  return cached(key, 7 * 24 * 3600e3, () => osmThrottle(async () => {
    const url = `https://routing.openstreetmap.de/routed-car/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`;
    const data = await fetchJson(url, { headers: { 'User-Agent': userAgent(), Referer: 'https://tripfarelens.com/' } });
    if (!data || data.code !== 'Ok' || !data.routes || !data.routes.length) throw new ApiError(404, 'No driving route found between those places.');
    return { distanceKm: data.routes[0].distance / 1000, durationMin: data.routes[0].duration / 60 };
  }));
}

/** direction 'to': address -> airport. 'from': airport -> address. */
export async function drive({ address, airport, direction = 'to' }) {
  address = String(address || '').trim();
  airport = String(airport || '').toUpperCase();
  if (address.length < 3 || address.length > 200) throw new ApiError(400, 'Enter an address or area (3 to 200 characters).');
  if (!IATA.test(airport)) throw new ApiError(400, 'Enter a 3-letter airport code first.');
  if (isDemo()) {
    const ap = DEMO_AIRPORTS.find((x) => x.code === airport);
    const km = 20 + (address.length * 7 + airport.charCodeAt(0)) % 45;
    return { mode: 'demo', distanceKm: km, durationMin: Math.round(km * 1.25 + 8), place: address, airport: { code: airport, countryCode: ap ? ap.countryCode : '' } };
  }
  const ap = await airportByCode(airport);
  const place = await geocode(address);
  const [a, b] = direction === 'from' ? [ap, place] : [place, ap];
  const r = await route(a, b);
  return {
    mode: 'live',
    distanceKm: Math.round(r.distanceKm * 10) / 10,
    durationMin: Math.round(r.durationMin),
    place: place.label,
    airport: { code: ap.code, countryCode: ap.countryCode },
    attribution: 'Route © OpenStreetMap contributors (ODbL), OSRM'
  };
}

function parseSpan(s) {
  // "[-]hh:mm:ss" or "[-]d.hh:mm:ss"
  const m = String(s || '').match(/^(-)?(?:(\d+)\.)?(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const min = (Number(m[2] || 0) * 1440) + Number(m[3]) * 60 + Number(m[4]) + Number(m[5] || 0) / 60;
  return Math.round(m[1] ? -min : min);
}

/** Pull arrival-delay stats out of an AeroDataBox response (format varies; parsed defensively). */
export function parseDelayStats(data) {
  const pick = (x) => (Array.isArray(x) ? x : x ? [x] : []);
  let list = [];
  if (Array.isArray(data)) data.forEach((d) => { list = list.concat(pick(d.destinations), pick(d.arrival)); if (d.medianDelay) list.push(d); });
  else if (data) list = list.concat(pick(data.destinations), pick(data.arrival), data.medianDelay ? [data] : []);
  if (!list.length && data && Array.isArray(data.origins)) list = data.origins;
  const best = list.filter((s) => s && s.medianDelay).sort((a, b) => (b.numConsideredFlights || 0) - (a.numConsideredFlights || 0))[0];
  if (!best) return null;
  const pct = (target) => {
    const arr = Array.isArray(best.delayPercentiles) ? best.delayPercentiles : [];
    const hit = arr.find((p) => Number(p.percentile ?? p.percentage) === target);
    return hit ? parseSpan(hit.delay ?? hit.value) : null;
  };
  return {
    medianDelayMin: parseSpan(best.medianDelay),
    p80Min: pct(80),
    p90Min: pct(90),
    numFlights: best.numConsideredFlights || null,
    airport: best.airportIcao || ''
  };
}

export async function delays({ flight }) {
  flight = String(flight || '').toUpperCase().replace(/\s+/g, '');
  if (!FLIGHT.test(flight)) throw new ApiError(400, 'Enter a flight number like QR701.');
  const key = env('AERODATABOX_RAPIDAPI_KEY');
  if (!key || isDemo()) return { mode: 'demo', flight, ...DEMO_DELAY, note: 'Demo statistics. Add AERODATABOX_RAPIDAPI_KEY for real delay history.' };
  const stats = await cached('dl:' + flight, 24 * 3600e3, async () => {
    const data = await fetchJson(`https://aerodatabox.p.rapidapi.com/flights/${encodeURIComponent(flight)}/delays`, {
      headers: { 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': 'aerodatabox.p.rapidapi.com' }
    });
    const s = parseDelayStats(data);
    if (!s || s.medianDelayMin === null) throw new ApiError(404, `No recent delay history for ${flight}. Statistics exist only for flights tracked in the last 90 days.`);
    return s;
  });
  return { mode: 'live', flight, ...stats, note: 'Based on tracked flights in the last 90 days (AeroDataBox).' };
}

export function status() {
  return {
    version: VERSION,
    demo: isDemo(),
    airports: isDemo() ? 'demo' : 'live',
    fares: env('TRAVELPAYOUTS_TOKEN') && !isDemo() ? 'live' : 'demo',
    fx: isDemo() ? 'demo' : 'live',
    drive: isDemo() ? 'demo' : 'live',
    delays: env('AERODATABOX_RAPIDAPI_KEY') && !isDemo() ? 'live' : 'demo',
    affiliate: !!env('TRAVELPAYOUTS_MARKER')
  };
}

// ----------------------------------------------------------------- router

function json(body, status = 200, cacheSeconds = 0) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' };
  if (cacheSeconds > 0) {
    headers['Cache-Control'] = `public, max-age=${Math.min(cacheSeconds, 300)}`;
    headers['Netlify-CDN-Cache-Control'] = `public, s-maxage=${cacheSeconds}`;
  } else headers['Cache-Control'] = 'no-store';
  return new Response(JSON.stringify(body), { status, headers });
}

/** Handle a /api/* request. Returns a standard Response. */
export async function handle(request, { ip = 'local' } = {}) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  const q = Object.fromEntries(url.searchParams);
  try {
    if (path !== 'status') rateLimit(ip);
    if (request.method === 'GET') {
      switch (path) {
        case 'status': return json(status());
        case 'airports': return json(await airports(q.q), 200, 86400);
        case 'fares': return json(await fares({ ...q, direct: q.direct === 'true' }), 200, 900);
        case 'search': return json(await search({ origin: q.origin, destination: q.destination, depart: q.depart, ret: q.return, currency: q.currency, direct: q.direct === 'true' }), 200, 900);
        case 'fx': return json(await fx(q), 200, 3600);
        case 'delays': return json(await delays(q), 200, 86400);
      }
    }
    if (request.method === 'POST' && path === 'drive') {
      let body;
      try { body = await request.json(); } catch { throw new ApiError(400, 'Invalid request.'); }
      return json(await drive(body || {}));
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    const code = e instanceof ApiError ? e.status : 500;
    if (code === 500) console.error('[api]', path, e);
    return json({ error: e instanceof ApiError ? e.message : 'Something went wrong.' }, code);
  }
}
