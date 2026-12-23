// Realistic stand-ins for the outside services, shaped like their real answers.
const AP = {
  DEL: ['New Delhi', 'Indira Gandhi International Airport', 'IN', 'India', 28.556, 77.1],
  BOM: ['Mumbai', 'Chhatrapati Shivaji Maharaj International Airport', 'IN', 'India', 19.089, 72.868],
  BLR: ['Bangalore', 'Kempegowda International Airport', 'IN', 'India', 13.199, 77.706],
  JFK: ['New York', 'John F. Kennedy International Airport', 'US', 'United States', 40.64, -73.78],
  EWR: ['Newark', 'Newark Liberty International Airport', 'US', 'United States', 40.69, -74.17],
  SFO: ['San Francisco', 'San Francisco International Airport', 'US', 'United States', 37.62, -122.38]
};
const place = (c) => ({ type: 'airport', code: c, name: AP[c][1], city_name: AP[c][0], country_code: AP[c][2], country_name: AP[c][3], coordinates: { lat: AP[c][4], lon: AP[c][5] } });
const extra = [{ type: 'city', code: 'SEL', name: 'Seoul', country_code: 'KR', country_name: 'South Korea', coordinates: { lat: 37.5, lon: 127 } }];
const offers = {
  'DEL-BOM': [['6E', 2134, '08:05', 0, 130, 5420], ['AI', 805, '10:00', 0, 135, 6150], ['QP', 1129, '06:15', 0, 125, 4980], ['6E', 5321, '21:40', 1, 290, 4610]],
  'JFK-DEL': [['AI', 102, '11:00', 0, 830, 1120], ['EK', 202, '22:50', 1, 1210, 905], ['UA', 82, '20:40', 0, 845, 1340]]
};
globalThis.__calls = [];
globalThis.fetch = async (url, opts = {}) => {
  url = String(url); globalThis.__calls.push(url);
  const u = new URL(url);
  const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
  if (u.host === 'autocomplete.travelpayouts.com') {
    const t = (u.searchParams.get('term') || '').toLowerCase();
    const hits = Object.keys(AP).filter((c) => c.toLowerCase() === t || AP[c][0].toLowerCase().includes(t) || AP[c][1].toLowerCase().includes(t)).map(place);
    return json([...hits, ...extra]);
  }
  if (url.includes('airlines.json')) return json([['6E', 'IndiGo'], ['AI', 'Air India'], ['QP', 'Akasa Air'], ['EK', 'Emirates'], ['UA', 'United Airlines']].map(([code, name]) => ({ code, name })));
  if (url.includes('prices_for_dates')) {
    const o = u.searchParams.get('origin'), d = u.searchParams.get('destination'), dep = u.searchParams.get('departure_at');
    const oneWay = u.searchParams.get('one_way') === 'true', ret = u.searchParams.get('return_at');
    const cur = u.searchParams.get('currency');
    const day = dep.length === 10 ? dep : dep + '-10';
    const rows = (offers[o + '-' + d] || []).map(([a, n, t, tr, dur, price]) => {
      const inr = o === 'DEL' && d === 'BOM';
      let p = cur === 'inr' ? (inr ? price : price * 85) : (inr ? Math.round(price / 85) : price);
      if (!oneWay) p = Math.round(p * 1.9);
      const r = { origin_airport: o, destination_airport: d, airline: a, flight_number: String(n), departure_at: `${day}T${t}:00+05:30`, transfers: tr, duration: oneWay ? dur : dur * 2, duration_to: dur, price: p, link: `/search/${o}1002${d}1?t=x` };
      if (!oneWay) Object.assign(r, { return_at: `${(ret || '').length === 10 ? ret : day}T09:00:00+05:30`, return_transfers: tr, duration_back: dur });
      return r;
    });
    return json({ success: true, data: rows, currency: cur });
  }
  if (url.includes('grouped_prices')) {
    const dep = u.searchParams.get('departure_at'); const cur = u.searchParams.get('currency');
    const data = {}; for (let i = 1; i <= 28; i++) { const dd = `${dep}-${String(i).padStart(2, '0')}`; data[dd] = { price: cur === 'inr' ? 4000 + (i * 137) % 2500 : 60 + (i * 7) % 40, departure_at: dd }; }
    return json({ success: true, data });
  }
  if (u.host === 'api.frankfurter.dev') { const b = u.searchParams.get('base'), s = u.searchParams.get('symbols'); const r = b === 'USD' && s === 'INR' ? 85.5 : b === 'INR' && s === 'USD' ? 1 / 85.5 : 1; return json({ base: b, date: '2026-12-23', rates: { [s]: r } }); }
  if (u.host === 'nominatim.openstreetmap.org') return json([{ lat: '28.63', lon: '77.22', display_name: 'Connaught Place, New Delhi, Delhi, India' }]);
  if (u.host === 'routing.openstreetmap.de') return json({ code: 'Ok', routes: [{ distance: 19400, duration: 1380 }] });
  if (u.host === 'aerodatabox.p.rapidapi.com') return json([{ destinations: [{ airportIcao: 'VABB', numConsideredFlights: 64, medianDelay: '00:12:00', delayPercentiles: [{ percentile: 80, delay: '00:34:00' }, { percentile: 90, delay: '00:58:00' }] }] }]);
  return json({ error: 'unmocked ' + url }, 500);
};
