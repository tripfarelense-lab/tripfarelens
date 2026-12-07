/*
 * TripFareLens site configuration. Edit this file, not app.js.
 */
window.TFL_CONFIG = {
  siteName: 'TripFareLens',
  // Canonical public address. Default hosting URLs redirect here (see netlify.toml).
  domain: 'https://tripfarelens.com',
  defaultCurrency: 'USD', // 'USD' or 'INR'

  // Booking partner. Leave enabled:false until a partner approves you.
  // While disabled, the search button opens Google Flights (no tracking, no commission).
  // Template placeholders: {from} {to} {date} {adults}
  partner: {
    enabled: false,
    name: '',                 // e.g. 'Skyscanner' or 'Aviasales (Travelpayouts)'
    searchUrlTemplate: '',    // e.g. 'https://partner.example/search?o={from}&d={to}&dt={date}&a={adults}&marker=YOUR_ID'
    disclosure: 'TripFareLens may earn a commission if you book through this link. It does not change your price or our comparison.'
  },

  // Analytics. With no endpoint, events are only counted in this browser
  // (open the site with ?debug=1 to see them). Point endpoint at any service
  // that accepts a JSON POST (e.g. a serverless function) to collect them.
  // Events never include prices, names or other quote details.
  analytics: {
    endpoint: '',
    debug: false,
    // Free option: Umami Cloud Hobby plan (cloud.umami.is). Paste your website ID to
    // send the same anonymous events there. Leave blank to keep it off.
    umamiWebsiteId: '',
    umamiScript: 'https://cloud.umami.is/script.js'
  },

  // Rough ride-hail estimate used by "Estimate airport rides", in US dollars.
  // cost = base + perKm × driving distance. Converted to INR at the day's rate when needed.
  // time = driving time × trafficFactor. These are rules of thumb: travelers can edit the result.
  rideEstimates: {
    trafficFactor: 1.25,
    byCountry: {
      US: { base: 5, perKm: 1.3 },
      IN: { base: 1, perKm: 0.3 },
      default: { base: 4, perKm: 1.0 }
    }
  }
};
