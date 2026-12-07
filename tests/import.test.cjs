const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../public/assets/import.js');

test('parses a labeled quote', () => {
  const r = I.parseLabeledText([
    'Airline: Example Air',
    'From: New York (JFK)',
    'To: DEL',
    'Total fare: $4,215.60',
    'Duration: 19h 25m',
    'Checked bags: 2 x 23kg',
    'Bag fee: USD 100',
    'Seat fee: ₹1,500',
    'Layover: 2h 10m in DOH',
    'Transfer time: 75 min',
    'Layover 2: 1h 5m BAH',
    'Separate tickets: yes',
    'Meal: vegetarian'
  ].join('\n'));
  assert.equal(r.fields.airline, 'Example Air');
  assert.equal(r.fields.fromAirport, 'JFK');
  assert.equal(r.fields.toAirport, 'DEL');
  assert.equal(r.fields.airfareTotal, 4215.6);
  assert.equal(r.fields.durationMin, 1165);
  assert.equal(r.fields.freeBagsPerPerson, 2);
  assert.equal(r.fields.extraBagFee, 100);
  assert.equal(r.fields.seatFeePerPerson, 1500);
  assert.equal(r.connections.length, 2);
  assert.deepEqual(r.connections[0], { airport: 'DOH', layoverMin: 130, transferMin: 75, separateTicket: false });
  assert.deepEqual(r.connections[1], { airport: 'BAH', layoverMin: 65, transferMin: null, separateTicket: true });
  assert.deepEqual(r.unmatched, ['Meal']);
});

test('missing fields are absent, never filled with defaults or samples', () => {
  const r = I.parseLabeledText('Fare: $900');
  assert.deepEqual(Object.keys(r.fields), ['airfareTotal']);
  assert.deepEqual(r.found, ['airfareTotal']);
  assert.equal(r.connections.length, 0);
});

test('empty or unlabeled text finds nothing', () => {
  assert.equal(I.parseLabeledText('').found.length, 0);
  assert.equal(I.parseLabeledText('just some words\nno labels here').found.length, 0);
});

test('duration formats', () => {
  assert.equal(I.parseDuration('14h'), 840);
  assert.equal(I.parseDuration('14 hours 5 minutes'), 845);
  assert.equal(I.parseDuration('20:30'), 1230);
  assert.equal(I.parseDuration('95 min'), 95);
  assert.equal(I.parseDuration('soon'), null);
});

test('sanitize drops invalid AI output and keeps nulls blank', () => {
  const r = I.sanitize({
    airline: 'Example Air', airfareTotal: null, durationMin: -5, fromAirport: 'jfk',
    freeBagsPerPerson: 1.6, extraBagFee: 'abc', invented: 123,
    connections: [{ airport: 'doh', layoverMin: 120, separateTicket: true }, { layoverMin: null }]
  });
  assert.deepEqual(r.fields, { airline: 'Example Air', fromAirport: 'JFK', freeBagsPerPerson: 2 });
  assert.deepEqual(r.connections, [{ airport: 'DOH', layoverMin: 120, transferMin: null, separateTicket: true }]);
  assert.deepEqual(I.sanitize(null).found, []);
});
