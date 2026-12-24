/*
 * TripFareLens browser app. Depends on site.config.js, calc.js and import.js.
 */
(function () {
  'use strict';

  var CFG = window.TFL_CONFIG || {};
  var C = window.TFLCalc;
  var I = window.TFLImport;
  var API = window.TFLApi || { status: null, init: function () { return Promise.resolve(null); } };
  function live() { return !!API.status; }
  var STORE_KEY = 'tfl:v1';
  var params = new URLSearchParams(location.search);

  // ---------------------------------------------------------------- schema

  var QUOTE_GROUPS = [
    { id: 'fare', legend: 'Fare and schedule', fields: [
      { key: 'airline', label: 'Airline(s)', type: 'text', ph: 'e.g. the operating airline' },
      { key: 'airfareTotal', label: 'Airfare, all travelers', type: 'money', ph: '0' },
      { key: 'fromAirport', label: 'Departs from', type: 'airport', ph: 'JFK' },
      { key: 'toAirport', label: 'Arrives at', type: 'airport', ph: 'DEL' },
      { key: 'durationMin', label: 'Itinerary duration, including layovers', type: 'duration', wide: true }
    ] },
    { legend: 'Bags and seats', fields: [
      { key: 'freeBagsPerPerson', label: 'Free checked bags per person', type: 'count', ph: '0' },
      { key: 'extraBagFee', label: 'Fee per extra checked bag', type: 'money', ph: '0' },
      { key: 'carryOnFeePerPerson', label: 'Carry-on fee per person', type: 'money', ph: '0' },
      { key: 'seatFeePerPerson', label: 'Seat selection per person', type: 'money', ph: '0' }
    ] },
    { id: 'ground', legend: 'Getting to and from the airport', fields: [
      { key: 'groundToAirportCost', label: 'Home → airport cost (group)', type: 'money', ph: '0' },
      { key: 'homeToAirportMin', label: 'Home → airport time', type: 'minutes', ph: '0' },
      { key: 'groundFromAirportCost', label: 'Airport → destination cost (group)', type: 'money', ph: '0' },
      { key: 'airportToDestMin', label: 'Airport → destination time', type: 'minutes', ph: '0' },
      { key: 'airportBufferMin', label: 'Time at the airport before departure', type: 'minutes', ph: '180', wide: true }
    ] },
    { legend: 'Other costs', fields: [
      { key: 'overnightCost', label: 'Overnight costs (hotel, meals)', type: 'money', ph: '0' },
      { key: 'otherFees', label: 'Other fees (transit visa, etc.)', type: 'money', ph: '0' }
    ] }
  ];
  var QUOTE_KEYS = [];
  var MONEY_KEYS = [];
  QUOTE_GROUPS.forEach(function (g) { g.fields.forEach(function (f) { QUOTE_KEYS.push(f.key); if (f.type === 'money') MONEY_KEYS.push(f.key); }); });

  function blankQuote(label) {
    var q = { label: label || '', connections: [] };
    QUOTE_KEYS.forEach(function (k) { q[k] = ''; });
    return q;
  }
  function blankConnection() {
    return { airport: '', layoverMin: '', transferMin: '', separateTicket: false };
  }
  function defaultState() {
    return {
      trip: { from: '', to: '', date: '', ret: '', direct: false, travelers: 1, checkedBags: '', currency: CFG.defaultCurrency || 'USD', budget: '', valueOfTimePerHour: '', homeAddress: '', destAddress: '' },
      quotes: { A: blankQuote('Flight A'), B: blankQuote('Flight B') },
      review: { A: [], B: [] },
      isExample: false
    };
  }

  // -------------------------------------------------------------- examples
  // Illustrative numbers only. Never live fares.

  function ex(label, o) { var q = blankQuote(label); Object.keys(o).forEach(function (k) { q[k] = o[k]; }); return q; }
  var EXAMPLES = {
    'jfk-ewr': {
      trip: { from: 'New York area', to: 'DEL', travelers: 4, checkedBags: 6, currency: 'USD' },
      A: ex('Nonstop from JFK', { airline: 'Example Air', fromAirport: 'JFK', toAirport: 'DEL', airfareTotal: 4200, durationMin: 840,
        freeBagsPerPerson: 2, extraBagFee: 150, groundToAirportCost: 95, homeToAirportMin: 75, airportBufferMin: 180,
        groundFromAirportCost: 30, airportToDestMin: 60 }),
      B: ex('One stop from Newark', { airline: 'Sample Airways', fromAirport: 'EWR', toAirport: 'DEL', airfareTotal: 3720, durationMin: 1230,
        freeBagsPerPerson: 1, extraBagFee: 100, seatFeePerPerson: 35, groundToAirportCost: 40, homeToAirportMin: 35, airportBufferMin: 180,
        groundFromAirportCost: 30, airportToDestMin: 60,
        connections: [{ airport: 'FRA', layoverMin: 95, transferMin: 60, separateTicket: false }] })
    },
    'bags': {
      trip: { from: 'ORD', to: 'BOM', travelers: 2, checkedBags: 4, currency: 'USD' },
      A: ex('Basic fare, no bags', { airline: 'Example Air', fromAirport: 'ORD', toAirport: 'BOM', airfareTotal: 1580, durationMin: 1080,
        freeBagsPerPerson: 0, extraBagFee: 120, seatFeePerPerson: 40, airportBufferMin: 180, homeToAirportMin: 45, airportToDestMin: 60,
        connections: [{ airport: 'LHR', layoverMin: 140, transferMin: 75, separateTicket: false }] }),
      B: ex('Standard fare, 2 bags', { airline: 'Sample Airways', fromAirport: 'ORD', toAirport: 'BOM', airfareTotal: 1890, durationMin: 1020,
        freeBagsPerPerson: 2, extraBagFee: 120, airportBufferMin: 180, homeToAirportMin: 45, airportToDestMin: 60,
        connections: [{ airport: 'DOH', layoverMin: 120, transferMin: 60, separateTicket: false }] })
    },
    'self-transfer': {
      trip: { from: 'SFO', to: 'HYD', travelers: 1, checkedBags: 2, currency: 'USD' },
      A: ex('One ticket via Doha', { airline: 'Example Air', fromAirport: 'SFO', toAirport: 'HYD', airfareTotal: 980, durationMin: 1260,
        freeBagsPerPerson: 2, airportBufferMin: 180, homeToAirportMin: 40, airportToDestMin: 50,
        connections: [{ airport: 'DOH', layoverMin: 150, transferMin: 60, separateTicket: false }] }),
      B: ex('Two separate tickets via Dubai', { airline: 'Sample Airways + Budget Jet', fromAirport: 'SFO', toAirport: 'HYD', airfareTotal: 760,
        durationMin: 1140, freeBagsPerPerson: 1, extraBagFee: 90, airportBufferMin: 180, homeToAirportMin: 40, airportToDestMin: 50,
        connections: [{ airport: 'DXB', layoverMin: 180, transferMin: 150, separateTicket: true }] })
    }
  };

  // ------------------------------------------------------------- utilities

  function $(sel, root) { return (root || document).querySelector(sel); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function debounce(fn, ms) { var t; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; }

  var fmtCache = {};
  function money(v) {
    var cur = state.trip.currency === 'INR' ? 'INR' : 'USD';
    if (!fmtCache[cur]) {
      fmtCache[cur] = new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: cur, maximumFractionDigits: 0 });
    }
    return fmtCache[cur].format(Math.round(v));
  }
  function moneyExact(v) {
    var cur = state.trip.currency === 'INR' ? 'INR' : 'USD';
    return new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: cur, maximumFractionDigits: v < 100 ? 2 : 0 }).format(v);
  }
  function dur(min) {
    min = Math.round(Math.abs(min));
    var h = Math.floor(min / 60), m = min % 60;
    if (!h) return m + 'm';
    return m ? h + 'h ' + m + 'm' : h + 'h';
  }
  function nameOf(k) { var l = (state.quotes[k].label || '').trim(); return l || 'Flight ' + k; }

  // ------------------------------------------------------------- analytics
  // Counts only event names and coarse properties. Never prices or quote text.

  var Analytics = {
    track: function (name, props) {
      props = props || {};
      try {
        var counts = JSON.parse(localStorage.getItem('tfl:events') || '{}');
        counts[name] = (counts[name] || 0) + 1;
        localStorage.setItem('tfl:events', JSON.stringify(counts));
      } catch (e) { /* storage unavailable */ }
      var a = CFG.analytics || {};
      if (a.endpoint) {
        var body = JSON.stringify({ event: name, props: props, path: location.pathname, ts: Date.now() });
        try {
          if (navigator.sendBeacon) navigator.sendBeacon(a.endpoint, new Blob([body], { type: 'application/json' }));
          else fetch(a.endpoint, { method: 'POST', body: body, keepalive: true, headers: { 'Content-Type': 'application/json' } });
        } catch (e) { /* ignore */ }
      }
      try { if (window.umami && typeof window.umami.track === 'function') window.umami.track(name, props); } catch (e) { /* ignore */ }
      if (a.debug || params.get('debug') === '1') { console.info('[TripFareLens event]', name, props); renderDebug(); }
    }
  };

  function renderDebug() {
    var el = $('#debug-panel');
    if (!el || !((CFG.analytics || {}).debug || params.get('debug') === '1')) return;
    var counts = {};
    try { counts = JSON.parse(localStorage.getItem('tfl:events') || '{}'); } catch (e) { /* ignore */ }
    el.hidden = false;
    el.innerHTML = '<b>Events in this browser</b><br>' + (Object.keys(counts).map(function (k) {
      return esc(k) + ': ' + counts[k];
    }).join('<br>') || 'none yet') + '<br><button type="button" class="btn small ghost" id="dbg-clear" style="margin-top:6px">Clear</button>';
    $('#dbg-clear').onclick = function () { try { localStorage.removeItem('tfl:events'); } catch (e) { /* ignore */ } renderDebug(); };
  }

  // ----------------------------------------------------------------- state

  var state = defaultState();
  var session = { started: false, completed: false, feedback: null };

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ trip: state.trip, quotes: state.quotes, isExample: state.isExample })); } catch (e) { /* ignore */ }
  }
  var saveSoon = debounce(save, 300);

  function load() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var s = JSON.parse(raw);
      var d = defaultState();
      Object.assign(d.trip, s.trip || {});
      ['A', 'B'].forEach(function (k) {
        if (s.quotes && s.quotes[k]) {
          d.quotes[k] = Object.assign(blankQuote(), s.quotes[k]);
          if (!Array.isArray(d.quotes[k].connections)) d.quotes[k].connections = [];
        }
      });
      d.isExample = !!s.isExample;
      state = d;
    } catch (e) { /* ignore corrupt storage */ }
  }

  function loadExample(id) {
    var e = EXAMPLES[id] || EXAMPLES['jfk-ewr'];
    var d = defaultState();
    Object.assign(d.trip, e.trip);
    d.quotes.A = clone(e.A);
    d.quotes.B = clone(e.B);
    d.isExample = true;
    state = d;
    renderAll();
    save();
    Analytics.track('example_loaded', { example: id });
  }

  // ------------------------------------------------------------ trip form

  function bindTrip() {
    document.querySelectorAll('[data-trip]').forEach(function (el) {
      el.addEventListener('input', function () {
        var key = el.dataset.trip;
        var prev = state.trip[key];
        if (key === 'currency') { onCurrencyChange(prev, el.value); return; }
        state.trip[key] = el.type === 'checkbox' ? el.checked : el.value;
        if (key === 'travelers' && searchState.data) renderSearch();
        renderResults();
        saveSoon();
      });
      if (el.dataset.trip === 'from' || el.dataset.trip === 'to' || el.type === 'date') {
        el.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); runSearch(); } });
      }
    });
    // A city name left in From/To is swapped for the top airport suggestion's code.
    ['#trip-from', '#trip-to'].forEach(function (sel) {
      $(sel).addEventListener('change', function () {
        var el = $(sel);
        var code = resolveAirportInput(el);
        if (code !== null) { state.trip[el.dataset.trip] = code; saveSoon(); }
      });
    });
    $('#search-btn').addEventListener('click', runSearch);
    $('#load-example').addEventListener('click', function () { loadExample('jfk-ewr'); });
    $('#reset-all').addEventListener('click', function () {
      state = defaultState();
      fareResults = { A: null, B: null }; fareNotes = { A: '', B: '' }; rideNotes = { A: [], B: [] };
      searchState = newSearchState();
      $('#search-results').hidden = true;
      renderTray();
      $('#fx-notice').hidden = true;
      renderAll();
      save();
    });
  }

  /**
   * Turn what the traveler typed into an airport code. "jfk" stays JFK if it's a known
   * code; a city or word like "new" or "delhi" becomes the top suggestion's code.
   * Returns the new value, or null if nothing changed.
   */
  function resolveAirportInput(el) {
    var v = el.value.trim();
    if (!v) return null;
    var dl = document.getElementById(el.dataset.ac);
    // Suggestions left over from an earlier entry must never replace what was typed now
    // (typing JFK quickly after a DEL search used to turn JFK back into DEL).
    var fresh = dl && (dl.dataset.term || '').toLowerCase() === v.toLowerCase();
    var opts = fresh ? Array.prototype.slice.call(dl.querySelectorAll('option')).map(function (o) { return o.value; }) : [];
    var up = v.toUpperCase();
    var next = opts.indexOf(up) >= 0 ? up : opts.length ? opts[0] : (/^[A-Za-z]{3}$/.test(v) ? up : null);
    if (next === null || next === v) return null;
    el.value = next;
    return next;
  }

  function fillTrip() {
    document.querySelectorAll('[data-trip]').forEach(function (el) {
      var v = state.trip[el.dataset.trip];
      if (el.type === 'checkbox') el.checked = !!v;
      else el.value = v == null ? '' : v;
    });
  }

  function updateSearchLink() {
    var note = $('#search-note');
    if (!note) return;
    if (!live() && apiChecked) {
      note.innerHTML = 'Flight search needs the TripFareLens server. Start it with <b>Start TripFareLens</b> (or <code>npm start</code>), then open http://localhost:8080. You can still enter your own quotes below.';
    }
  }

  // ----------------------------------------------------------- quote forms

  function fieldHtml(k, f, q, review) {
    var cls = review.indexOf(f.key) >= 0 ? ' class="review"' : '';
    var wide = f.wide ? ' wide' : '';
    var base = 'data-q="' + k + '" data-f="' + f.key + '"';
    if (f.type === 'duration') {
      var total = C.num(q.durationMin);
      var h = total === null ? '' : Math.floor(total / 60);
      var m = total === null ? '' : total % 60;
      return '<div class="field' + wide + '"><span>' + esc(f.label) + '</span><div class="duration">' +
        '<label><input ' + base + ' data-dur="h" type="number" min="0" max="99" inputmode="numeric" aria-label="Hours" value="' + h + '"' + cls + ' placeholder="0"><span class="unit">hours</span></label>' +
        '<label><input ' + base + ' data-dur="m" type="number" min="0" max="59" inputmode="numeric" aria-label="Minutes" value="' + m + '"' + cls + ' placeholder="0"><span class="unit">min</span></label>' +
        '</div></div>';
    }
    var type = f.type === 'text' || f.type === 'airport' ? 'text' : 'number';
    var extra = type === 'number' ? ' min="0" step="' + (f.type === 'money' ? 'any' : '1') + '" inputmode="decimal"' : ' autocomplete="off"';
    var dl = '';
    if (f.type === 'airport') {
      var dlId = 'dl-' + k + '-' + f.key;
      extra += ' maxlength="40" style="text-transform:uppercase" list="' + dlId + '" data-ac="' + dlId + '"';
      dl = '<datalist id="' + dlId + '"></datalist>';
    }
    var label = esc(f.label) + (f.type === 'minutes' ? ' <em>minutes</em>' : '');
    return '<label class="field' + wide + '"><span>' + label + '</span><input ' + base + ' type="' + type + '"' + extra +
      ' placeholder="' + esc(f.ph || '') + '" value="' + esc(q[f.key]) + '"' + cls + '>' + dl + '</label>';
  }

  function renderQuote(k) {
    var q = state.quotes[k];
    var review = state.review[k] || [];
    var html = '<section class="card quote" data-key="' + k + '" aria-label="Flight ' + k + '">' +
      '<div class="card-head"><div class="quote-title"><span class="quote-tag">' + k + '</span>' +
      '<input data-q="' + k + '" data-f="label" type="text" value="' + esc(q.label) + '" aria-label="Name for flight ' + k + '" maxlength="60"></div>' +
      '<span class="head-actions">' + (q.bookingUrl ? '<a class="btn primary small" href="' + esc(q.bookingUrl) + '" target="_blank" rel="noopener' + (API.status && API.status.affiliate ? ' sponsored' : '') + '" data-partner="aviasales">View deal ↗</a>' : '') +
      '<button type="button" class="btn ghost small" data-action="toggle-import" data-q="' + k + '">Import quote</button></span></div>' +
      '<div class="import-panel" id="import-' + k + '" hidden>' +
      '<label class="field"><span>Paste quote text</span><textarea id="import-text-' + k + '" placeholder="Airline: Example Air&#10;Fare: $1,240&#10;Duration: 19h 25m&#10;Checked bags: 2 x 23kg&#10;Bag fee: $100&#10;Layover: 2h 10m DOH"></textarea></label>' +
      '<div class="import-actions"><button type="button" class="btn primary small" data-action="import-text" data-q="' + k + '">Read labeled text</button>' +
      '<button type="button" class="btn ghost small" data-action="import-ai" data-q="' + k + '" hidden>Extract with on-device AI</button>' +
      '<button type="button" class="btn link small" data-action="toggle-import" data-q="' + k + '">Cancel</button></div>' +
      '<p class="import-status muted" id="import-status-' + k + '">Importing replaces this flight\'s current values. Anything not found stays blank.</p></div>';
    if (review.length) {
      html += '<div class="notice warn" id="review-' + k + '">Imported ' + review.length + ' value' + (review.length > 1 ? 's' : '') +
        '. Check the highlighted fields against your quote. Fields that weren\'t found were left blank.</div>';
    }
    QUOTE_GROUPS.forEach(function (g) {
      html += '<fieldset><legend>' + esc(g.legend) + '</legend><div class="grid qgrid">';
      g.fields.forEach(function (f) { html += fieldHtml(k, f, q, review); });
      html += '</div>';
      if (g.id === 'fare' && live() && API.status.fares !== 'off') {
        html += '<div class="api-row"><button type="button" class="btn ghost small" data-action="fetch-fare" data-q="' + k + '">Fetch a recent price</button>' +
          '<span class="badge' + (API.status.fares === 'live' ? ' live' : '') + '">' + (API.status.fares === 'live' ? 'Aviasales' : 'Demo') + '</span>' +
          '<span class="muted small">Uses the airport codes and date above.</span></div><div id="fare-results-' + k + '"></div>';
        if (fareNotes[k]) html += '<p class="ride-note">' + esc(fareNotes[k]) + '</p>';
      }
      if (g.id === 'ground' && rideNotes[k].length) {
        html += rideNotes[k].map(function (n) { return '<p class="ride-note">' + esc(n) + '</p>'; }).join('');
      }
      html += '</fieldset>';
    });
    html += '<fieldset><legend>Connections</legend><div id="conns-' + k + '"></div>' +
      '<button type="button" class="btn ghost small" data-action="add-conn" data-q="' + k + '">+ Add a connection</button></fieldset>' +
      '</section>';
    return html;
  }

  function renderConnections(k) {
    var box = $('#conns-' + k);
    var conns = state.quotes[k].connections;
    var rv = (state.review[k] || []).indexOf('connections') >= 0;
    if (!conns.length) {
      box.innerHTML = '<p class="muted small" style="margin:0 0 8px">No connections. Nonstop, or add each stop to test delay risk.</p>';
      return;
    }
    box.innerHTML = conns.map(function (c, i) {
      var base = 'data-q="' + k + '" data-ci="' + i + '"';
      var rc = rv ? ' class="review"' : '';
      return '<div class="conn"><div class="grid conn-grid">' +
        '<label class="field"><span>Airport</span><input ' + base + ' data-cf="airport" type="text" maxlength="3" style="text-transform:uppercase" placeholder="DOH" value="' + esc(c.airport) + '"' + rc + '></label>' +
        '<label class="field"><span>Layover <em>min</em></span><input ' + base + ' data-cf="layoverMin" type="number" min="0" inputmode="numeric" placeholder="120" value="' + esc(c.layoverMin) + '"' + rc + '></label>' +
        '<label class="field"><span>Time you need to transfer <em>min</em></span><input ' + base + ' data-cf="transferMin" type="number" min="0" inputmode="numeric" placeholder="60" value="' + esc(c.transferMin) + '"></label>' +
        '</div><div class="conn-foot"><label class="checkbox"><input ' + base + ' data-cf="separateTicket" type="checkbox"' + (c.separateTicket ? ' checked' : '') + '> Separate tickets (self-transfer)</label>' +
        '<button type="button" class="btn link small" data-action="remove-conn" data-q="' + k + '" data-ci="' + i + '">Remove</button></div>' +
        (live() && API.status.delays !== 'off' ? '<div class="conn-api"><label class="field"><span>Flight arriving into this stop <em>optional</em></span><input ' + base + ' data-cf="inboundFlight" type="text" maxlength="8" style="text-transform:uppercase" placeholder="QR701" value="' + esc(c.inboundFlight || '') + '"></label>' +
          '<button type="button" class="btn ghost small" data-action="check-delay" data-q="' + k + '" data-ci="' + i + '">Check delay history</button></div>' +
          '<p class="delay-note" id="delay-' + k + '-' + i + '">' + delayNoteHtml(c) + '</p>' : '') +
        '</div>';
    }).join('');
  }

  function renderQuotes() {
    var box = $('#quotes');
    var html = '';
    if (state.isExample) {
      html += '<div class="notice info" style="grid-column:1/-1;margin:0">You are looking at example numbers, not live fares. Replace them with your own quotes, or choose <b>Start over</b>.</div>';
    }
    html += renderQuote('A') + renderQuote('B');
    box.innerHTML = html;
    renderConnections('A');
    renderConnections('B');
    setupAI();
  }

  function clearReview(k, key) {
    var list = state.review[k];
    var i = list.indexOf(key);
    if (i < 0) return;
    list.splice(i, 1);
    document.querySelectorAll('[data-q="' + k + '"][data-f="' + key + '"], [data-q="' + k + '"][data-ci]').forEach(function (el) {
      if (key !== 'connections' && el.dataset.ci != null) return;
      if (key === 'connections' && el.dataset.ci == null) return;
      el.classList.remove('review');
    });
    if (!list.length) { var n = $('#review-' + k); if (n) n.remove(); }
  }

  function markStarted() {
    if (session.started) return;
    session.started = true;
    Analytics.track('comparison_started');
  }

  function bindQuotes() {
    var box = $('#quotes');
    box.addEventListener('input', function (e) {
      var el = e.target;
      var k = el.dataset.q;
      if (!k) return;
      var q = state.quotes[k];
      if (el.dataset.ci != null) {
        var c = q.connections[Number(el.dataset.ci)];
        var cf = el.dataset.cf;
        if (cf === 'separateTicket') c[cf] = el.checked;
        else if (cf === 'airport' || cf === 'inboundFlight') c[cf] = el.value.toUpperCase();
        else c[cf] = el.value;
        if (cf === 'inboundFlight') { delete c.delayStats; return saveSoon(); }
        clearReview(k, 'connections');
      } else if (el.dataset.dur) {
        var wrap = el.closest('.duration');
        var h = wrap.querySelector('[data-dur="h"]').value;
        var m = wrap.querySelector('[data-dur="m"]').value;
        q.durationMin = h === '' && m === '' ? '' : (Number(h) || 0) * 60 + (Number(m) || 0);
        clearReview(k, 'durationMin');
      } else if (el.dataset.f) {
        var f = el.dataset.f;
        q[f] = el.type === 'text' && f.slice(-7) === 'Airport' ? el.value.toUpperCase() : el.value;
        clearReview(k, f);
      }
      if (el.dataset.f !== 'label') markStarted();
      renderResults();
      saveSoon();
    });
    box.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var k = btn.dataset.q;
      var action = btn.dataset.action;
      if (action === 'add-conn') {
        state.quotes[k].connections.push(blankConnection());
        renderConnections(k);
        var inputs = document.querySelectorAll('#conns-' + k + ' [data-cf="airport"]');
        if (inputs.length) inputs[inputs.length - 1].focus();
        renderResults(); saveSoon();
      } else if (action === 'remove-conn') {
        state.quotes[k].connections.splice(Number(btn.dataset.ci), 1);
        renderConnections(k); renderResults(); saveSoon();
      } else if (action === 'toggle-import') {
        var p = $('#import-' + k);
        p.hidden = !p.hidden;
        if (!p.hidden) $('#import-text-' + k).focus();
      } else if (action === 'import-text') {
        var text = $('#import-text-' + k).value;
        applyImport(k, I.parseLabeledText(text), 'labeled_text');
      } else if (action === 'import-ai') {
        runAI(k, btn);
      } else if (action === 'fetch-fare') {
        fetchFare(k, btn);
      } else if (action === 'use-fare') {
        useFare(k, Number(btn.dataset.i));
      } else if (action === 'check-delay') {
        checkDelay(k, Number(btn.dataset.ci), btn);
      }
    });
    box.addEventListener('click', function (e) {
      var a = e.target.closest('a[data-partner]');
      if (a) Analytics.track('partner_click', { partner: a.dataset.partner });
    });
    // When an airport field is left with a city name, swap in the top suggestion's code.
    box.addEventListener('change', function (e) {
      var el = e.target;
      if (!el.dataset || !el.dataset.ac || !el.dataset.f) return;
      var code = resolveAirportInput(el);
      if (code !== null) { state.quotes[el.dataset.q][el.dataset.f] = code; saveSoon(); }
    });
  }

  // Checkbox inputs fire 'change'; route them through the same handler.
  document.addEventListener('change', function (e) {
    if (e.target.matches && e.target.matches('#quotes input[type="checkbox"][data-cf]')) {
      var el = e.target;
      var k = el.dataset.q;
      state.quotes[k].connections[Number(el.dataset.ci)].separateTicket = el.checked;
      markStarted(); renderResults(); saveSoon();
    }
  });

  function applyImport(k, parsed, source) {
    var status = $('#import-status-' + k);
    if (!parsed || !parsed.found.length) {
      status.textContent = 'No recognizable values found. Use one "Label: value" per line, e.g. "Fare: $1,240". Nothing was changed.';
      status.style.color = 'var(--bad)';
      return;
    }
    var old = state.quotes[k];
    // Start from a blank quote so nothing (including example numbers) carries over.
    var defaultLabel = /^Flight [AB]$/.test(old.label) || !old.label;
    var q = blankQuote(old.label);
    Object.keys(parsed.fields).forEach(function (key) { q[key] = parsed.fields[key]; });
    q.connections = parsed.connections.map(function (c) {
      return { airport: c.airport || '', layoverMin: c.layoverMin, transferMin: c.transferMin == null ? '' : c.transferMin, separateTicket: !!c.separateTicket };
    });
    if (defaultLabel && parsed.fields.airline) q.label = String(parsed.fields.airline).slice(0, 60);
    state.quotes[k] = q;
    state.review[k] = parsed.found.slice();
    state.isExample = false;
    renderQuotes();
    renderResults();
    save();
    markStarted();
    Analytics.track('import_used', { source: source, fields: parsed.found.length });
    var first = document.querySelector('[data-q="' + k + '"].review');
    if (first) first.focus();
  }

  // ---- optional on-device AI
  var aiState = 'unknown';
  function setupAI() {
    var show = function () {
      document.querySelectorAll('[data-action="import-ai"]').forEach(function (b) {
        b.hidden = !(aiState === 'available' || aiState === 'downloadable' || aiState === 'downloading');
      });
    };
    if (aiState !== 'unknown') { show(); return; }
    I.aiAvailability().then(function (a) { aiState = a; show(); });
  }
  function runAI(k, btn) {
    var text = $('#import-text-' + k).value;
    var status = $('#import-status-' + k);
    if (!text.trim()) { status.textContent = 'Paste some quote text first.'; return; }
    btn.disabled = true;
    status.style.color = '';
    status.textContent = aiState === 'available' ? 'Reading the quote on your device…' : 'Preparing the on-device model (first use downloads it)…';
    I.extractWithOnDeviceAI(text, function (p) {
      status.textContent = 'Downloading the on-device model… ' + Math.round(p * 100) + '%';
    }).then(function (parsed) {
      aiState = 'available';
      applyImport(k, parsed, 'on_device_ai');
    }).catch(function (err) {
      status.textContent = (err && err.message) || 'On-device extraction failed. Try "Read labeled text" instead.';
      status.style.color = 'var(--bad)';
    }).then(function () { btn.disabled = false; });
  }

  // ------------------------------------------------------------- live data
  // Only shown when the /api layer is reachable (npm start locally, or Netlify).

  var fareResults = { A: null, B: null };
  var fareNotes = { A: '', B: '' };
  var rideNotes = { A: [], B: [] };
  var fxRate = null; // { rate, date, source } for 1 USD -> INR

  function iata(v) { v = String(v || '').trim().toUpperCase(); return /^[A-Z]{3}$/.test(v) ? v : ''; }
  function fmtIn(v, cur) {
    return new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(Math.round(v));
  }
  function getUsdInr() {
    if (fxRate) return Promise.resolve(fxRate);
    return API.fx('USD', 'INR').then(function (r) { fxRate = r; return r; });
  }
  /** Multiply to convert an amount from one of USD/INR to the other. */
  function factor(from, to) {
    if (from === to) return Promise.resolve(1);
    return getUsdInr().then(function (r) { return from === 'USD' ? r.rate : 1 / r.rate; });
  }

  // ---- airport autocomplete (Aviasales)
  var acTimers = {};
  document.addEventListener('input', function (e) {
    var el = e.target;
    if (!live() || !el.dataset || !el.dataset.ac) return;
    var id = el.dataset.ac;
    var dl = document.getElementById(id);
    var q = el.value.trim();
    clearTimeout(acTimers[id]);
    if (!dl || q.length < 2) return;
    acTimers[id] = setTimeout(function () {
      API.airports(q).then(function (r) {
        if (el.value.trim() !== q) return; // the traveler has typed more since
        dl.dataset.term = q;
        dl.innerHTML = r.results.map(function (p) {
          var label = p.name + (p.city && p.city !== p.name ? ', ' + p.city : '') + (p.country ? ', ' + p.country : '') + (p.type === 'city' ? ' (all airports)' : '');
          return '<option value="' + esc(p.code) + '" label="' + esc(label) + '">' + esc(label) + '</option>';
        }).join('');
      }).catch(function () { /* autocomplete is best-effort */ });
    }, 250);
  });

  // ---- recent fares (Travelpayouts / Aviasales Data API)
  function fetchFare(k, btn) {
    var q = state.quotes[k], t = state.trip;
    var origin = iata(q.fromAirport) || iata(t.from);
    var dest = iata(q.toAirport) || iata(t.to);
    var box = $('#fare-results-' + k);
    if (!origin || !dest) {
      box.innerHTML = '<div class="fare-results"><p style="color:var(--bad)">Enter 3-letter airport codes in "Departs from" and "Arrives at" (start typing a city to pick one).</p></div>';
      return;
    }
    btn.disabled = true;
    box.innerHTML = '<div class="fare-results"><p>Looking up recent prices for ' + origin + ' → ' + dest + '…</p></div>';
    API.fares({ origin: origin, destination: dest, date: t.date || '', currency: t.currency }).then(function (r) {
      if (r.mode === 'off') { box.innerHTML = '<div class="fare-results"><p>' + esc(r.note) + '</p></div>'; return; }
      fareResults[k] = r;
      renderFareResults(k);
      Analytics.track('fare_lookup', { mode: r.mode, results: r.results.length });
    }).catch(function (err) {
      box.innerHTML = '<div class="fare-results"><p style="color:var(--bad)">' + esc(err.message) + '</p></div>';
    }).then(function () { btn.disabled = false; });
  }

  function renderFareResults(k) {
    var box = $('#fare-results-' + k);
    var r = fareResults[k];
    if (!box) return;
    if (!r) { box.innerHTML = ''; return; }
    if (!r.results.length) {
      box.innerHTML = '<div class="fare-results"><p>No recent prices for this route and date. Enter the fare from your own quote.</p></div>';
      return;
    }
    var pax = C.travelers(state.trip);
    var html = '<div class="fare-results">';
    if (r.mode === 'demo') html += '<p><span class="badge">Demo data</span> ' + esc(r.note || '') + '</p>';
    html += '<ul>' + r.results.slice(0, 5).map(function (f, i) {
      var meta = [(f.airlineName && f.airlineName !== f.airline ? f.airlineName + ' ' : '') + (f.flightNumber || f.airline), f.transfers === 0 ? 'nonstop' : f.transfers + ' stop' + (f.transfers > 1 ? 's' : ''),
        f.durationMin ? dur(f.durationMin) : '', f.departureAt ? f.departureAt.slice(0, 10) : '', f.originAirport + '→' + f.destinationAirport].filter(Boolean).join(' · ');
      return '<li><div><b>' + fmtIn(f.price, f.currency) + '</b> <span class="muted small">per traveler</span><br><span class="meta">' + esc(meta) + '</span></div>' +
        '<div class="acts"><button type="button" class="btn primary small" data-action="use-fare" data-q="' + k + '" data-i="' + i + '">Use</button>' +
        (f.bookingUrl ? '<a class="btn link small" href="' + esc(f.bookingUrl) + '" target="_blank" rel="noopener' + (r.affiliate ? ' sponsored' : '') + '" data-partner="aviasales">View ↗</a>' : '') +
        '</div></li>';
    }).join('') + '</ul><p>' + (r.mode === 'live' ? esc(r.note) + ' ' : '') +
      '"Use" sets the airfare to the price × ' + pax + ' traveler' + (pax > 1 ? 's' : '') + '.' +
      (r.affiliate ? ' ' + esc((CFG.partner || {}).disclosure || '') : '') + '</p></div>';
    box.innerHTML = html;
  }

  function stopsText(n) { return n === 0 ? 'nonstop' : n + ' stop' + (n > 1 ? 's' : ''); }
  function shortDate(iso) {
    if (!iso) return '';
    var d = new Date(iso.slice(0, 10) + 'T12:00:00');
    return isNaN(d) ? iso.slice(0, 10) : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }

  /** Put one offer (from search or a per-flight lookup) into flight A or B. Returns nothing; caller re-renders. */
  function applyOffer(k, f, opts) {
    opts = opts || {};
    var q = state.quotes[k];
    var pax = C.travelers(state.trip);
    var keys = ['airfareTotal', 'fromAirport', 'toAirport'];
    // A different airport means the old ride numbers no longer apply.
    if (q.fromAirport && q.fromAirport !== f.originAirport) { q.groundToAirportCost = ''; q.homeToAirportMin = ''; rideNotes[k] = []; }
    if (q.toAirport && q.toAirport !== f.destinationAirport) { q.groundFromAirportCost = ''; q.airportToDestMin = ''; rideNotes[k] = []; }
    q.airfareTotal = Math.round(f.price * pax);
    q.fromAirport = f.originAirport;
    q.toAirport = f.destinationAirport;
    if (f.durationMin) { q.durationMin = f.durationMin; keys.push('durationMin'); }
    if (f.airline) { q.airline = (f.airlineName || f.airline) + (f.flightNumber ? ' ' + f.flightNumber : ''); keys.push('airline'); }
    var stops = Math.max(f.transfers || 0, f.returnTransfers || 0);
    if (stops === 0) q.connections = [];
    // A blank airport time counts as zero, which flatters every trip. Use the usual advice instead.
    if (opts.route && C.num(q.airportBufferMin) === null) {
      q.airportBufferMin = opts.route.domestic ? 120 : 180;
      keys.push('airportBufferMin');
    }
    if (opts.relabel || /^Flight [AB]$/.test(q.label) || !q.label) {
      var time = (f.departureAt || '').slice(11, 16);
      q.label = (f.airlineName || f.airline || 'Flight') + (time ? ' ' + time : '') + ', ' + stopsText(f.transfers) +
        (f.sameDay === false && f.departureAt ? ', ' + shortDate(f.departureAt) : '');
    }
    var notes = [];
    if (f.returnAt) notes.push('Round trip: the airfare covers both directions and the duration includes both flights, so double the airport rides.');
    if (stops > 0 && !q.connections.length) notes.push('This trip has ' + stopsText(stops) + '. Add each connection below (layover and your transfer time) to test delay risk.');
    notes.push('Recent prices don\'t include bags. Check the bag allowance on the booking page and fill in "Bags and seats".');
    fareNotes[k] = notes.join(' ');
    q.bookingUrl = f.bookingUrl || '';
    state.review[k] = keys;
    state.isExample = false;
  }

  function useFare(k, i) {
    var r = fareResults[k];
    var f = r && r.results[i];
    if (!f) return;
    if (f.currency !== state.trip.currency) { fareResults[k] = null; renderFareResults(k); return; }
    applyOffer(k, f, { route: r.route });
    fareResults[k] = null;
    renderQuotes();
    renderResults();
    save();
    markStarted();
    Analytics.track('fare_used', { mode: r.mode });
  }

  // ---- in-site search (Travelpayouts / Aviasales Data API)
  function newSearchState() { return { data: null, loading: false, sort: 'best', stops: 'any', excluded: {}, maxDur: null, picked: [], showAll: false, error: '', currencyNote: '' }; }
  var searchState = newSearchState();
  var apiChecked = false;

  function airlineColor(code) {
    var h = 0;
    for (var i = 0; i < code.length; i++) h = (h * 31 + code.charCodeAt(i)) % 360;
    return 'hsl(' + h + ', 62%, 38%)';
  }
  function offerStops(o) { return Math.max(o.transfers || 0, o.returnTransfers || 0); }
  function offerKey(o) { return [o.airline, o.flightNumber, o.departureAt, o.returnAt, o.price].join('|'); }

  function runSearch() {
    var t = state.trip;
    var origin = iata(t.from), dest = iata(t.to);
    var box = $('#search-results');
    if (!live()) { updateSearchLink(); $('#search-note').style.color = 'var(--bad)'; return; }
    var problem = !origin || !dest ? 'Choose a departure and an arrival airport. Start typing a city and pick an airport from the list.'
      : !t.date ? 'Choose a departure date.'
      : t.ret && t.ret < t.date ? 'The return date must be on or after the departure date.' : '';
    if (problem) { $('#search-note').textContent = problem; $('#search-note').style.color = 'var(--bad)'; return; }
    $('#search-note').style.color = '';
    $('#search-note').textContent = 'Shows recent prices on this route. Pick two flights to compare, or enter your own quotes in step 2.';
    var keepPicks = searchState.picked;
    var keepNote = searchState.currencyNote;
    searchState = newSearchState();
    searchState.picked = keepPicks;
    searchState.currencyNote = keepNote;
    searchState.loading = true;
    box.hidden = false;
    renderSearch();
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('#search-btn').disabled = true;
    API.search({ origin: origin, destination: dest, depart: t.date, 'return': t.ret || '', currency: t.currency, direct: t.direct ? 'true' : '' }).then(function (r) {
      // An Indian domestic route priced in dollars is almost never what the traveler wants.
      var rt = r.route || {};
      if (!autoInrDone && rt.originCountry === 'IN' && rt.destinationCountry === 'IN' && t.currency === 'USD' && !hasMoney()) {
        autoInrDone = true;
        state.trip.currency = 'INR';
        fmtCache = {};
        fillTrip();
        save();
        searchState.currencyNote = 'Showing prices in rupees for this domestic Indian route. Change the currency in step 1 if you prefer dollars.';
        r = null;
      }
      return r;
    }).then(function (r) {
      if (r === null) { var note = searchState.currencyNote; runSearch(); searchState.currencyNote = note; return 'rerun'; }
      searchState.data = r;
      Analytics.track('search', { mode: r.mode, results: r.results.length, roundTrip: !!t.ret, travelers: C.travelers(t) });
    }).catch(function (err) {
      searchState.error = err.message;
    }).then(function (outcome) {
      if (outcome === 'rerun') return;
      searchState.loading = false;
      $('#search-btn').disabled = false;
      renderSearch();
    });
  }
  var autoInrDone = false;

  function filteredOffers() {
    var d = searchState.data;
    if (!d) return [];
    var list = d.results.filter(function (o) {
      var s = offerStops(o);
      if (searchState.stops === '0' && s !== 0) return false;
      if (searchState.stops === '1' && s > 1) return false;
      if (searchState.excluded[o.airline]) return false;
      if (searchState.maxDur && o.durationMin && o.durationMin > searchState.maxDur) return false;
      return true;
    });
    var minP = Math.min.apply(null, list.map(function (o) { return o.price; }).concat([Infinity]));
    var minD = Math.min.apply(null, list.map(function (o) { return o.durationMin || Infinity; }).concat([Infinity]));
    var score = function (o) { return o.price / minP + 0.7 * ((o.durationMin || minD * 1.5) / minD); };
    var cmp = {
      cheapest: function (a, b) { return a.price - b.price; },
      fastest: function (a, b) { return (a.durationMin || 1e9) - (b.durationMin || 1e9) || a.price - b.price; },
      best: function (a, b) { return score(a) - score(b); }
    }[searchState.sort];
    return list.sort(function (a, b) { return (b.sameDay - a.sameDay) || cmp(a, b); });
  }

  function renderDateStrip() {
    var d = searchState.data;
    var strip = $('#date-strip');
    if (!d || !d.depart) { strip.innerHTML = ''; return; }
    var byDate = {};
    (d.calendar || []).forEach(function (c) { byDate[c.date] = c.price; });
    // Prices in the results themselves also count, so a day with flights never shows "no data".
    d.results.forEach(function (o) {
      var day = (o.departureAt || '').slice(0, 10);
      if (day && (byDate[day] == null || o.price < byDate[day])) byDate[day] = o.price;
    });
    var days = [];
    for (var i = -3; i <= 3; i++) {
      var dt = new Date(d.depart + 'T12:00:00');
      dt.setDate(dt.getDate() + i);
      days.push(dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0'));
    }
    var prices = days.map(function (x) { return byDate[x]; }).filter(function (p) { return p != null; });
    var low = prices.length ? Math.min.apply(null, prices) : null;
    var cur = d.results[0] ? d.results[0].currency : state.trip.currency;
    strip.innerHTML = days.map(function (x) {
      var p = byDate[x];
      var cls = 'date-cell' + (x === d.depart ? ' sel' : '') + (p != null && p === low ? ' low' : '') + (p == null ? ' none' : '');
      return '<button type="button" class="' + cls + '" data-date="' + x + '"><span class="d">' + esc(shortDate(x)) + '</span><span class="p">' + (p != null ? fmtIn(p, cur) : 'no data') + '</span></button>';
    }).join('');
    strip.querySelectorAll('[data-date]').forEach(function (b) {
      b.onclick = function () {
        if (b.dataset.date === d.depart) return;
        var shift = Math.round((new Date(b.dataset.date + 'T12:00:00') - new Date(d.depart + 'T12:00:00')) / 86400000);
        state.trip.date = b.dataset.date;
        if (state.trip.ret) {
          var r = new Date(state.trip.ret + 'T12:00:00'); r.setDate(r.getDate() + shift);
          state.trip.ret = r.getFullYear() + '-' + String(r.getMonth() + 1).padStart(2, '0') + '-' + String(r.getDate()).padStart(2, '0');
        }
        fillTrip(); save();
        Analytics.track('search_date_strip');
        runSearch();
      };
    });
  }

  function renderFilters() {
    var d = searchState.data;
    var box = $('#sr-filters');
    if (!d || !d.results.length) { box.hidden = true; return; }
    box.hidden = false;
    var cur = d.results[0].currency;
    var minFor = function (pred) {
      var ps = d.results.filter(pred).map(function (o) { return o.price; });
      return ps.length ? fmtIn(Math.min.apply(null, ps), cur) : '—';
    };
    var airlines = {};
    d.results.forEach(function (o) {
      if (!airlines[o.airline]) airlines[o.airline] = { name: o.airlineName || o.airline, min: o.price };
      else airlines[o.airline].min = Math.min(airlines[o.airline].min, o.price);
    });
    var maxAll = Math.max.apply(null, d.results.map(function (o) { return o.durationMin || 0; }));
    var minAll = Math.min.apply(null, d.results.map(function (o) { return o.durationMin || maxAll; }));
    var curMax = searchState.maxDur || maxAll;
    var radio = function (val, label, pred) {
      return '<label><span><input type="radio" name="sr-stops" value="' + val + '"' + (searchState.stops === val ? ' checked' : '') + '>' + label + '</span><span class="muted">' + minFor(pred) + '</span></label>';
    };
    box.innerHTML = '<h3>Stops</h3>' +
      radio('any', 'Any', function () { return true; }) +
      radio('0', 'Nonstop', function (o) { return offerStops(o) === 0; }) +
      radio('1', '1 stop or fewer', function (o) { return offerStops(o) <= 1; }) +
      '<h3>Airlines</h3>' + Object.keys(airlines).sort(function (a, b) { return airlines[a].min - airlines[b].min; }).map(function (c) {
        return '<label><span><input type="checkbox" data-al="' + esc(c) + '"' + (searchState.excluded[c] ? '' : ' checked') + '>' + esc(airlines[c].name) + '</span><span class="muted">' + fmtIn(airlines[c].min, cur) + '</span></label>';
      }).join('') +
      (maxAll > minAll ? '<h3>Max travel time</h3><input type="range" id="sr-dur" min="' + minAll + '" max="' + maxAll + '" step="15" value="' + curMax + '"><p class="muted" id="sr-dur-v" style="margin:2px 0 0">Up to ' + dur(curMax) + '</p>' : '');
    box.querySelectorAll('[name="sr-stops"]').forEach(function (r) { r.onchange = function () { searchState.stops = r.value; renderOffers(); }; });
    box.querySelectorAll('[data-al]').forEach(function (c) { c.onchange = function () { searchState.excluded[c.dataset.al] = !c.checked; renderOffers(); }; });
    var range = $('#sr-dur');
    if (range) range.oninput = function () {
      searchState.maxDur = Number(range.value) >= maxAll ? null : Number(range.value);
      $('#sr-dur-v').textContent = 'Up to ' + dur(Number(range.value));
      renderOffers();
    };
  }

  function offerHtml(o) {
    var pax = C.travelers(state.trip);
    var picked = searchState.picked.some(function (p) { return offerKey(p) === offerKey(o); });
    var leg = function (when, from, to, mins, stops) {
      return '<div class="leg"><span class="t">' + esc((when || '').slice(11, 16) || '—') + '</span><span>' + esc(from) + '</span>' +
        '<span class="line">' + (mins ? dur(mins) : '') + '<br><span class="' + (stops === 0 ? 'stops-0' : 'stops-n') + '">' + (stops == null ? '' : stopsText(stops)) + '</span></span>' +
        '<span>' + esc(to) + '</span><span class="muted small">' + esc(shortDate(when)) + '</span></div>';
    };
    return '<article class="offer' + (picked ? ' picked' : '') + '" data-key="' + esc(offerKey(o)) + '"><div>' +
      '<div class="al"><span class="logo" style="background:' + airlineColor(o.airline || '?') + '">' + esc((o.airline || '?').slice(0, 2)) + '</span>' +
      '<span>' + esc(o.airlineName || o.airline) + (o.flightNumber ? ' <span class="muted small">' + esc(o.flightNumber) + '</span>' : '') + '</span></div>' +
      leg(o.departureAt, o.originAirport, o.destinationAirport, o.durationToMin || (!o.returnAt ? o.durationMin : null), o.transfers) +
      (o.returnAt ? leg(o.returnAt, o.destinationAirport, o.originAirport, o.durationBackMin, o.returnTransfers) : '') +
      '</div><div class="price"><b>' + fmtIn(o.price, o.currency) + '</b><small>per traveler' + (o.returnAt ? ', round trip' : '') + '</small>' +
      (pax > 1 ? '<small>' + fmtIn(o.price * pax, o.currency) + ' for ' + pax + '</small>' : '') +
      '<div class="acts"><label class="pick"><input type="checkbox" data-pick' + (picked ? ' checked' : '') + '> Compare</label>' +
      (o.bookingUrl ? '<a class="btn primary small" href="' + esc(o.bookingUrl) + '" target="_blank" rel="noopener' + (searchState.data.affiliate ? ' sponsored' : '') + '" data-partner="aviasales">View deal ↗</a>' : '') +
      '</div></div></article>';
  }

  function renderOffers() {
    var list = $('#sr-list');
    var d = searchState.data;
    var offers = filteredOffers();
    if (!offers.length) {
      list.innerHTML = '<div class="card sr-empty">' + (d.results.length ? 'No flights match these filters. <button type="button" class="btn link" id="sr-reset">Clear filters</button>' :
        'No recent prices for this route and date. Try nearby dates, a nearby airport, or enter a quote from your airline in step 2.') + '</div>';
      var rb = $('#sr-reset');
      if (rb) rb.onclick = function () { searchState.stops = 'any'; searchState.excluded = {}; searchState.maxDur = null; renderFilters(); renderOffers(); };
      return;
    }
    var limit = searchState.showAll ? offers.length : 10;
    var same = offers.filter(function (o) { return o.sameDay; });
    var near = offers.filter(function (o) { return !o.sameDay; });
    var html = '';
    var shown = 0;
    [[same, 'On ' + shortDate(d.depart)], [near, 'Nearby dates']].forEach(function (pair) {
      if (!pair[0].length || shown >= limit) return;
      html += '<p class="sr-group">' + esc(pair[1]) + ' · ' + pair[0].length + '</p>';
      pair[0].forEach(function (o) { if (shown < limit) { html += offerHtml(o); shown++; } });
    });
    if (offers.length > shown) html += '<button type="button" class="btn ghost" id="sr-more" style="width:100%">Show ' + (offers.length - shown) + ' more</button>';
    html += '<p class="sr-note">' + (d.mode === 'demo' ? '<span class="badge">Demo data</span> ' : '') + esc(d.note || '') +
      (d.affiliate ? ' ' + esc((CFG.partner || {}).disclosure || '') : '') + '</p>';
    list.innerHTML = html;
    var more = $('#sr-more');
    if (more) more.onclick = function () { searchState.showAll = true; renderOffers(); };
    list.querySelectorAll('[data-pick]').forEach(function (cb) {
      cb.onchange = function () {
        var key = cb.closest('.offer').dataset.key;
        var o = d.results.filter(function (x) { return offerKey(x) === key; })[0];
        if (!o) return;
        if (cb.checked) {
          if (searchState.picked.length >= 2) searchState.picked.shift();
          searchState.picked.push(o);
        } else {
          searchState.picked = searchState.picked.filter(function (p) { return offerKey(p) !== key; });
        }
        renderOffers();
        renderTray();
      };
    });
  }

  function renderSearch() {
    var d = searchState.data;
    var t = state.trip;
    $('#search-results').hidden = false;
    $('#sr-title').textContent = (iata(t.from) || t.from || '') + ' → ' + (iata(t.to) || t.to || '') + (t.ret ? ' round trip' : '');
    if (searchState.loading) {
      $('#sr-sub').textContent = 'Searching recent prices…';
      $('#date-strip').innerHTML = '';
      $('#sr-filters').hidden = true;
      $('#sr-list').innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
      return;
    }
    if (searchState.error) {
      $('#sr-sub').textContent = '';
      $('#date-strip').innerHTML = '';
      $('#sr-filters').hidden = true;
      $('#sr-list').innerHTML = '<div class="card sr-empty" style="color:var(--bad)">' + esc(searchState.error) + '</div>';
      return;
    }
    if (!d) return;
    if (d.mode === 'off') {
      $('#sr-sub').textContent = '';
      $('#date-strip').innerHTML = '';
      $('#sr-filters').hidden = true;
      $('#sr-list').innerHTML = '<div class="card sr-empty"><p style="margin:0 0 6px;font-weight:650;color:var(--ink)">Live flight search isn\'t switched on yet</p>' +
        '<p style="margin:0">' + esc(d.note) + '</p><p class="small" style="margin:10px 0 0"><a href="#quotes">Enter your two quotes ↓</a></p></div>';
      renderTray();
      return;
    }
    var pax = C.travelers(t);
    $('#sr-sub').innerHTML = esc(shortDate(d.depart)) + (d.ret ? ' – ' + esc(shortDate(d.ret)) : '') + ' · ' + pax + ' traveler' + (pax > 1 ? 's' : '') +
      ' · ' + d.results.length + ' option' + (d.results.length === 1 ? '' : 's') + (d.mode === 'demo' ? ' <span class="badge">Sample data</span>' : '') +
      (searchState.currencyNote ? '<br><span class="muted small">' + esc(searchState.currencyNote) + '</span>' : '');
    document.querySelectorAll('.sr-sort .tab').forEach(function (b) {
      b.setAttribute('aria-selected', b.dataset.sort === searchState.sort ? 'true' : 'false');
    });
    renderDateStrip();
    renderFilters();
    renderOffers();
    renderTray();
  }

  function renderTray() {
    var tray = $('#compare-tray');
    var n = searchState.picked.length;
    tray.hidden = n === 0;
    if (!n) return;
    var label = function (o) { return (o.airlineName || o.airline) + ' ' + fmtIn(o.price, o.currency); };
    $('#tray-text').textContent = n === 1 ? 'Selected: ' + label(searchState.picked[0]) + '. Pick one more flight to compare.' :
      'Compare ' + label(searchState.picked[0]) + ' vs ' + label(searchState.picked[1]);
    $('#tray-compare').disabled = n < 2;
  }

  function compareSelected() {
    var p = searchState.picked;
    if (p.length < 2) return;
    var route = searchState.data ? searchState.data.route : null;
    applyOffer('A', p[0], { relabel: true, route: route });
    applyOffer('B', p[1], { relabel: true, route: route });
    searchState.picked = [];
    renderTray();
    if (searchState.data) renderOffers();
    renderQuotes();
    renderResults();
    save();
    markStarted();
    Analytics.track('compare_from_search', { mode: searchState.data ? searchState.data.mode : 'unknown' });
    $('#quotes').scrollIntoView({ behavior: 'smooth', block: 'start' });
    var t = state.trip;
    if ((t.homeAddress || '').trim() || (t.destAddress || '').trim()) estimateRides();
  }

  function bindSearch() {
    document.querySelectorAll('.sr-sort .tab').forEach(function (b) {
      b.onclick = function () { searchState.sort = b.dataset.sort; if (searchState.data) renderSearch(); };
    });
    $('#tray-compare').onclick = compareSelected;
    $('#tray-clear').onclick = function () { searchState.picked = []; renderTray(); if (searchState.data) renderOffers(); };
    $('#search-results').addEventListener('click', function (e) {
      var a = e.target.closest('a[data-partner]');
      if (a) Analytics.track('partner_click', { partner: a.dataset.partner, from: 'search' });
    });
    $('#results').addEventListener('click', function (e) {
      var a = e.target.closest('a[data-partner]');
      if (a) Analytics.track('partner_click', { partner: a.dataset.partner, from: 'verdict' });
    });
  }

  // ---- delay history (AeroDataBox)
  function delayNoteHtml(c) {
    var s = c.delayStats;
    if (!s) return '';
    var dep = s.basis === 'departure';
    var late = function (m) { return m <= 0 ? 'on time or early' : m + ' min late'; };
    var parts = [esc(s.flight) + ' history: typically ' + late(s.medianDelayMin) + (dep ? ' leaving' : ' arriving')];
    if (s.p80Min != null) parts.push('8 in 10 flights ' + (dep ? 'leave' : 'arrive') + ' ' + (s.p80Min <= 0 ? 'on time or early' : 'within ' + s.p80Min + ' min of schedule'));
    if (s.numFlights) parts.push(s.numFlights + ' flights tracked');
    var extra = dep ? ' No arrival history exists for this flight, so departure delays are used instead.' : '';
    return (s.mode === 'demo' ? '<span class="badge">Sample data</span> ' : '') + parts.join(' · ') + '.' + extra + ' The matching delay scenario is highlighted in the simulator.';
  }

  function checkDelay(k, i, btn) {
    var c = state.quotes[k].connections[i];
    var note = $('#delay-' + k + '-' + i);
    var flight = String(c.inboundFlight || '').replace(/\s+/g, '');
    if (!flight) { note.textContent = 'Enter the flight number that lands at this connection, e.g. QR701.'; return; }
    btn.disabled = true;
    note.textContent = 'Looking up delay history for ' + flight + '…';
    API.delays(flight).then(function (r) {
      if (r.mode === 'off') { note.textContent = r.note; return; }
      c.delayStats = { flight: r.flight, medianDelayMin: r.medianDelayMin, p80Min: r.p80Min, p90Min: r.p90Min, numFlights: r.numFlights, mode: r.mode, basis: r.basis || 'arrival' };
      note.innerHTML = delayNoteHtml(c);
      renderResults();
      save();
      Analytics.track('delay_lookup', { mode: r.mode });
    }).catch(function (err) {
      note.textContent = err.message;
    }).then(function () { btn.disabled = false; });
  }

  // ---- airport rides (OpenStreetMap Nominatim + OSRM)
  function rideCostUsd(km, countryCode) {
    var re = CFG.rideEstimates || {};
    var by = re.byCountry || {};
    var r = by[countryCode] || by['default'] || { base: 4, perKm: 1 };
    return r.base + r.perKm * km;
  }

  function estimateRides() {
    var t = state.trip;
    var status = $('#rides-status');
    var btn = $('#estimate-rides');
    var jobs = [];
    ['A', 'B'].forEach(function (k) {
      var q = state.quotes[k];
      var fa = iata(q.fromAirport) || iata(t.from);
      var ta = iata(q.toAirport) || iata(t.to);
      if ((t.homeAddress || '').trim() && fa) jobs.push({ k: k, dir: 'to', airport: fa, address: t.homeAddress.trim() });
      if ((t.destAddress || '').trim() && ta) jobs.push({ k: k, dir: 'from', airport: ta, address: t.destAddress.trim() });
    });
    if (!jobs.length) {
      status.textContent = 'Enter at least one address, and make sure each flight has 3-letter airport codes.';
      status.style.color = 'var(--bad)';
      return;
    }
    status.style.color = '';
    btn.disabled = true;
    var traffic = (CFG.rideEstimates || {}).trafficFactor || 1.25;
    var cur = state.trip.currency;
    var results = {};
    var errors = [];
    rideNotes = { A: [], B: [] };
    var reviewKeys = { A: [], B: [] };
    var done = 0;
    var chain = factor('USD', cur).catch(function () { return null; }).then(function (fxf) {
      return jobs.reduce(function (p, job) {
        return p.then(function () {
          status.textContent = 'Calculating routes… (' + (done + 1) + ' of ' + jobs.length + ')';
          var key = job.dir + '|' + job.airport + '|' + job.address;
          var get = results[key] ? Promise.resolve(results[key]) : API.drive({ address: job.address, airport: job.airport, direction: job.dir });
          return get.then(function (r) {
            results[key] = r;
            done++;
            var q = state.quotes[job.k];
            var minutes = Math.round(r.durationMin * traffic);
            var cost = fxf === null ? null : Math.round(rideCostUsd(r.distanceKm, r.airport.countryCode) * fxf);
            if (job.dir === 'to') {
              q.homeToAirportMin = minutes; reviewKeys[job.k].push('homeToAirportMin');
              if (cost !== null) { q.groundToAirportCost = cost; reviewKeys[job.k].push('groundToAirportCost'); }
            } else {
              q.airportToDestMin = minutes; reviewKeys[job.k].push('airportToDestMin');
              if (cost !== null) { q.groundFromAirportCost = cost; reviewKeys[job.k].push('groundFromAirportCost'); }
            }
            rideNotes[job.k].push((r.mode === 'demo' ? '[Demo] ' : '') +
              (job.dir === 'to' ? (r.place || 'Home') + ' → ' + job.airport : job.airport + ' → ' + (r.place || 'destination')) + ': ' +
              r.distanceKm + ' km, about ' + dur(minutes) + ' with traffic' + (cost !== null ? ', roughly ' + fmtIn(cost, cur) + ' by ride-hail' : '') +
              ' (one way, estimate).');
          }, function (err) {
            done++;
            errors.push(job.airport + ': ' + err.message);
          });
        });
      }, Promise.resolve());
    });
    chain.then(function () {
      ['A', 'B'].forEach(function (k) {
        if (reviewKeys[k].length) state.review[k] = (state.review[k] || []).concat(reviewKeys[k]);
      });
      state.isExample = false;
      renderQuotes();
      renderResults();
      save();
      var ok = jobs.length - errors.length;
      status.textContent = (ok ? 'Updated ' + ok + ' ride' + (ok > 1 ? 's' : '') + '. Check the highlighted fields; for a round trip, double the cost. ' : '') + errors.join(' ');
      status.style.color = errors.length && !ok ? 'var(--bad)' : '';
      if (ok) markStarted();
      Analytics.track('rides_estimated', { rides: ok, errors: errors.length });
    }).then(function () { btn.disabled = false; });
  }

  // ---- currency conversion (Frankfurter)
  function hasMoney() {
    if (C.num(state.trip.budget) !== null || C.num(state.trip.valueOfTimePerHour) !== null) return true;
    return ['A', 'B'].some(function (k) { return MONEY_KEYS.some(function (m) { return C.num(state.quotes[k][m]) !== null; }); });
  }
  function convertAmounts(f) {
    var round = function (v) { var x = C.num(v); return x === null ? v : Math.round(x * f); };
    ['A', 'B'].forEach(function (k) { MONEY_KEYS.forEach(function (m) { state.quotes[k][m] = round(state.quotes[k][m]); }); });
    state.trip.budget = round(state.trip.budget);
    state.trip.valueOfTimePerHour = round(state.trip.valueOfTimePerHour);
    rideNotes = { A: [], B: [] }; // notes quoted the old currency
  }
  function applyCurrency(cur) {
    state.trip.currency = cur;
    fmtCache = {};
    fillTrip(); renderQuotes(); renderResults(); save();
    if (searchState.data && live()) runSearch(); // prices come back in the new currency
  }
  /**
   * Changing currency converts every amount at today's rate, so a ₹31,690 fare never shows
   * as "$31,690". The currency only switches once the rate has arrived; Undo puts it back.
   */
  function onCurrencyChange(prev, next) {
    var n = $('#fx-notice');
    fareResults = { A: null, B: null };
    searchState.currencyNote = '';
    if (prev === next) { n.hidden = true; return; }
    if (!hasMoney()) { n.hidden = true; applyCurrency(next); return; }
    if (!live()) {
      n.hidden = false;
      n.textContent = 'Converting amounts needs the TripFareLens server, so the currency was not changed. Update the amounts yourself, then switch currency.';
      fillTrip();
      return;
    }
    n.hidden = false;
    n.textContent = 'Converting your amounts to ' + next + ' at today\'s rate…';
    factor(prev, next).then(function (f) {
      var r = fxRate;
      var before = JSON.stringify({ quotes: state.quotes, budget: state.trip.budget, vot: state.trip.valueOfTimePerHour });
      convertAmounts(f);
      applyCurrency(next);
      n.hidden = false;
      n.innerHTML = '<span>Converted your amounts from ' + prev + ' to ' + next + ' at 1 ' + prev + ' = ' + (f >= 1 ? f.toFixed(2) : f.toFixed(5)) + ' ' + next +
        ' (' + esc(r.source) + ', ' + esc(r.date) + ').</span><button type="button" class="btn ghost small" data-fx="undo">Undo</button>';
      n.querySelector('[data-fx="undo"]').onclick = function () {
        // Put back the exact amounts, not a round trip through the rate (₹4,980 must not come back as ₹4,959).
        var b = JSON.parse(before);
        state.quotes = b.quotes; state.trip.budget = b.budget; state.trip.valueOfTimePerHour = b.vot;
        rideNotes = { A: [], B: [] };
        applyCurrency(prev);
        n.hidden = true;
      };
      Analytics.track('currency_converted', { to: next });
    }).catch(function (err) {
      fillTrip(); // the select goes back to the currency still in use
      n.textContent = 'Couldn\'t get today\'s exchange rate, so the currency was not changed. ' + err.message;
    });
  }

  function initLiveData() {
    API.init().then(function (s) {
      apiChecked = true;
      if (!s) { updateSearchLink(); return; }
      document.querySelectorAll('[data-needs-api]').forEach(function (el) { el.hidden = false; });
      var src = $('#data-sources'); if (src) src.hidden = false;
      $('#estimate-rides').addEventListener('click', estimateRides);
      renderQuotes();
      getUsdInr().then(function () { renderResults(); }).catch(function () { /* optional */ });
    });
  }

  // --------------------------------------------------------------- results

  function verdictText(r) {
    var rec = r.recommendation;
    var p = rec.pick;
    var head, body = [];
    switch (rec.basis) {
      case 'cheaper-and-faster':
        head = nameOf(p) + ' is the better choice';
        body.push('It costs ' + money(r.costGap) + ' less for your group and gets you there ' + dur(r.timeGapMin) + ' sooner, door to door.');
        break;
      case 'cheaper-same-time':
        head = nameOf(p) + ' is the better choice';
        body.push((r.timeGapMin ? 'Door-to-door times are within ' + dur(r.timeGapMin) + ' of each other' : 'Door-to-door time is the same') + ', and it costs ' + money(r.costGap) + ' less for your group.');
        break;
      case 'same-cost-faster':
        head = nameOf(p) + ' is the better choice';
        body.push('Both cost the same in total, and it gets you there ' + dur(r.timeGapMin) + ' sooner.');
        break;
      case 'value-of-time':
        head = nameOf(p) + ' is the better choice at ' + money(r.valueOfTime) + ' per traveler-hour';
        if (p === r.faster) body.push('It costs ' + money(r.costGap) + ' more but saves ' + dur(r.timeGapMin) + ' door to door. That time is worth more to you than the price gap (break-even: ' + moneyExact(r.breakEvenPerTravelerHour) + ' per traveler-hour).');
        else body.push('It takes ' + dur(r.timeGapMin) + ' longer but saves ' + money(r.costGap) + '. At your value of time the savings win (break-even: ' + moneyExact(r.breakEvenPerTravelerHour) + ' per traveler-hour).');
        break;
      case 'tradeoff':
        head = nameOf(r.cheaper) + ' saves ' + money(r.costGap) + '. ' + nameOf(r.faster) + ' saves ' + dur(r.timeGapMin) + '.';
        body.push('The faster flight is worth it only if an hour of each traveler\'s time is worth more than ' + moneyExact(r.breakEvenPerTravelerHour) + '. Enter your value of time in step 1 for a direct answer.');
        break;
      default:
        head = 'These two flights come out even';
        body.push('Same total cost and same door-to-door time. Compare connection risk and schedules below.');
    }
    if (r.fareCheaper) {
      var s = 'On airfare alone, ' + nameOf(r.fareCheaper) + ' looked ' + money(r.fareGap) + ' cheaper. After bags, seats, transport and other costs, ';
      if (r.cheaper === r.fareCheaper) s += 'it saves ' + money(r.costGap) + '.';
      else if (r.cheaper) s += nameOf(r.cheaper) + ' is actually ' + money(r.costGap) + ' cheaper.';
      else s += 'the two cost the same.';
      body.unshift(s);
    }
    if (rec.notes.indexOf('risk') >= 0) body.push('⚠ ' + nameOf(p) + ' has a high-risk connection. Check the connection simulator before booking.');
    if (rec.notes.indexOf('budget') >= 0) body.push('⚠ ' + nameOf(p) + ' is over your budget of ' + money(r.budget) + '.');
    return { head: head, body: body, tradeoff: rec.basis === 'tradeoff' };
  }

  function costTable(r) {
    var a = r.cost.A, b = r.cost.B;
    function row(label, va, vb, cls) {
      return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + label + '</td><td>' + va + '</td><td>' + vb + '</td></tr>';
    }
    var bestA = r.cheaper === 'A' ? ' class="best"' : '', bestB = r.cheaper === 'B' ? ' class="best"' : '';
    var html = '<table><thead><tr><th>Cost</th><th>' + esc(nameOf('A')) + '</th><th>' + esc(nameOf('B')) + '</th></tr></thead><tbody>' +
      row('Airfare', money(a.airfare), money(b.airfare)) +
      row('Checked bags' , money(a.checkedBagFees) + (a.extraBags ? ' <span class="muted small">(' + a.extraBags + ' extra)</span>' : ''), money(b.checkedBagFees) + (b.extraBags ? ' <span class="muted small">(' + b.extraBags + ' extra)</span>' : ''));
    if (a.carryOnFees || b.carryOnFees) html += row('Carry-on bags', money(a.carryOnFees), money(b.carryOnFees));
    html += row('Seats', money(a.seats), money(b.seats)) +
      row('Ground transport', money(a.ground), money(b.ground));
    if (a.overnight || b.overnight) html += row('Overnight', money(a.overnight), money(b.overnight));
    if (a.other || b.other) html += row('Other fees', money(a.other), money(b.other));
    html += '<tr class="total"><td>Total for ' + r.pax + ' traveler' + (r.pax > 1 ? 's' : '') + '</td><td' + bestA + '>' + money(a.total) + '</td><td' + bestB + '>' + money(b.total) + '</td></tr>';
    if (fxRate && fxRate.rate) {
      var cur = state.trip.currency === 'INR' ? 'INR' : 'USD';
      var other = cur === 'USD' ? 'INR' : 'USD';
      var f = cur === 'USD' ? fxRate.rate : 1 / fxRate.rate;
      html += row('Total in ' + other + ' <span class="muted small">(approx.)</span>', fmtIn(a.total * f, other), fmtIn(b.total * f, other), 'sub');
    }
    if (r.pax > 1) html += row('Per person', money(a.perPerson), money(b.perPerson), 'sub');
    html += row('Added on top of airfare', money(a.extras), money(b.extras), 'sub');
    if (r.budget !== null) {
      var fmt = function (t) { var left = r.budget - t; return left >= 0 ? '<span class="pill ok">' + money(left) + ' under</span>' : '<span class="pill missed">' + money(-left) + ' over</span>'; };
      html += row('Budget (' + money(r.budget) + ')', fmt(a.total), fmt(b.total), 'sub');
    }
    return html + '</tbody></table>';
  }

  function timeBars(r) {
    var max = Math.max(r.time.A, r.time.B) || 1;
    function bar(k) {
      var p = r.timeParts[k];
      var w = function (v) { return (v / max * 100).toFixed(2) + '%'; };
      return '<div><div class="bar-label"><span>' + esc(nameOf(k)) + '</span><span>' + dur(r.time[k]) + '</span></div>' +
        '<div class="bar" role="img" aria-label="' + esc(nameOf(k)) + ' door to door ' + dur(r.time[k]) + '">' +
        '<span class="seg-ground" style="width:' + w(p.toAirport) + '"></span>' +
        '<span class="seg-buffer" style="width:' + w(p.buffer) + '"></span>' +
        '<span class="seg-flight' + (k === 'B' ? ' b' : '') + '" style="width:' + w(p.flight) + '"></span>' +
        '<span class="seg-ground" style="width:' + w(p.fromAirport) + '"></span></div></div>';
    }
    var summary = r.faster
      ? '<p style="margin:12px 0 0"><b>' + esc(nameOf(r.faster)) + '</b> is ' + dur(r.timeGapMin) + ' faster door to door' + (r.pax > 1 ? ', which is ' + dur(r.timeGapMin * r.pax) + ' of traveler time across your group.' : '.') + '</p>'
      : '<p style="margin:12px 0 0">' + (r.timeGapMin ? 'The two trips are within ' + dur(r.timeGapMin) + ' of each other door to door, so time isn\'t a deciding factor.' : 'Both trips take the same time door to door.') + '</p>';
    var be = '';
    if (r.breakEvenPerTravelerHour !== null) {
      be = '<p class="muted small" style="margin:6px 0 0">Paying ' + money(r.costGap) + ' more for ' + nameOf(r.faster) + ' works out to ' + moneyExact(r.breakEvenPerTravelerHour) + ' per traveler per hour saved.</p>';
    } else if (r.cheaper && r.cheaper === r.faster) {
      be = '<p class="muted small" style="margin:6px 0 0">No trade-off: the faster trip is also cheaper.</p>';
    }
    return '<div class="bars">' + bar('A') + bar('B') + '</div>' +
      '<div class="legend"><span><i class="seg-ground"></i>Ground transport</span><span><i class="seg-buffer"></i>Airport time</span><span><i class="seg-flight"></i>Flights and layovers</span></div>' +
      summary + be;
  }

  var STATUS_TEXT = { ok: 'OK', tight: 'Tight', missed: 'Missed' };
  var RISK_TEXT = { none: 'No connections', low: 'Low risk', medium: 'Some risk', high: 'High risk', unknown: 'Needs transfer time' };

  function simulator(r) {
    var html = '<p class="muted small" style="margin:0 0 10px">Spare minutes left at each connection if your inbound flight lands late, after the transfer time you entered. Under ' + C.TIGHT_BUFFER_MIN + ' minutes is tight.</p>';
    ['A', 'B'].forEach(function (k) {
      var risk = r.risk[k];
      html += '<h4>' + esc(nameOf(k)) + ' <span class="pill ' + risk.level + '">' + RISK_TEXT[risk.level] + '</span></h4>';
      if (risk.level === 'none') { html += '<p class="muted small" style="margin:0">No connections entered.</p>'; return; }
      html += '<table><thead><tr><th>Inbound delay</th>' + risk.connections.map(function (c, i) {
        return '<th>' + esc(c.airport || 'Stop ' + (i + 1)) + (c.separateTicket ? ' ✱' : '') + '</th>';
      }).join('') + '</tr></thead><tbody>';
      // With delay history, highlight the scenario closest to a bad-but-common day (80th percentile).
      var hlDelay = risk.connections.map(function (c) {
        var s = c.delayStats;
        if (!s) return null;
        var target = s.p80Min != null ? s.p80Min : s.medianDelayMin;
        if (target == null) return null;
        var hit = C.DELAYS.filter(function (d) { return d >= target; })[0];
        return hit === undefined ? C.DELAYS[C.DELAYS.length - 1] : hit;
      });
      C.DELAYS.forEach(function (d, di) {
        html += '<tr><td>' + (d ? '+' + d + ' min' : 'On time') + '</td>' + risk.connections.map(function (c, ci) {
          if (!c.scenarios) return '<td><span class="muted small">add transfer time</span></td>';
          var s = c.scenarios[di];
          return '<td' + (hlDelay[ci] === d ? ' class="hl"' : '') + '>' + (s.buffer >= 0 ? s.buffer + ' min ' : '') + '<span class="pill ' + s.status + '">' + STATUS_TEXT[s.status] + '</span></td>';
        }).join('') + '</tr>';
      });
      html += '</tbody></table>';
      risk.connections.forEach(function (c) {
        var s = c.delayStats;
        if (!s) return;
        var target = s.p80Min != null ? s.p80Min : s.medianDelayMin;
        html += '<p class="delay-note">' + (s.mode === 'demo' ? '<span class="badge">Demo data</span> ' : '') + esc(s.flight) + ' into ' + esc(c.airport || 'this stop') +
          ': typical delay ' + s.medianDelayMin + ' min' + (s.p80Min != null ? ', 8 in 10 arrive within ' + s.p80Min + ' min' : '') +
          (target > C.DELAYS[C.DELAYS.length - 1] ? '. That is beyond the 90-minute scenario, so treat this connection as risky.' : '. Highlighted cell = a bad-but-common day.') + '</p>';
      });
      if (risk.connections.some(function (c) { return c.separateTicket; })) {
        html += '<div class="notice warn">✱ Separate tickets: if you miss this connection, the second airline usually has no duty to rebook you, and you may need to collect and re-check bags and pass immigration. Budget for a new ticket and check transit visa rules.</div>';
      }
    });
    return html;
  }

  function emptyState(r) {
    var need = [];
    ['A', 'B'].forEach(function (k) {
      var q = state.quotes[k];
      var miss = [];
      if (C.num(q.airfareTotal) === null) miss.push('airfare');
      if (C.num(q.durationMin) === null) miss.push('itinerary duration');
      if (miss.length) need.push('<b>' + esc(nameOf(k)) + '</b>: ' + miss.join(' and '));
    });
    return '<div class="card empty"><p style="margin:0 0 6px;font-weight:650;color:var(--ink)">Add both flights to see the comparison</p>' +
      '<p style="margin:0">Still needed: ' + need.join('; ') + '.</p>' +
      '<p class="small" style="margin:10px 0 0">Not sure where to start? <button type="button" class="btn link" id="empty-example">Load an example</button></p></div>';
  }

  function feedbackHtml() {
    if (session.feedback) {
      return '<div class="feedback card"><p>Thanks, that helps us make TripFareLens better.</p></div>';
    }
    return '<div class="feedback card"><p>Did this change which flight you\'ll pick?</p>' +
      '<button type="button" class="btn ghost" data-feedback="yes">Yes</button>' +
      '<button type="button" class="btn ghost" data-feedback="no">No, same pick</button>' +
      '<button type="button" class="btn ghost" data-feedback="unsure">Not sure yet</button></div>';
  }

  function renderResults() {
    var body = $('#results-body');
    var barEl = $('#verdict-bar');
    var r = C.compare(state.quotes.A, state.quotes.B, state.trip);
    if (!r.complete) {
      body.innerHTML = emptyState(r);
      barEl.hidden = true;
      var b = $('#empty-example');
      if (b) b.onclick = function () { loadExample('jfk-ewr'); };
      return;
    }
    if (!session.completed && !state.isExample) {
      session.completed = true;
      Analytics.track('comparison_completed', { travelers: r.pax, connections: state.quotes.A.connections.length + state.quotes.B.connections.length });
    }
    var v = verdictText(r);
    var riskSummary = RISK_TEXT[r.risk.A.level] + ' / ' + RISK_TEXT[r.risk.B.level];
    body.innerHTML =
      '<div class="card verdict' + (v.tradeoff ? ' tradeoff' : '') + '"><h3>' + esc(v.head) + '</h3>' +
      v.body.map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('') +
      (r.recommendation.pick && state.quotes[r.recommendation.pick].bookingUrl
        ? '<p style="margin-top:12px"><a class="btn primary" href="' + esc(state.quotes[r.recommendation.pick].bookingUrl) + '" target="_blank" rel="noopener' + (API.status && API.status.affiliate ? ' sponsored' : '') + '" data-partner="aviasales">View the ' + esc(nameOf(r.recommendation.pick)) + ' deal ↗</a> <span class="muted small">Final price and bag rules are shown on the booking site.</span></p>'
        : '') +
      '<div class="kpis">' +
      '<div class="kpi"><b>' + (r.cheaper ? money(r.costGap) : money(0)) + '</b><span>' + (r.cheaper ? 'real savings with ' + esc(nameOf(r.cheaper)) : 'cost difference') + (r.pax > 1 && r.cheaper ? ' (' + money(r.costGapPerPerson) + ' each)' : '') + '</span></div>' +
      '<div class="kpi"><b>' + (r.faster ? dur(r.timeGapMin) : r.timeGapMin ? '≈ same' : '0m') + '</b><span>' + (r.faster ? 'faster door to door with ' + esc(nameOf(r.faster)) : r.timeGapMin ? 'door-to-door time (within ' + dur(r.timeGapMin) + ')' : 'time difference') + '</span></div>' +
      '<div class="kpi"><b>' + (r.breakEvenPerTravelerHour !== null ? moneyExact(r.breakEvenPerTravelerHour) : '—') + '</b><span>' + (r.breakEvenPerTravelerHour !== null ? 'break-even value of 1 traveler-hour' : 'no time-vs-money trade-off') + '</span></div>' +
      '<div class="kpi"><b style="font-size:1rem">' + esc(riskSummary) + '</b><span>connection risk, A / B</span></div>' +
      '</div></div>' +
      '<div class="res-grid">' +
      '<div class="card"><h3>Total cost</h3>' + costTable(r) + '</div>' +
      '<div class="card"><h3>Door-to-door time</h3>' + timeBars(r) + '</div>' +
      '</div>' +
      '<div class="card sim" style="margin-top:18px"><h3 style="margin:0 0 6px;font-size:1.05rem">Connection simulator</h3>' + simulator(r) + '</div>' +
      feedbackHtml();
    body.querySelectorAll('[data-feedback]').forEach(function (btn) {
      btn.onclick = function () {
        session.feedback = btn.dataset.feedback;
        Analytics.track('decision_feedback', { answer: session.feedback, example: state.isExample });
        renderResults();
      };
    });
    var short;
    if (r.recommendation.pick) short = 'Better choice: ' + nameOf(r.recommendation.pick) + (r.cheaper === r.recommendation.pick && r.costGap ? ' · saves ' + money(r.costGap) : '') + (r.faster === r.recommendation.pick && r.timeGapMin ? ' · ' + dur(r.timeGapMin) + ' faster' : '');
    else if (r.recommendation.basis === 'tradeoff') short = nameOf(r.cheaper) + ' saves ' + money(r.costGap) + ' · ' + nameOf(r.faster) + ' saves ' + dur(r.timeGapMin);
    else short = 'The two flights come out even';
    $('#verdict-bar-text').textContent = short;
    barEl.hidden = false;
  }

  // Hide the sticky verdict bar while the results section is on screen.
  function watchResults() {
    if (!('IntersectionObserver' in window)) return;
    var visible = false;
    new IntersectionObserver(function (entries) {
      visible = entries[0].isIntersecting;
      document.body.classList.toggle('results-visible', visible);
      $('#verdict-bar').style.display = visible ? 'none' : '';
    }, { threshold: 0.05 }).observe($('#results'));
  }

  // ------------------------------------------------------------------ boot

  function renderAll() {
    fillTrip();
    updateSearchLink();
    renderQuotes();
    renderResults();
  }

  function boot() {
    var y = $('#year'); if (y) y.textContent = new Date().getFullYear();
    var exampleParam = params.get('example');
    if (exampleParam && EXAMPLES[exampleParam]) {
      loadExample(exampleParam);
      // Drop ?example= so a reload keeps the traveler's own edits.
      params.delete('example');
      try { history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash); } catch (e) { /* file:// */ }
    } else {
      load();
      renderAll();
    }
    bindTrip();
    bindSearch();
    bindQuotes();
    watchResults();
    renderDebug();
    loadUmami();
    initLiveData();
    Analytics.track('page_view', { page: 'compare' });
  }

  function loadUmami() {
    var a = CFG.analytics || {};
    if (!a.umamiWebsiteId || !/^https:\/\//.test(a.umamiScript || '')) return;
    var s = document.createElement('script');
    s.defer = true;
    s.src = a.umamiScript;
    s.setAttribute('data-website-id', a.umamiWebsiteId);
    document.head.appendChild(s);
  }

  // Exposed for tests and the browser console.
  window.TripFareLens = { state: function () { return state; }, loadExample: loadExample, EXAMPLES: EXAMPLES };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
