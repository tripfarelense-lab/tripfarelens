/*
 * TripFareLens calculation engine.
 * Pure functions, no DOM. Loaded as a classic script in the browser
 * (exposes window.TFLCalc) and as a CommonJS module in Node tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TFLCalc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Delay scenarios used by the connection simulator, in minutes. */
  var DELAYS = [0, 30, 60, 90];
  /** A connection with less than this many spare minutes is "tight". */
  var TIGHT_BUFFER_MIN = 30;
  /** Door-to-door times closer than this are treated as the same (no time trade-off). */
  var TIME_TIE_MIN = 15;
  var RISK_RANK = { none: 0, low: 1, unknown: 1, medium: 2, high: 3 };

  /** Parse a value to a finite number, or null when blank/invalid. */
  function num(v) {
    if (v === '' || v === null || v === undefined) return null;
    var n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  function z(v) { var n = num(v); return n === null ? 0 : n; }

  function travelers(trip) {
    var n = Math.round(z(trip && trip.travelers));
    return n >= 1 ? n : 1;
  }

  /**
   * Full cost of one quote for the whole group.
   * All money fields are for the whole itinerary as quoted.
   */
  function costBreakdown(q, trip) {
    q = q || {};
    var pax = travelers(trip);
    var airfare = z(q.airfareTotal);
    var bagsNeeded = Math.max(0, z(trip && trip.checkedBags));
    var freeBags = Math.max(0, z(q.freeBagsPerPerson)) * pax;
    var extraBags = Math.max(0, bagsNeeded - freeBags);
    var checkedBagFees = extraBags * z(q.extraBagFee);
    var carryOnFees = z(q.carryOnFeePerPerson) * pax;
    var bags = checkedBagFees + carryOnFees;
    var seats = z(q.seatFeePerPerson) * pax;
    var ground = z(q.groundToAirportCost) + z(q.groundFromAirportCost);
    var overnight = z(q.overnightCost);
    var other = z(q.otherFees);
    var total = airfare + bags + seats + ground + overnight + other;
    return {
      pax: pax,
      airfare: airfare,
      extraBags: extraBags,
      checkedBagFees: checkedBagFees,
      carryOnFees: carryOnFees,
      bags: bags,
      seats: seats,
      ground: ground,
      overnight: overnight,
      other: other,
      total: total,
      perPerson: total / pax,
      extras: total - airfare
    };
  }

  /** Door-to-door minutes, or null if the itinerary duration is missing. */
  function doorToDoorMinutes(q) {
    q = q || {};
    var flight = num(q.durationMin);
    if (flight === null) return null;
    return z(q.homeToAirportMin) + z(q.airportBufferMin) + flight + z(q.airportToDestMin);
  }

  function timeParts(q) {
    q = q || {};
    return {
      toAirport: z(q.homeToAirportMin),
      buffer: z(q.airportBufferMin),
      flight: z(q.durationMin),
      fromAirport: z(q.airportToDestMin)
    };
  }

  /**
   * Remaining buffer for one connection under each delay scenario.
   * Uses the traveler's own transfer-time estimate. Returns null if the
   * layover or transfer estimate is missing.
   */
  function connectionScenarios(c) {
    var layover = num(c && c.layoverMin);
    var need = num(c && c.transferMin);
    if (layover === null || need === null) return null;
    return DELAYS.map(function (d) {
      var buffer = layover - d - need;
      var status = buffer >= TIGHT_BUFFER_MIN ? 'ok' : buffer >= 0 ? 'tight' : 'missed';
      return { delay: d, buffer: buffer, status: status };
    });
  }

  function itineraryRisk(q) {
    var conns = ((q && q.connections) || []).filter(function (c) {
      return num(c.layoverMin) !== null;
    });
    if (!conns.length) return { level: 'none', connections: [] };
    var level = 'low';
    var details = conns.map(function (c) {
      var scen = connectionScenarios(c);
      var d = {
        airport: c.airport || '', separateTicket: !!c.separateTicket, scenarios: scen,
        inboundFlight: c.inboundFlight || '', delayStats: c.delayStats || null
      };
      if (!scen) {
        d.level = 'unknown';
        d.missedAtDelay = null;
      } else {
        var missed = scen.filter(function (s) { return s.status === 'missed'; })[0];
        var anyTight = scen.some(function (s) { return s.status === 'tight'; });
        d.missedAtDelay = missed ? missed.delay : null;
        if (missed && (missed.delay <= 30 || (c.separateTicket && missed.delay <= 60))) d.level = 'high';
        else if (missed || anyTight || c.separateTicket) d.level = 'medium';
        else d.level = 'low';
      }
      if (RISK_RANK[d.level] > RISK_RANK[level]) level = d.level;
      return d;
    });
    var incomplete = details.some(function (d) { return d.level === 'unknown'; });
    if (incomplete && level === 'low') level = 'unknown';
    return { level: level, connections: details, incomplete: incomplete };
  }

  /** A quote is comparable once it has an airfare and an itinerary duration. */
  function hasCore(q) {
    return !!q && num(q.airfareTotal) !== null && num(q.durationMin) !== null;
  }

  function other(k) { return k === 'A' ? 'B' : 'A'; }

  function compare(a, b, trip) {
    trip = trip || {};
    var pax = travelers(trip);
    var r = {
      pax: pax,
      cost: { A: costBreakdown(a, trip), B: costBreakdown(b, trip) },
      time: { A: doorToDoorMinutes(a), B: doorToDoorMinutes(b) },
      timeParts: { A: timeParts(a), B: timeParts(b) },
      risk: { A: itineraryRisk(a), B: itineraryRisk(b) },
      ready: { A: hasCore(a), B: hasCore(b) }
    };
    r.complete = r.ready.A && r.ready.B;
    var budget = num(trip.budget);
    r.budget = budget;
    r.overBudget = {
      A: budget !== null && r.cost.A.total > budget,
      B: budget !== null && r.cost.B.total > budget
    };
    if (!r.complete) return r;

    var fareDiff = r.cost.A.airfare - r.cost.B.airfare;
    r.fareCheaper = fareDiff > 0 ? 'B' : fareDiff < 0 ? 'A' : null;
    r.fareGap = Math.abs(fareDiff);

    var totalDiff = r.cost.A.total - r.cost.B.total;
    r.cheaper = totalDiff > 0 ? 'B' : totalDiff < 0 ? 'A' : null;
    r.costGap = Math.abs(totalDiff);
    r.costGapPerPerson = r.costGap / pax;

    var timeDiff = r.time.A - r.time.B;
    r.timeGapMin = Math.abs(timeDiff);
    r.faster = r.timeGapMin < TIME_TIE_MIN ? null : timeDiff > 0 ? 'B' : 'A';

    r.breakEvenPerTravelerHour = null;
    if (r.cheaper && r.faster && r.cheaper !== r.faster && r.timeGapMin > 0) {
      r.breakEvenPerTravelerHour = r.costGap / ((r.timeGapMin / 60) * pax);
    }

    var vot = num(trip.valueOfTimePerHour);
    r.valueOfTime = vot;
    if (vot !== null) {
      r.effective = {
        A: r.cost.A.total + vot * pax * (r.time.A / 60),
        B: r.cost.B.total + vot * pax * (r.time.B / 60)
      };
    }
    r.recommendation = recommend(r);
    return r;
  }

  /**
   * Decide which flight is the better choice.
   * basis: tie | same-cost-faster | cheaper-and-faster | cheaper-same-time
   *        | value-of-time | tradeoff (needs the traveler's value of time)
   */
  function recommend(r) {
    var pick = null;
    var basis;
    if (!r.cheaper && !r.faster) basis = 'tie';
    else if (!r.cheaper) { pick = r.faster; basis = 'same-cost-faster'; }
    else if (!r.faster) { pick = r.cheaper; basis = 'cheaper-same-time'; }
    else if (r.cheaper === r.faster) { pick = r.cheaper; basis = 'cheaper-and-faster'; }
    else if (r.effective) {
      pick = r.effective.A <= r.effective.B ? 'A' : 'B';
      basis = 'value-of-time';
    } else basis = 'tradeoff';

    var notes = [];
    if (pick) {
      if (RISK_RANK[r.risk[pick].level] >= 3 && RISK_RANK[r.risk[other(pick)].level] < 3) notes.push('risk');
      if (r.overBudget[pick] && !r.overBudget[other(pick)]) notes.push('budget');
    }
    return { pick: pick, basis: basis, notes: notes };
  }

  return {
    DELAYS: DELAYS,
    TIGHT_BUFFER_MIN: TIGHT_BUFFER_MIN,
    TIME_TIE_MIN: TIME_TIE_MIN,
    num: num,
    travelers: travelers,
    costBreakdown: costBreakdown,
    doorToDoorMinutes: doorToDoorMinutes,
    connectionScenarios: connectionScenarios,
    itineraryRisk: itineraryRisk,
    hasCore: hasCore,
    compare: compare,
    recommend: recommend
  };
});
