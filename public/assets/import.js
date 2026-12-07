/*
 * TripFareLens quote import.
 *  - parseLabeledText(): reads "Label: value" lines pasted from a booking page or email.
 *  - extractWithOnDeviceAI(): optional, uses Chrome's built-in Prompt API when present.
 * Both return the same shape and NEVER invent values: fields that are not found
 * are simply absent, so the UI leaves them blank for the traveler to review.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TFLImport = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Field types the importer can fill. Kept in sync with the form schema in app.js. */
  var FIELD_TYPES = {
    airline: 'text',
    fromAirport: 'airport',
    toAirport: 'airport',
    airfareTotal: 'money',
    durationMin: 'minutes',
    freeBagsPerPerson: 'count',
    extraBagFee: 'money',
    carryOnFeePerPerson: 'money',
    seatFeePerPerson: 'money',
    otherFees: 'money',
    overnightCost: 'money'
  };

  var LABELS = [
    [/^(airlines?|carriers?|operated by)$/, 'airline'],
    [/^(from|origin|depart(s|ure|ing)?( airport| from)?)$/, 'fromAirport'],
    [/^(to|destination|arriv(es|al|ing)?( airport| at)?)$/, 'toAirport'],
    [/^((total )?(air)?fare|ticket price|price|total price|total|grand total|fare total)$/, 'airfareTotal'],
    [/^(duration|total duration|travel time|total travel time|trip duration|flight time|journey time)$/, 'durationMin'],
    [/^((free|included) (checked )?bags?( per (person|traveler|traveller|passenger))?|(checked )?bag(gage)? allowance|checked bags?( included)?)$/, 'freeBagsPerPerson'],
    [/^((extra|checked|additional|excess) )?bag(gage)? fee( per bag)?$/, 'extraBagFee'],
    [/^carry[- ]?on( bag)? fee( per (person|traveler|passenger))?$/, 'carryOnFeePerPerson'],
    [/^seat( selection)? fee( per (person|traveler|passenger))?$/, 'seatFeePerPerson'],
    [/^(other|misc(ellaneous)?|additional) fees?$/, 'otherFees'],
    [/^(overnight|hotel|overnight cost|hotel cost)$/, 'overnightCost']
  ];
  var LAYOVER_LABEL = /^(layover|connection|stop|stopover)( \d+)?$/;
  var TRANSFER_LABEL = /^((min(imum)? )?transfer time( needed)?|connection time needed|time to transfer)$/;
  var SEPARATE_LABEL = /^(separate tickets?|self[- ]transfer)$/;

  function parseMoney(s) {
    var m = String(s).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : null;
  }

  function parseCount(s) {
    var m = String(s).match(/\d+/);
    return m ? Number(m[0]) : null;
  }

  function parseDuration(s) {
    s = String(s).trim();
    var m = s.match(/(\d+)\s*(?:h|hr|hrs|hour|hours)\b\.?\s*(?:(\d+)\s*(?:m|min|mins|minute|minutes)\b)?/i);
    if (m) return Number(m[1]) * 60 + (m[2] ? Number(m[2]) : 0);
    m = s.match(/^(\d{1,2}):(\d{2})$/);
    if (m) return Number(m[1]) * 60 + Number(m[2]);
    m = s.match(/(\d+)\s*(?:m|min|mins|minute|minutes)\b/i);
    if (m) return Number(m[1]);
    return null;
  }

  function parseAirport(s) {
    var str = String(s).trim();
    var m = str.match(/\(([A-Za-z]{3})\)/);           // "New York (JFK)"
    if (m) return m[1].toUpperCase();
    m = str.match(/\b[A-Z]{3}\b/);                     // "2h 10m in DOH"
    if (m) return m[0];
    if (/^[A-Za-z]{3}$/.test(str)) return str.toUpperCase(); // "jfk"
    return null;
  }

  function parseBool(s) {
    return /^(y|yes|true|1|separate)/i.test(String(s).trim());
  }

  function coerce(type, raw) {
    if (raw === null || raw === undefined || raw === '') return null;
    switch (type) {
      case 'money': { var v = typeof raw === 'number' ? raw : parseMoney(raw); return v !== null && v >= 0 ? v : null; }
      case 'count': { var c = typeof raw === 'number' ? Math.round(raw) : parseCount(raw); return c !== null && c >= 0 ? c : null; }
      case 'minutes': { var d = typeof raw === 'number' ? Math.round(raw) : parseDuration(raw); return d !== null && d > 0 ? d : null; }
      case 'airport': return parseAirport(raw);
      default: { var t = String(raw).trim(); return t ? t.slice(0, 80) : null; }
    }
  }

  function normalizeLabel(l) {
    return l.toLowerCase().replace(/[*_#]/g, '').replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim();
  }

  /** Parse pasted "Label: value" text. */
  function parseLabeledText(text) {
    var result = { fields: {}, connections: [], found: [], unmatched: [] };
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var m = line.match(/^\s*([^:=\t]{1,60}?)\s*(?::|=|\t)\s*(.+?)\s*$/);
      if (!m) return;
      var label = normalizeLabel(m[1]);
      var value = m[2];
      if (LAYOVER_LABEL.test(label)) {
        var lay = parseDuration(value);
        if (lay !== null) result.connections.push({ airport: parseAirport(value) || '', layoverMin: lay, transferMin: null, separateTicket: false });
        return;
      }
      if (TRANSFER_LABEL.test(label)) {
        var last = result.connections[result.connections.length - 1];
        var t = parseDuration(value);
        if (last && t !== null) last.transferMin = t;
        return;
      }
      if (SEPARATE_LABEL.test(label)) {
        var lastC = result.connections[result.connections.length - 1];
        if (lastC) lastC.separateTicket = parseBool(value);
        return;
      }
      for (var i = 0; i < LABELS.length; i++) {
        if (LABELS[i][0].test(label)) {
          var key = LABELS[i][1];
          var v = coerce(FIELD_TYPES[key], value);
          if (v !== null && !(key in result.fields)) {
            result.fields[key] = v;
            result.found.push(key);
          }
          return;
        }
      }
      result.unmatched.push(m[1].trim());
    });
    if (result.connections.length) result.found.push('connections');
    return result;
  }

  /** Validate an object (e.g. AI output) into the same shape. Unknown/invalid values are dropped. */
  function sanitize(obj) {
    var result = { fields: {}, connections: [], found: [], unmatched: [] };
    if (!obj || typeof obj !== 'object') return result;
    Object.keys(FIELD_TYPES).forEach(function (key) {
      var v = coerce(FIELD_TYPES[key], obj[key]);
      if (v !== null) { result.fields[key] = v; result.found.push(key); }
    });
    if (Array.isArray(obj.connections)) {
      obj.connections.slice(0, 4).forEach(function (c) {
        var lay = coerce('minutes', c && c.layoverMin);
        if (lay === null) return;
        result.connections.push({
          airport: coerce('airport', c.airport) || '',
          layoverMin: lay,
          transferMin: null, // the traveler supplies their own transfer estimate
          separateTicket: c.separateTicket === true
        });
      });
      if (result.connections.length) result.found.push('connections');
    }
    return result;
  }

  // ---------- Optional on-device AI (Chrome built-in Prompt API) ----------

  function getLanguageModel() {
    if (typeof self === 'undefined') return null;
    return self.LanguageModel || null;
  }

  /** 'available' | 'downloadable' | 'downloading' | 'unavailable' */
  function aiAvailability() {
    var LM = getLanguageModel();
    if (!LM || typeof LM.availability !== 'function') return Promise.resolve('unavailable');
    return Promise.resolve(LM.availability()).catch(function () { return 'unavailable'; });
  }

  var AI_SCHEMA = {
    type: 'object',
    properties: {
      airline: { type: ['string', 'null'] },
      fromAirport: { type: ['string', 'null'], description: '3-letter IATA code' },
      toAirport: { type: ['string', 'null'], description: '3-letter IATA code' },
      airfareTotal: { type: ['number', 'null'], description: 'total airfare for all travelers' },
      durationMin: { type: ['number', 'null'], description: 'total itinerary duration in minutes' },
      freeBagsPerPerson: { type: ['number', 'null'] },
      extraBagFee: { type: ['number', 'null'] },
      seatFeePerPerson: { type: ['number', 'null'] },
      connections: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            airport: { type: ['string', 'null'] },
            layoverMin: { type: ['number', 'null'] },
            separateTicket: { type: ['boolean', 'null'] }
          }
        }
      }
    }
  };

  function extractWithOnDeviceAI(text, onProgress) {
    var LM = getLanguageModel();
    if (!LM) return Promise.reject(new Error('On-device AI is not available in this browser.'));
    var opts = {
      initialPrompts: [{
        role: 'system',
        content: 'You extract flight quote details from pasted text. Use only values that appear in the text. ' +
          'If a value is not stated, return null. Never guess or estimate prices.'
      }]
    };
    if (onProgress) {
      opts.monitor = function (m) {
        m.addEventListener('downloadprogress', function (e) { onProgress(e.loaded); });
      };
    }
    return LM.create(opts).then(function (session) {
      return session.prompt('Extract the flight quote from this text:\n\n' + String(text).slice(0, 6000), {
        responseConstraint: AI_SCHEMA
      }).then(function (out) {
        try { session.destroy(); } catch (e) { /* ignore */ }
        var parsed;
        try { parsed = JSON.parse(out); } catch (e) { throw new Error('The on-device model returned an unreadable answer.'); }
        return sanitize(parsed);
      });
    });
  }

  return {
    FIELD_TYPES: FIELD_TYPES,
    parseMoney: parseMoney,
    parseDuration: parseDuration,
    parseAirport: parseAirport,
    parseLabeledText: parseLabeledText,
    sanitize: sanitize,
    aiAvailability: aiAvailability,
    extractWithOnDeviceAI: extractWithOnDeviceAI
  };
});
