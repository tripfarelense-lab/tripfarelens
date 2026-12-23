// End-to-end test of every feature, in a real browser, with realistic stand-ins for the outside services.
// Run: npx -y playwright@1 install chromium   (once), then: npm run test:e2e
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const path = require('node:path');
const PORT = 8791, BASE = `http://localhost:${PORT}/`;
const root = path.join(__dirname, '..', '..');
const server = spawn(process.execPath, ['--import', path.join(__dirname, 'mock-services.mjs'), path.join(root, 'scripts', 'serve.mjs'), String(PORT)], {
  env: { ...process.env, TRAVELPAYOUTS_TOKEN: 'test', TRAVELPAYOUTS_MARKER: 'TESTMARK', AERODATABOX_RAPIDAPI_KEY: 'test', TFL_DEMO: '' }, stdio: 'ignore'
});
process.on('exit', () => server.kill());
const out = []; const ok = (name, cond, info = '') => out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`);
(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const b = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } }); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const api = async (path, init) => p.evaluate(async ([u, i]) => { const r = await fetch(u, i); return { s: r.status, j: await r.json() }; }, [path, init]);
  await p.goto(BASE); await p.evaluate(() => localStorage.clear()); await p.reload(); await p.waitForTimeout(800);

  const st = (await api('/api/status')).j;
  ok('status: all live', st.fares === 'live' && st.delays === 'live' && st.affiliate === true, JSON.stringify(st));
  const ap = (await api('/api/airports?q=delhi')).j.results;
  ok('autocomplete: delhi → DEL only', ap.length && ap.every(a => a.code === 'DEL'), ap.map(a => a.code).join(','));

  // India domestic one-way search
  await p.fill('[data-trip="from"]', 'DEL'); await p.fill('[data-trip="to"]', 'BOM'); await p.fill('[data-trip="date"]', '2027-02-10');
  await p.click('#search-btn'); await p.waitForSelector('#sr-list [data-pick]', { timeout: 8000 });
  const cur = await p.$eval('[data-trip="currency"]', e => e.value);
  ok('domestic India switches to INR', cur === 'INR', cur);
  const listText = await p.textContent('#sr-list');
  ok('results show Indian airlines only', /IndiGo|Air India|Akasa/.test(listText) && !/United|Emirates|British/.test(listText));
  ok('one-way prices (no doubled round-trip fares)', /₹4,980/.test(listText) && /₹5,420/.test(listText), listText.match(/₹[\d,]+/g)?.slice(0, 5).join(' '));
  const deal = await p.$eval('#sr-list a[data-partner]', a => a.href);
  ok('View deal link carries marker', deal.includes('marker=TESTMARK') && deal.startsWith('https://www.aviasales.com/'), deal);
  const strip = await p.textContent('#date-strip');
  ok('date strip shows prices', /₹/.test(strip));
  const sub = await p.textContent('#sr-sub'); ok('header has no sample badge in live mode', !/Sample/.test(sub), sub.slice(0, 80));

  // Sort by cheapest and pick two
  await p.locator('#sr-list [data-pick]').nth(0).check(); await p.waitForTimeout(300); await p.locator('#sr-list [data-pick]').nth(1).check();
  await p.waitForTimeout(300); await p.click('#tray-compare'); await p.waitForTimeout(800);
  const quoteState = await p.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /tfl|trip/i.test(k))) || '{}'));
  const qA = quoteState.quotes && quoteState.quotes.A, qB = quoteState.quotes && quoteState.quotes.B;
  ok('compare fills both quotes', qA && qB && Number(qA.airfareTotal) > 0 && Number(qB.airfareTotal) > 0, qA && `${qA.label} ${qA.airfareTotal} / ${qB.label} ${qB.airfareTotal}`);
  ok('airport time defaults to 120 for domestic', qA && Number(qA.airportBufferMin) === 120, qA && String(qA.airportBufferMin));
  ok('short labels', qA && qA.label.length <= 32, qA && qA.label);
  const verdict = await p.textContent('#results-body').catch(() => '');
  ok('verdict rendered', /cheaper|faster|same|even|saves/i.test(verdict), verdict.slice(0, 160).replace(/\s+/g, ' '));

  // Currency change converts, then undo
  const before = Number(qA.airfareTotal);
  await p.selectOption('[data-trip="currency"]', 'USD'); await p.waitForTimeout(1500);
  let s2 = await p.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /tfl|trip/i.test(k)))));
  const conv = Number(s2.quotes.A.airfareTotal);
  ok('currency change converts amounts', s2.trip.currency === 'USD' && Math.abs(conv - Math.round(before / 85.5)) <= 1, `${before} INR → ${conv} USD`);
  const fxText = await p.textContent('#fx-notice'); ok('conversion notice with rate', /Converted/.test(fxText), fxText.slice(0, 90));
  await p.waitForTimeout(800);
  const srText = await p.textContent('#sr-list'); ok('search re-ran in USD', /\$/.test(srText) && !/₹/.test(srText));
  await p.click('#fx-notice [data-fx="undo"]'); await p.waitForTimeout(1200);
  s2 = await p.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /tfl|trip/i.test(k)))));
  ok('undo restores currency and amounts', s2.trip.currency === 'INR' && Number(s2.quotes.A.airfareTotal) === before, `${s2.trip.currency} ${s2.quotes.A.airfareTotal}`);

  // Fetch fare for quote A
  const ff = await p.$('[data-action="fetch-fare"][data-q="A"]');
  ok('fetch-price button visible', !!ff);
  if (ff) { await ff.click(); await p.waitForTimeout(1200); await p.waitForTimeout(800); const t = await p.textContent('#fare-results-A'); ok('fetch-price shows fares', /IndiGo 6E2134/.test(t), t.slice(0,150)); }

  // Delay check: add a connection to quote B with a flight number
  const add = await p.$('[data-action="add-conn"][data-q="B"]') || await p.$('[data-action="add-conn"]');
  if (add) {
    await add.click(); await p.waitForTimeout(300);
    const box = await p.$('[data-cf="airport"]'); if (box) await box.fill('BOM');
    const fl = await p.$('[data-cf="flight"], [data-cf="inboundFlight"], [data-cf="flightIn"]'); if (fl) await fl.fill('6E2134');
    const chk = await p.$('[data-action="check-delay"]');
    ok('delay check button visible', !!chk);
    if (chk) { await chk.click(); await p.waitForTimeout(1200); const t = await p.textContent('#quotes'); ok('delay history shown', /12\s?m|median|34|90 days/i.test(t), (t.match(/[^.]*median[^.]*/i) || [''])[0].slice(0, 120)); }
  } else ok('add connection button', false);

  // Rides
  await p.evaluate(() => { const r = document.getElementById('rides'); r.hidden = false; r.open = true; });
  await p.fill('[data-trip="homeAddress"]', 'Connaught Place, New Delhi');
  await p.fill('[data-trip="destAddress"]', 'Bandra, Mumbai');
  await p.click('#estimate-rides'); await p.waitForTimeout(4000);
  const rides = await p.textContent('#rides-status').catch(() => ''); ok('ride estimates', /Updated \d+ ride|19\.4/.test(rides), rides.slice(0, 120));

  // Round trip US→India
  await p.selectOption('[data-trip="currency"]', 'USD'); await p.waitForTimeout(1500);
  await p.fill('[data-trip="from"]', 'JFK'); await p.fill('[data-trip="to"]', 'DEL'); await p.fill('[data-trip="ret"]', '2027-02-24');
  await p.click('#search-btn'); await p.waitForTimeout(2500);
  const rt = await p.textContent('#sr-list'); const rtSub = await p.textContent('#sr-title');
  ok('round trip search shows round-trip fares in USD', /round trip/.test(rtSub) && /\$2,128|\$1,720|\$2,546/.test(rt), (rt.match(/\$[\d,]+/g) || []).slice(0, 4).join(' '));

  // Mobile overflow
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300);
  const ov = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); ok('no sideways scroll on phone', ov <= 1, String(ov));

  ok('no page errors', errs.length === 0, errs.slice(0, 4).join(' | '));
  console.log(out.join('\n'));
  await b.close();
  const failed = out.filter((l) => l.startsWith('FAIL')).length;
  console.log(failed ? `\n${failed} check(s) failed` : `\nAll ${out.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.log(out.join('\n')); console.log('CRASH', e.message); process.exit(1); });
