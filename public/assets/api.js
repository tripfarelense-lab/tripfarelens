/*
 * TripFareLens browser client for the /api/* layer.
 * Every call goes to our own server (keys stay server-side). If the API isn't
 * reachable (e.g. the page was opened as a file), TFLApi.status is null and the
 * app hides the live-data buttons; everything else keeps working.
 */
(function (root) {
  'use strict';

  var BASE = '/api/';

  function request(path, opts) {
    return fetch(BASE + path, Object.assign({ headers: { Accept: 'application/json' } }, opts || {}))
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) {
          if (!res.ok) throw new Error(body.error || ('Request failed (' + res.status + ')'));
          return body;
        });
      }, function () {
        throw new Error('Could not reach the TripFareLens server. Check your connection.');
      });
  }
  function qs(o) {
    return Object.keys(o).filter(function (k) { return o[k] !== '' && o[k] != null; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(o[k]); }).join('&');
  }

  var Api = {
    status: null,
    init: function () {
      if (!/^https?:$/.test(location.protocol)) return Promise.resolve(null);
      return request('status').then(function (s) { Api.status = s; return s; }).catch(function () { Api.status = null; return null; });
    },
    airports: function (q) { return request('airports?' + qs({ q: q })); },
    fares: function (p) { return request('fares?' + qs(p)); },
    search: function (p) { return request('search?' + qs(p)); },
    fx: function (from, to) { return request('fx?' + qs({ from: from, to: to })); },
    // POST so the address never appears in a URL or server log.
    drive: function (body) {
      return request('drive', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', Accept: 'application/json' } });
    },
    delays: function (flight) { return request('delays?' + qs({ flight: flight })); }
  };

  root.TFLApi = Api;
})(typeof self !== 'undefined' ? self : this);
