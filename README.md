# TripFareLens

Free side-by-side flight comparison. Enter two quotes and TripFareLens adds bags, seats,
airport transport, overnight costs, door-to-door time and connection risk, then tells you
which flight is really the better choice.

Plain HTML, CSS and JavaScript plus one small serverless API. No build step, no npm dependencies.

## Working together (Abhijit and Alok)

Each of us has a personal branch. Work there and push there; never push straight to `main`.

| Person | Branch |
| --- | --- |
| Abhijit | `abhijit` |
| Alok | `alok` |

```bash
git clone https://github.com/abhijitkarmakar403/tripfarelens.git
cd tripfarelens
git checkout abhijit        # or: git checkout alok

# daily loop
git pull origin main        # pick up whatever was merged
# ...make changes...
npm run check               # tests + release checks
git add -A && git commit -m "Describe the change"
git push                    # pushes to your branch
```

**Every push to `abhijit` or `alok` automatically** (see `.github/workflows/auto-pr.yml`):
1. runs the tests and release checks on GitHub, and
2. opens a pull request into `main` and asks the other person to review it. If one is already open, the new commits just join it.

The other person reviews, and whoever is ready clicks **Merge**. After a merge, both run `git pull origin main` on their own branch.

### Hosting lives on Alok's fork

The live site deploys from **AlokSinha506/tripfarelens** (Alok's fork, `main`). The two copies stay in step like this:

- **Alok's fork → this repo:** `.github/workflows/sync-from-alok-fork.yml` checks his fork every hour (or run it by hand from the Actions tab). New commits there fast-forward this repo's `main`. If both sides changed, it opens a "Sync from Alok's fork" pull request instead. It needs the `ALOK_FORK_TOKEN` secret described at the top of that file.
- **This repo → Alok's fork:** after a pull request is merged into `main` here, Alok clicks **Sync fork → Update branch** on his fork's page so the live site picks it up.

## How a traveler uses it

1. **Search**: enter From/To (type a city, pick the airport), dates, travelers and bags, then press **Search flights**.
2. **Browse**: sort by Best/Cheapest/Fastest, filter by stops, airline and travel time, and tap a day in the date strip to see nearby dates.
3. **Pick two**: tick **Compare** on two flights, then press **Compare these 2**. Both fill in step 2 automatically.
4. **Complete the picture**: add bags, seats and airport rides (or estimate rides from addresses).
5. **Decide and book**: the verdict names the better flight, and **View deal ↗** opens it on Aviasales to book.

Opening `public/index.html` straight from Finder skips the server, so search is turned off. Use **Start TripFareLens.command** instead.

## Run it locally

You need Node.js 18 or newer.

```bash
cd tripfarelens
npm run demo     # sample data for every API, no keys needed, works offline
npm start        # real data (reads API keys from .env)
# open http://localhost:8080
```

When it starts, the server prints which data sources are live and which are demo.

Airport search, exchange rates and ride estimates are free and need **no key**, so they're
live with plain `npm start`. Fares and delay history use demo data until you add free keys
(see below).

You can also double-click `public/index.html`. The calculator works from the file, but the
live-data buttons are hidden because they need the server.

Useful local URLs:

| URL | What it shows |
| --- | --- |
| `http://localhost:8080/?example=jfk-ewr` | JFK nonstop vs Newark one-stop, family of four |
| `http://localhost:8080/?example=bags` | Basic fare without bags vs standard fare |
| `http://localhost:8080/?example=self-transfer` | One ticket vs two separate tickets |
| `http://localhost:8080/?debug=1` | Analytics events counted in this browser |

## Free APIs used

| Feature in the app | Provider | Key | Free limits / rules |
| --- | --- | --- | --- |
| **In-site flight search**: results page, filters, sorting, date strip, pick two to compare | Travelpayouts / Aviasales Data API (`prices_for_dates` + `grouped_prices`) + airline names (`airlines.json`) | `TRAVELPAYOUTS_TOKEN` (free) | Recent prices (economy) from the last few days, not live bookable quotes; booking happens on Aviasales. Cached 1h |
| Airport and city autocomplete | Aviasales autocomplete (Travelpayouts) | none | Cached 24h on our server |
| "Fetch a recent price" | Travelpayouts / Aviasales Data API (`prices_for_dates`) | `TRAVELPAYOUTS_TOKEN` (free) | Prices other travelers found recently (cached, not bookable quotes). Cached 1h |
| "View ↗" booking link | Aviasales, with your marker | `TRAVELPAYOUTS_MARKER` (optional) | Affiliate commission, marked `rel="sponsored"` |
| Currency conversion USD↔INR, "Total in INR/USD" | Frankfurter (central-bank reference rates) | none | Cached 6h. Please keep the credit in the footer |
| "Estimate airport rides": address lookup | OpenStreetMap Nominatim | none | Max 1 request/second (throttled on our server), cached 30 days |
| "Estimate airport rides": driving time and distance | OSRM on routing.openstreetmap.de (FOSSGIS) | none | Max 1 request/second, attribution required (in the footer) |
| "Check delay history" | AeroDataBox via RapidAPI (`/flights/{number}/delays`) | `AERODATABOX_RAPIDAPI_KEY` (free tier) | Only flights tracked in the last 90 days. Cached 24h |
| Analytics (optional) | Umami Cloud, Hobby plan | website ID in `site.config.js` | 100k events/month free |

**No free API exists** for airline bag fees, seat fees or transit-visa rules, so those stay manual.
Ride *costs* are estimates: distance × a per-km rule of thumb by country, set in
`rideEstimates` in `public/assets/site.config.js`. Travelers can edit every value.

### Getting the free keys

1. **Travelpayouts (fares):** sign up at travelpayouts.com, join the **Aviasales** program, then copy
   your **API token** and **marker** from the dashboard.
2. **AeroDataBox (delays):** create a RapidAPI account, subscribe to AeroDataBox's free plan, and
   copy your `X-RapidAPI-Key`. Delay statistics count as a higher-tier call, so check how many your
   free quota allows.
3. Copy `.env.example` to `.env` and paste the keys in. Restart `npm start`.
4. On Netlify, add the same names under **Site configuration → Environment variables**.

Keys live only on the server (`server/handlers.mjs`). The browser only ever calls `/api/...`,
and `npm run check` fails if a key name or a provider URL shows up in browser code.

### How the API layer works

```
browser ──/api/*──▶ netlify/functions/api.mjs ─┐
                     scripts/serve.mjs (local) ─┴─▶ server/handlers.mjs ──▶ providers
```

- `GET /api/status`: which sources are live or demo
- `GET /api/airports?q=del`
- `GET /api/search?origin=JFK&destination=DEL&depart=2027-03-10&return=2027-03-24&currency=USD&direct=true`: results for the day plus up to 3 days either side, and a month price calendar
- `GET /api/fares?origin=JFK&destination=DEL&date=2027-03-10&currency=USD`: falls back to the whole month when the exact day has no prices
- `GET /api/fx?from=USD&to=INR`
- `POST /api/drive` `{ address, airport, direction: "to" | "from" }`: POST so addresses never appear in URLs or logs
- `GET /api/delays?flight=QR701`

The layer validates every input, caches responses, throttles OpenStreetMap to 1 request per second,
rate-limits each visitor to 60 requests per minute to protect your free quotas, and returns
plain-English errors. When a key is missing, it returns demo data marked **Demo** in the UI.

## Test and check before release

```bash
npm test        # 27 unit tests: cost math, connection simulator, import, search and every API (with recorded responses)
npm run check   # release checks (also runs the tests)
```

`npm run check` confirms that:
- every page has a title, a description and a canonical URL on https://tripfarelens.com
- the sitemap and the pages match, and every internal link and asset resolves
- no default hosting URLs appear anywhere except the redirect rule, which force-redirects to the branded domain
- only `public/` is published (server code and `.env` are never served), the API function exists, and `.env` is git-ignored
- browser code never contains API keys or calls providers directly
- OpenStreetMap attribution is on the page
- partner links can't be switched on with a placeholder URL or without a disclosure
- example data is labeled, and imports start from a blank quote

## Project layout

```
public/                   ← everything that gets published
  index.html              Comparison tool
  guides/                 Three launch guides + guide index
  privacy.html, 404.html, sitemap.xml, robots.txt
  assets/site.config.js   ← settings you edit (domain, partner, analytics, ride estimates)
  assets/calc.js          Calculation engine (pure functions)
  assets/import.js        Labeled-text parser + optional Chrome on-device AI
  assets/api.js           Browser client for /api
  assets/app.js           User interface
  assets/styles.css
server/handlers.mjs       API layer (keys, caching, throttling, demo data)
netlify/functions/api.mjs Netlify Function that serves /api/*
scripts/serve.mjs         Local server (site + API, reads .env)
scripts/check-release.mjs
tests/                    Unit tests (node:test)
.env.example              API key template
netlify.toml              Hosting: publish public/, redirects, security headers
```

## How the numbers work

- **Total cost** = airfare + extra checked bags + carry-on fees + seats + ground transport
  (shared by the group) + overnight costs + other fees. Extra bags = bags the group needs
  minus (free bags per person × travelers).
- **Door to door** = home → airport + time at the airport + itinerary duration + airport → destination.
- **Break-even** = extra cost of the faster flight ÷ (hours saved × travelers).
- **Connection simulator**: spare time = layover − inbound delay − the traveler's transfer estimate,
  for delays of 0, 30, 60 and 90 minutes. With delay history, the cell nearest the flight's
  80th-percentile delay is highlighted.
- **Recent prices** are treated as per traveler and multiplied by the number of travelers. They
  don't include bags, so the app reminds the traveler to fill in "Bags and seats".

## Analytics

The events are: `page_view`, `comparison_started`, `comparison_completed`, `import_used`, `fare_lookup`,
`fare_used`, `rides_estimated`, `delay_lookup`, `currency_converted`, `search_click`, `partner_click`,
`decision_feedback` and `example_loaded`. They contain no prices, addresses or typed text.

To collect them for free, create a website in Umami Cloud and paste its ID into
`analytics.umamiWebsiteId` in `public/assets/site.config.js`. (`netlify.toml` already allows Umami's
hosts. If your browser console shows a blocked Umami request, add that host to the policy.)

## Deploy to tripfarelens.com (free)

1. Buy `tripfarelens.com`.
2. Push this folder to a GitHub repository and import it into Netlify (free plan: 300 credits/month,
   which covers static hosting plus light function use). `netlify.toml` sets `public/` as the site
   and `netlify/functions/` as the API. There's no build command.
3. Name the Netlify site `tripfarelens`, or change the first redirect in `netlify.toml` to match.
4. Add your environment variables (see above).
5. Add `tripfarelens.com` as the primary domain and point DNS at Netlify.
6. Check that `https://tripfarelens.netlify.app` redirects to `https://tripfarelens.com`, and that
   `https://tripfarelens.com/api/status` shows `"fares":"live"`.
7. Submit `https://tripfarelens.com/sitemap.xml` in Google Search Console.

Before going public, replace `hello@tripfarelens.com` (in `privacy.html` and `CONTACT_EMAIL`)
with a mailbox you actually read.
