// API layer tests. Upstream services are replaced by a fake fetch that returns
// responses shaped like each provider's documented format.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from '../server/handlers.mjs';

const realFetch = globalThis.fetch;
let calls = [];
function mockFetch(routes) {
  calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), headers: opts.headers || {} });
    for (const [pattern, body, status = 200] of routes) {
      if (String(url).includes(pattern)) {
        return new Response(JSON.stringify(typeof body === 'function' ? body(String(url)) : body), { status, headers: { 'Content-Type': 'application/json' } });
      }
    }
    throw new Error('unexpected fetch ' + url);
  };
}
function reset(envs = {}) {
  H._clearCache();
  for (const k of ['TRAVELPAYOUTS_TOKEN', 'TRAVELPAYOUTS_MARKER', 'TRAVELPAYOUTS_MARKET', 'AERODATABOX_RAPIDAPI_KEY', 'TFL_DEMO', 'TFL_ALLOW_DEMO']) delete process.env[k];
  Object.assign(process.env, envs);
}
test.after(() => { globalThis.fetch = realFetch; });

const PLACES = [
  { type: 'airport', code: 'DEL', name: 'Indira Gandhi International Airport', city_name: 'New Delhi', country_name: 'India', country_code: 'IN', coordinates: { lon: 77.1, lat: 28.5562 } },
  { type: 'city', code: 'DEL', name: 'New Delhi', country_name: 'India', country_code: 'IN', coordinates: { lon: 77.2, lat: 28.6 } }
];

test('airports: maps Aviasales autocomplete and caches', async () => {
  reset();
  mockFetch([['places2', PLACES]]);
  const r = await H.airports('del');
  assert.equal(r.mode, 'live');
  assert.deepEqual(r.results[0], { type: 'airport', code: 'DEL', name: 'Indira Gandhi International Airport', city: 'New Delhi', country: 'India', countryCode: 'IN', lat: 28.5562, lon: 77.1 });
  await H.airports('DEL');
  assert.equal(calls.length, 1, 'second lookup is cached');
  assert.deepEqual((await H.airports('d')).results, []);
});

test('fares: demo without token, clearly labeled', async () => {
  reset();
  const r = await H.fares({ origin: 'jfk', destination: 'DEL', date: '2027-03-10', currency: 'USD' });
  assert.equal(r.mode, 'demo');
  assert.ok(r.results.length > 0 && r.results[0].price > 0);
  assert.ok(r.results[0].price <= r.results[1].price);
});

test('fares: live Travelpayouts call, token in header, marker on link, month fallback', async () => {
  reset({ TRAVELPAYOUTS_TOKEN: 'tok', TRAVELPAYOUTS_MARKER: '12345' });
  const row = { origin: 'NYC', destination: 'DEL', origin_airport: 'JFK', destination_airport: 'DEL', price: 612, airline: 'AI', flight_number: '102', departure_at: '2027-03-14T21:05:00-04:00', transfers: 0, duration: 845, duration_to: 845, link: '/search/NYC1403DEL1?t=abc' };
  mockFetch([['prices_for_dates', (url) => ({ success: true, data: url.includes('departure_at=2027-03-10') ? [] : [row], error: null })]]);
  const r = await H.fares({ origin: 'JFK', destination: 'DEL', date: '2027-03-10', currency: 'USD' });
  assert.equal(r.mode, 'live');
  const pf = calls.filter((c) => c.url.includes('prices_for_dates'));
  assert.equal(pf.length, 2, 'retries with the month when the day is empty');
  assert.ok(pf[1].url.includes('departure_at=2027-03'));
  assert.ok(calls.every((c) => !c.url.includes('tok')), 'token is not in the URL');
  assert.equal(pf[0].headers['X-Access-Token'], 'tok');
  assert.ok(pf[0].url.includes('market=us'), 'trip starts in the US, so the US price market');
  assert.deepEqual(r.route, { originCountry: 'US', destinationCountry: 'IN', domestic: false });
  assert.match(r.note, /exact day/);
  assert.deepEqual(r.results[0], {
    price: 612, currency: 'USD', airline: 'AI', airlineName: 'Air India', flightNumber: 'AI102', departureAt: '2027-03-14T21:05:00-04:00', transfers: 0,
    durationMin: 845, originAirport: 'JFK', destinationAirport: 'DEL', bookingUrl: 'https://www.aviasales.com/search/NYC1403DEL1?t=abc&marker=12345'
  });
  assert.equal(r.affiliate, true);
});

test('fares: validation and upstream errors', async () => {
  reset({ TRAVELPAYOUTS_TOKEN: 'tok' });
  await assert.rejects(H.fares({ origin: 'New York', destination: 'DEL' }), /3-letter/);
  await assert.rejects(H.fares({ origin: 'JFK', destination: 'DEL', date: 'March' }), /Date/);
  mockFetch([['prices_for_dates', { success: false, data: {}, error: 'Unauthorized' }]]);
  await assert.rejects(H.fares({ origin: 'JFK', destination: 'DEL' }), /Unauthorized/);
  mockFetch([['prices_for_dates', {}, 401]]);
  H._clearCache();
  await assert.rejects(H.fares({ origin: 'JFK', destination: 'DEL' }), /API key/);
});

test('fx: Frankfurter rate', async () => {
  reset();
  mockFetch([['frankfurter', { amount: 1, base: 'USD', date: '2026-12-07', rates: { INR: 88.31 } }]]);
  const r = await H.fx({ from: 'usd', to: 'inr' });
  assert.equal(r.rate, 88.31);
  assert.equal(r.date, '2026-12-07');
  assert.ok(calls[0].url.includes('base=USD&symbols=INR'));
  assert.equal((await H.fx({ from: 'USD', to: 'USD' })).rate, 1);
});

test('drive: geocode + route with OSM etiquette', { timeout: 10000 }, async () => {
  reset();
  mockFetch([
    ['places2', [{ type: 'airport', code: 'JFK', name: 'JFK', city_name: 'New York', country_code: 'US', coordinates: { lon: -73.7781, lat: 40.6413 } }]],
    ['nominatim', [{ lat: '40.7357', lon: '-74.1724', display_name: 'Newark, Essex County, New Jersey, United States' }]],
    ['routing.openstreetmap.de', { code: 'Ok', routes: [{ distance: 41234, duration: 2880 }] }]
  ]);
  const r = await H.drive({ address: 'Newark, NJ', airport: 'jfk', direction: 'to' });
  assert.equal(r.distanceKm, 41.2);
  assert.equal(r.durationMin, 48);
  assert.equal(r.airport.countryCode, 'US');
  const nom = calls.find((c) => c.url.includes('nominatim'));
  assert.match(nom.headers['User-Agent'], /^TripFareLens\//);
  const osrm = calls.find((c) => c.url.includes('routing'));
  assert.ok(osrm.url.includes('/routed-car/route/v1/driving/-74.1724,40.7357;-73.7781,40.6413'), 'address first when going to the airport');
  await assert.rejects(H.drive({ address: 'x', airport: 'JFK' }), /address/);
  mockFetch([['places2', PLACES], ['nominatim', []]]);
  H._clearCache();
  await assert.rejects(H.drive({ address: 'Nowhere land 999', airport: 'DEL', direction: 'from' }), /could not find/);
});

test('delays: AeroDataBox parsing (defensive)', async () => {
  reset({ AERODATABOX_RAPIDAPI_KEY: 'k' });
  const sample = {
    number: 'QR 701',
    origins: [{ airportIcao: 'KJFK', medianDelay: '00:09:00', numConsideredFlights: 60, delayPercentiles: [] }],
    destinations: [{
      airportIcao: 'OTHH', medianDelay: '00:14:00', numConsideredFlights: 58,
      delayPercentiles: [{ percentile: 80, delay: '00:41:00' }, { percentile: 90, delay: '01:08:00' }]
    }]
  };
  mockFetch([['aerodatabox', sample]]);
  const r = await H.delays({ flight: 'qr 701' });
  assert.equal(r.mode, 'live');
  assert.equal(r.flight, 'QR701');
  assert.equal(r.medianDelayMin, 14);
  assert.equal(r.p80Min, 41);
  assert.equal(r.p90Min, 68);
  assert.equal(r.airport, 'OTHH');
  assert.equal(calls[0].headers['X-RapidAPI-Key'], 'k');
  assert.equal(H.parseDelayStats({ medianDelay: '-00:05:00', numConsideredFlights: 3 }).medianDelayMin, -5);
  // Real response shape: arrival history wins over departure history, and the most recent season wins.
  const season = (icao, to, median, p80, n) => ({ airportIcao: icao, toUtc: to, medianDelay: median, numConsideredFlights: n,
    delayPercentiles: [{ percentile: 80, delay: p80 }, { percentile: 90, delay: '01:00:00' }] });
  const real = { number: 'EK 510',
    origins: [season('VIDP', '2026-12-20 10:00', '00:20:00', '00:40:00', 90)],
    destinations: [season('OMDB', '2026-09-01 10:00', '00:30:00', '00:50:00', 95), season('OMDB', '2026-12-20 10:00', '00:08:00', '00:25:00', 54)] };
  let d = H.parseDelayStats(real);
  assert.deepEqual([d.basis, d.airport, d.medianDelayMin, d.p80Min, d.numFlights, d.periodTo], ['arrival', 'OMDB', 8, 25, 54, '2026-12-20']);
  d = H.parseDelayStats({ number: 'EK 510', origins: real.origins, destinations: [] });
  assert.deepEqual([d.basis, d.airport, d.medianDelayMin], ['departure', 'VIDP', 20]);
  assert.equal(H.parseDelayStats({ number: 'X', origins: [], destinations: [] }), null);
  // A season that has only just started (7 flights) gives way to the previous full season.
  d = H.parseDelayStats({ destinations: [season('KJFK', '2026-12-23 10:00', '00:05:00', '00:20:00', 7), season('KJFK', '2026-10-01 10:00', '00:12:00', '00:35:00', 88)] });
  assert.deepEqual([d.medianDelayMin, d.numFlights], [12, 88]);
  d = H.parseDelayStats({ destinations: [season('KJFK', '2026-12-23 10:00', '00:05:00', '00:20:00', 7)] });
  assert.equal(d.numFlights, 7, 'the only season is still used');
  assert.equal(H.parseDelayStats({}), null);
  await assert.rejects(H.delays({ flight: 'hello world' }), /flight number/);
});

test('search: demo results, calendar and validation', async () => {
  reset();
  const r = await H.search({ origin: 'JFK', destination: 'DEL', depart: '2027-03-10', currency: 'USD' });
  assert.equal(r.mode, 'demo');
  assert.ok(r.results.length >= 10);
  assert.ok(r.results.some((o) => o.sameDay) && r.results.some((o) => !o.sameDay));
  assert.ok(r.calendar.length > 20 && r.calendar.every((c) => c.date.startsWith('2027-03')));
  const again = await H.search({ origin: 'JFK', destination: 'DEL', depart: '2027-03-10', currency: 'USD' });
  assert.deepEqual(again.results, r.results, 'demo data is stable');
  const rt = await H.search({ origin: 'JFK', destination: 'DEL', depart: '2027-03-10', ret: '2027-03-24', currency: 'INR', direct: true });
  assert.ok(rt.results.every((o) => o.transfers === 0 && o.returnAt && o.durationBackMin > 0 && o.currency === 'INR'));
  await assert.rejects(H.search({ origin: 'JFK', destination: 'JFK', depart: '2027-03-10' }), /different/);
  await assert.rejects(H.search({ origin: 'JFK', destination: 'DEL' }), /departure date/);
  await assert.rejects(H.search({ origin: 'JFK', destination: 'DEL', depart: '2027-03-10', ret: '2027-03-01' }), /return date/);
});

test('search: live merges day + nearby offers, names airlines, builds calendar', async () => {
  reset({ TRAVELPAYOUTS_TOKEN: 'tok', TRAVELPAYOUTS_MARKER: '777' });
  const row = (o) => ({ origin: 'NYC', destination: 'DEL', origin_airport: 'JFK', destination_airport: 'DEL', airline: 'AI', flight_number: '102', transfers: 0, duration: 845, duration_to: 845, link: '/s/1', ...o });
  mockFetch([
    ['airlines.json', [{ code: 'AI', name: 'Air India' }, { code: 'EK', name: 'Emirates' }]],
    ['grouped_prices', { success: true, data: { '2027-03-11': { price: 640 }, '2027-03-10': { price: 612 } } }],
    ['prices_for_dates', (url) => ({
      success: true,
      data: url.includes('departure_at=2027-03-10&')
        ? [row({ price: 700, departure_at: '2027-03-10T21:05:00' }), row({ price: 650, airline: 'EK', flight_number: '202', transfers: 1, departure_at: '2027-03-10T08:00:00' })]
        : [row({ price: 600, departure_at: '2027-03-12T21:05:00' }), row({ price: 500, departure_at: '2027-03-25T21:05:00' }), row({ price: 700, departure_at: '2027-03-10T21:05:00' })]
    })]
  ]);
  const r = await H.search({ origin: 'JFK', destination: 'DEL', depart: '2027-03-10', currency: 'USD' });
  assert.equal(r.mode, 'live');
  assert.deepEqual(r.results.map((o) => [o.price, o.sameDay]), [[650, true], [700, true], [600, false]], 'same day first, far dates and duplicates dropped');
  assert.equal(r.results[0].airlineName, 'Emirates');
  assert.equal(r.results[0].bookingUrl, 'https://www.aviasales.com/s/1?marker=777');
  assert.deepEqual(r.calendar, [{ date: '2027-03-10', price: 612 }, { date: '2027-03-11', price: 640 }]);
  const pf = calls.filter((c) => c.url.includes('prices_for_dates'));
  assert.equal(pf.length, 2);
  assert.ok(calls.every((c) => !c.url.includes('tok')), 'token never in a URL');
});

test('public site without keys: features switch off instead of showing sample flights', async () => {
  reset();
  let res = await H.handle(new Request('http://x/api/search?origin=DEL&destination=BOM&depart=2027-02-06&currency=INR'), { hosted: true });
  let body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.mode, 'off');
  assert.deepEqual(body.results, []);
  assert.match(body.note, /not switched on/);
  body = await (await H.handle(new Request('http://x/api/fares?origin=DEL&destination=BOM'), { hosted: true })).json();
  assert.equal(body.mode, 'off');
  body = await (await H.handle(new Request('http://x/api/delays?flight=6E2134'), { hosted: true })).json();
  assert.equal(body.mode, 'off');
  body = await (await H.handle(new Request('http://x/api/status'), { hosted: true })).json();
  assert.equal(body.fares, 'off');
  assert.equal(body.delays, 'off');
  // A test site can opt back in to sample data.
  reset({ TFL_ALLOW_DEMO: '1' });
  body = await (await H.handle(new Request('http://x/api/search?origin=DEL&destination=BOM&depart=2027-02-06&currency=INR'), { hosted: true })).json();
  assert.equal(body.mode, 'demo');
  // Local development keeps sample data so the app can be tried without keys.
  reset();
  body = await (await H.handle(new Request('http://x/api/search?origin=DEL&destination=BOM&depart=2027-02-06&currency=INR'))).json();
  assert.equal(body.mode, 'demo');
});

test('sample data matches the route: Indian airlines on Indian domestic routes', async () => {
  reset();
  const indian = new Set(['6E', 'AI', 'QP', 'SG', 'IX']);
  for (const [o, d] of [['DEL', 'BOM'], ['BLR', 'DEL'], ['HYD', 'MAA']]) {
    const r = await H.search({ origin: o, destination: d, depart: '2027-02-06', currency: 'INR' });
    assert.deepEqual(r.route, { originCountry: 'IN', destinationCountry: 'IN', domestic: true });
    assert.ok(r.results.every((x) => indian.has(x.airline)), `${o}-${d}: only Indian airlines`);
    assert.ok(r.results.every((x) => !x.via || ['DEL', 'BOM', 'BLR', 'HYD'].includes(x.via)), 'connections stay in India');
    assert.ok(r.results.filter((x) => x.transfers === 0).length >= r.results.length / 2, 'mostly nonstop');
    const cheapest = r.results[0].price;
    assert.ok(cheapest > 2500 && cheapest < 15000, `${o}-${d} cheapest ₹${cheapest} looks like a domestic fare`);
    // The date strip agrees with the results for days that have results.
    const day = r.calendar.find((c) => c.date === '2027-02-06');
    const sameDayMin = Math.min(...r.results.filter((x) => x.sameDay).map((x) => x.price));
    assert.equal(day.price, sameDayMin);
  }
  const usIn = await H.search({ origin: 'JFK', destination: 'DEL', depart: '2027-02-06', currency: 'USD' });
  assert.ok(usIn.results.every((x) => !['6E', 'QP', 'SG', 'WN', 'B6'].includes(x.airline)), 'long-haul carriers between the US and India');
  const usDom = await H.search({ origin: 'JFK', destination: 'SFO', depart: '2027-02-06', currency: 'USD' });
  assert.ok(usDom.results.every((x) => ['AA', 'DL', 'UA', 'WN', 'B6', 'AS'].includes(x.airline)));
});

test('a marker that is not a numeric partner ID never reaches booking links', () => {
  reset({ TRAVELPAYOUTS_MARKER: 'abcdef0123456789abcdef0123456789' });
  assert.equal(H.affiliateMarker(), '');
  assert.equal(H.status().affiliate, false);
  reset({ TRAVELPAYOUTS_MARKER: ' 12345 ' });
  assert.equal(H.affiliateMarker(), '12345');
});

test('price market follows where the trip starts', () => {
  reset();
  assert.equal(H.pickMarket({ originCountry: 'IN', destinationCountry: 'IN' }, 'USD'), 'in');
  assert.equal(H.pickMarket({ originCountry: 'IN', destinationCountry: 'US' }, 'USD'), 'in');
  assert.equal(H.pickMarket({ originCountry: 'US', destinationCountry: 'IN' }, 'INR'), 'us');
  assert.equal(H.pickMarket({ originCountry: 'FR', destinationCountry: 'IN' }, 'USD'), 'in');
  assert.equal(H.pickMarket({}, 'INR'), 'in');
  reset({ TRAVELPAYOUTS_MARKET: 'uk' });
  assert.equal(H.pickMarket({ originCountry: 'IN' }, 'USD'), 'uk');
});

test('airport search drops loosely related places', () => {
  const places = [
    { code: 'DEL', name: 'New Delhi', city: 'New Delhi', type: 'city' },
    { code: 'DEL', name: 'Indira Gandhi International Airport', city: 'New Delhi', type: 'airport' },
    { code: 'SEL', name: 'Seoul', city: 'Seoul', type: 'city' },
    { code: 'CAI', name: 'Cairo International Airport', city: 'Cairo', type: 'airport' }
  ];
  assert.deepEqual(H.rankPlaces(places, 'delhi').map((p) => p.code), ['DEL', 'DEL']);
  assert.deepEqual(H.rankPlaces(places, 'cai').map((p) => p.code)[0], 'CAI');
  assert.equal(H.rankPlaces(places, 'zzz').length, 4, 'nothing matches: keep what the service returned');
});

test('live one-way search never shows round-trip prices', async () => {
  reset({ TRAVELPAYOUTS_TOKEN: 'tok' });
  const row = (o) => ({ origin_airport: 'DEL', destination_airport: 'BOM', airline: '6E', flight_number: '2134', transfers: 0, duration_to: 130, link: '/s/2', ...o });
  mockFetch([
    ['airlines.json', [{ code: '6E', name: 'IndiGo' }]],
    ['places2', (url) => [{ type: 'airport', code: url.includes('BOM') ? 'BOM' : 'DEL', name: 'x', country_code: 'IN', coordinates: { lat: 1, lon: 1 } }]],
    ['grouped_prices', { success: true, data: {} }],
    ['prices_for_dates', { success: true, data: [row({ price: 5400, departure_at: '2027-02-06T08:00:00' }), row({ price: 9800, departure_at: '2027-02-06T09:00:00', return_at: '2027-02-10T10:00:00' })] }]
  ]);
  const r = await H.search({ origin: 'DEL', destination: 'BOM', depart: '2027-02-06', currency: 'INR' });
  const day = calls.find((c) => c.url.includes('prices_for_dates') && c.url.includes('departure_at=2027-02-06&'));
  assert.ok(day.url.includes('one_way=true'), 'one-way search asks for one-way tickets');
  assert.ok(day.url.includes('market=in'), 'Indian route reads the Indian price market');
  assert.deepEqual(r.results.map((o) => o.price), [5400], 'round-trip row dropped');
  assert.equal(r.route.domestic, true);
});

test('router: status, errors, POST-only drive, rate limit', async () => {
  reset({ TFL_DEMO: '1' });
  let res = await H.handle(new Request('http://x/api/status'));
  const s = await res.json();
  assert.equal(s.demo, true);
  assert.equal(s.fares, 'demo');
  res = await H.handle(new Request('http://x/api/fares?origin=JFK&destination=DEL'));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('Netlify-CDN-Cache-Control'), /s-maxage=900/);
  res = await H.handle(new Request('http://x/api/fares?origin=NYC1&destination=DEL'));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /3-letter/);
  res = await H.handle(new Request('http://x/api/drive?address=home'));
  assert.equal(res.status, 404, 'addresses are never accepted in the URL');
  res = await H.handle(new Request('http://x/api/drive', { method: 'POST', body: JSON.stringify({ address: 'Edison, NJ', airport: 'EWR' }) }));
  assert.equal((await res.json()).mode, 'demo');
  assert.equal((await H.handle(new Request('http://x/api/nope'))).status, 404);
  let last;
  for (let i = 0; i < 61; i++) last = await H.handle(new Request('http://x/api/fx?from=USD&to=INR'), { ip: '9.9.9.9' });
  assert.equal(last.status, 429);
});
