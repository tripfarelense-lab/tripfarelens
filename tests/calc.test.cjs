const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../public/assets/calc.js');

const trip = { travelers: 4, checkedBags: 6 };
const jfk = {
  airfareTotal: 4200, durationMin: 840, freeBagsPerPerson: 2, extraBagFee: 150,
  groundToAirportCost: 95, homeToAirportMin: 75, airportBufferMin: 180, groundFromAirportCost: 30, airportToDestMin: 60,
  connections: []
};
const ewr = {
  airfareTotal: 3720, durationMin: 1230, freeBagsPerPerson: 1, extraBagFee: 100, seatFeePerPerson: 35,
  groundToAirportCost: 40, homeToAirportMin: 35, airportBufferMin: 180, groundFromAirportCost: 30, airportToDestMin: 60,
  connections: [{ airport: 'FRA', layoverMin: 95, transferMin: 60, separateTicket: false }]
};

test('cost breakdown counts extra bags for the group', () => {
  const b = C.costBreakdown(ewr, trip);
  assert.equal(b.extraBags, 2);
  assert.equal(b.checkedBagFees, 200);
  assert.equal(b.seats, 140);
  assert.equal(b.ground, 70);
  assert.equal(b.total, 4130);
  assert.equal(b.perPerson, 1032.5);
  const a = C.costBreakdown(jfk, trip);
  assert.equal(a.extraBags, 0);
  assert.equal(a.total, 4325);
});

test('blank fields count as zero and strings are parsed', () => {
  const b = C.costBreakdown({ airfareTotal: '1,000', extraBagFee: '' }, { travelers: '2', checkedBags: '' });
  assert.equal(b.total, 1000);
  assert.equal(b.pax, 2);
});

test('door-to-door time requires an itinerary duration', () => {
  assert.equal(C.doorToDoorMinutes(jfk), 1155);
  assert.equal(C.doorToDoorMinutes({ homeToAirportMin: 30 }), null);
});

test('compare: fare looks cheaper, real gap smaller, break-even per traveler-hour', () => {
  const r = C.compare(jfk, ewr, trip);
  assert.equal(r.complete, true);
  assert.equal(r.fareCheaper, 'B');
  assert.equal(r.fareGap, 480);
  assert.equal(r.cheaper, 'B');
  assert.equal(r.costGap, 195);
  assert.equal(r.faster, 'A');
  assert.equal(r.timeGapMin, 350);
  assert.ok(Math.abs(r.breakEvenPerTravelerHour - 195 / ((350 / 60) * 4)) < 1e-9);
  assert.equal(r.recommendation.basis, 'tradeoff');
  assert.equal(r.recommendation.pick, null);
});

test('value of time decides a trade-off', () => {
  const high = C.compare(jfk, ewr, Object.assign({ valueOfTimePerHour: 20 }, trip));
  assert.equal(high.recommendation.basis, 'value-of-time');
  assert.equal(high.recommendation.pick, 'A');
  const low = C.compare(jfk, ewr, Object.assign({ valueOfTimePerHour: 5 }, trip));
  assert.equal(low.recommendation.pick, 'B');
});

test('cheaper and faster wins outright', () => {
  const r = C.compare(Object.assign({}, ewr, { durationMin: 600 }), jfk, trip);
  assert.equal(r.recommendation.basis, 'cheaper-and-faster');
  assert.equal(r.recommendation.pick, 'A');
  assert.equal(r.breakEvenPerTravelerHour, null);
});

test('exact tie', () => {
  const r = C.compare(jfk, Object.assign({}, jfk), trip);
  assert.equal(r.recommendation.basis, 'tie');
});

test('incomplete comparison is flagged', () => {
  const r = C.compare(jfk, { airfareTotal: 100 }, trip);
  assert.equal(r.complete, false);
  assert.equal(r.recommendation, undefined);
});

test('budget flags', () => {
  const r = C.compare(jfk, ewr, Object.assign({ budget: 4200 }, trip));
  assert.equal(r.overBudget.A, true);
  assert.equal(r.overBudget.B, false);
});

test('connection scenarios use the traveler transfer estimate', () => {
  const s = C.connectionScenarios({ layoverMin: 95, transferMin: 60 });
  assert.deepEqual(s.map(x => x.buffer), [35, 5, -25, -55]);
  assert.deepEqual(s.map(x => x.status), ['ok', 'tight', 'missed', 'missed']);
  assert.equal(C.connectionScenarios({ layoverMin: 95 }), null);
});

test('risk levels', () => {
  assert.equal(C.itineraryRisk({ connections: [] }).level, 'none');
  assert.equal(C.itineraryRisk({ connections: [{ layoverMin: 300, transferMin: 60 }] }).level, 'low');
  assert.equal(C.itineraryRisk(ewr).level, 'medium'); // missed at +60
  assert.equal(C.itineraryRisk({ connections: [{ layoverMin: 80, transferMin: 60 }] }).level, 'high'); // missed at +30
  assert.equal(C.itineraryRisk({ connections: [{ layoverMin: 180, transferMin: 150, separateTicket: true }] }).level, 'high');
  assert.equal(C.itineraryRisk({ connections: [{ layoverMin: 400, transferMin: 60, separateTicket: true }] }).level, 'medium');
  assert.equal(C.itineraryRisk({ connections: [{ layoverMin: 120 }] }).level, 'unknown');
});

test('recommendation warns when the pick has a high-risk connection', () => {
  const t = { travelers: 1, checkedBags: 2 };
  const one = { airfareTotal: 980, durationMin: 1260, freeBagsPerPerson: 2, connections: [{ layoverMin: 150, transferMin: 60 }] };
  const two = { airfareTotal: 760, durationMin: 1140, freeBagsPerPerson: 1, extraBagFee: 90, connections: [{ layoverMin: 180, transferMin: 150, separateTicket: true }] };
  const r = C.compare(one, two, t);
  assert.equal(r.recommendation.pick, 'B');
  assert.deepEqual(r.recommendation.notes, ['risk']);
});

test('door-to-door times within 15 minutes count as the same', () => {
  const a = { airfareTotal: 31690, durationMin: 124 };
  const b = { airfareTotal: 33696, durationMin: 120 };
  const r = C.compare(a, b, { travelers: 2 });
  assert.equal(r.timeGapMin, 4);
  assert.equal(r.faster, null);
  assert.equal(r.breakEvenPerTravelerHour, null);
  assert.equal(r.recommendation.basis, 'cheaper-same-time');
  assert.equal(r.recommendation.pick, 'A');
  const c = C.compare(a, { airfareTotal: 33696, durationMin: 100 }, { travelers: 2 });
  assert.equal(c.faster, 'B', '24 minutes is a real difference');
});
