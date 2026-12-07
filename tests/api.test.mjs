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
  for (const k of ['TRAVELPAYOUTS_TOKEN', 'TRAVELPAYOUTS_MARKER', 'TRAVELPAYOUTS_MARKET', 'AERODATABOX_RAPIDAPI_KEY', 'TFL_DEMO']) delete process.env[k];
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
  assert.equal(calls.length, 2, 'retries with the month when the day is empty');
  assert.ok(calls[1].url.includes('departure_at=2027-03'));
  assert.ok(!calls[0].url.includes('tok'), 'token is not in the URL');
  assert.equal(calls[0].headers['X-Access-Token'], 'tok');
  assert.ok(calls[0].url.includes('market=us'));
  assert.match(r.note, /exact day/);
  assert.deepEqual(r.results[0], {
    price: 612, currency: 'USD', airline: 'AI', flightNumber: 'AI102', departureAt: '2027-03-14T21:05:00-04:00', transfers: 0,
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
  reset({ TRAVELPAYOUTS_TOKEN: 'tok', TRAVELPAYOUTS_MARKER: 'm1' });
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
  assert.equal(r.results[0].bookingUrl, 'https://www.aviasales.com/s/1?marker=m1');
  assert.deepEqual(r.calendar, [{ date: '2027-03-10', price: 612 }, { date: '2027-03-11', price: 640 }]);
  const pf = calls.filter((c) => c.url.includes('prices_for_dates'));
  assert.equal(pf.length, 2);
  assert.ok(calls.every((c) => !c.url.includes('tok')), 'token never in a URL');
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
