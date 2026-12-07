#!/usr/bin/env node
// Release checks for TripFareLens. Exits non-zero if anything fails.
//   node scripts/check-release.mjs
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DOMAIN = 'https://tripfarelens.com';
const DEFAULT_HOSTS = /\b[\w-]+\.(netlify\.app|pages\.dev|vercel\.app|github\.io|web\.app|firebaseapp\.com|onrender\.com)\b/;
const SKIP_DIRS = new Set(['node_modules', '.git', 'tests', 'dist']);
let failures = 0;
let passes = 0;

function check(ok, msg) {
  if (ok) { passes++; } else { failures++; console.log('  ✗ ' + msg); }
}
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name) || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const SITE = join(ROOT, 'public');
const files = walk(ROOT);
const siteFiles = walk(SITE);
const html = siteFiles.filter(f => f.endsWith('.html'));

console.log('1. Pages have titles, descriptions and canonical URLs on the branded domain');
for (const f of html) {
  const s = readFileSync(f, 'utf8');
  const rel = relative(SITE, f);
  check(/<title>[^<]{10,}<\/title>/.test(s), `${rel}: missing or short <title>`);
  check(/<meta name="description" content="[^"]{30,}"/.test(s), `${rel}: missing meta description`);
  check(/<html lang="en">/.test(s), `${rel}: missing lang attribute`);
  if (!rel.endsWith('404.html')) {
    const canon = s.match(/<link rel="canonical" href="([^"]+)"/);
    check(!!canon && canon[1].startsWith(DOMAIN + '/'), `${rel}: canonical must start with ${DOMAIN}/`);
  }
}

console.log('2. Sitemap lists every public page, and every listed page exists');
const sitemap = readFileSync(join(SITE, 'sitemap.xml'), 'utf8');
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
for (const loc of locs) {
  check(loc.startsWith(DOMAIN + '/'), `sitemap: ${loc} is not on ${DOMAIN}`);
  let p = loc.slice(DOMAIN.length + 1);
  if (p === '' || p.endsWith('/')) p += 'index.html';
  check(existsSync(join(SITE, p)), `sitemap: ${loc} has no file (${p})`);
}
for (const f of html) {
  const rel = relative(SITE, f).replace(/\\/g, '/');
  if (rel === '404.html') continue;
  const url = DOMAIN + '/' + rel.replace(/(^|\/)index\.html$/, '$1');
  check(locs.includes(url), `sitemap: missing ${url}`);
}
check(readFileSync(join(SITE, 'robots.txt'), 'utf8').includes(DOMAIN + '/sitemap.xml'), 'robots.txt: sitemap line missing');

console.log('3. Internal links and assets resolve');
for (const f of html) {
  const s = readFileSync(f, 'utf8');
  for (const m of s.matchAll(/(?:href|src)="([^"]+)"/g)) {
    let link = m[1];
    if (/^(https?:|mailto:|#|data:)/.test(link)) continue;
    link = link.split('#')[0].split('?')[0];
    if (!link) continue;
    let target = link.startsWith('/') ? join(SITE, link) : join(dirname(f), link);
    if (link.endsWith('/') || link === '.' || link === './' || link === '..' || link === '../') target = join(target, 'index.html');
    check(existsSync(target), `${relative(SITE, f)}: broken link ${m[1]}`);
  }
}

console.log('4. No default hosting URLs outside the redirect config');
for (const f of files) {
  if (!/\.(html|js|css|xml|txt|json)$/.test(f)) continue;
  if (f.endsWith('check-release.mjs')) continue;
  const s = readFileSync(f, 'utf8');
  const m = s.match(DEFAULT_HOSTS);
  check(!m, `${relative(ROOT, f)}: references default host ${m && m[0]}`);
}
const toml = readFileSync(join(ROOT, 'netlify.toml'), 'utf8');
check(/from = "https:\/\/[\w-]+\.netlify\.app\/\*"\s*\n\s*to = "https:\/\/tripfarelens\.com\/:splat"\s*\n\s*status = 301\s*\n\s*force = true/.test(toml),
  'netlify.toml: default host must force-redirect (301) to tripfarelens.com');

console.log('5. Site config is launch-safe');
const cfg = readFileSync(join(SITE, 'assets/site.config.js'), 'utf8');
check(cfg.includes(`domain: '${DOMAIN}'`), 'site.config.js: domain must be ' + DOMAIN);
const partnerOn = /enabled:\s*true/.test(cfg);
const tmpl = (cfg.match(/searchUrlTemplate:\s*'([^']*)'/) || [])[1] || '';
check(!partnerOn || (tmpl.startsWith('https://') && !/YOUR_ID|example/.test(tmpl)), 'site.config.js: partner enabled but template is missing or a placeholder');
const disclosure = (cfg.match(/disclosure:\s*'([^']*)'/) || [])[1] || '';
check(!partnerOn || disclosure.length > 20, 'site.config.js: partner enabled without a disclosure');

console.log('6. Example data is labeled and imports start blank');
const app = readFileSync(join(SITE, 'assets/app.js'), 'utf8');
check(/example numbers, not live fares/i.test(app), 'app.js: example notice missing');
check(/var q = blankQuote\(old\.label\);/.test(app), 'app.js: import must start from a blank quote');

console.log('7. API layer is deployable and keeps keys server-side');
check(/publish = "public"/.test(toml), 'netlify.toml: publish must be "public" so server code and .env are never served');
check(existsSync(join(ROOT, 'netlify/functions/api.mjs')), 'netlify/functions/api.mjs missing');
check(/path: '\/api\/\*'/.test(readFileSync(join(ROOT, 'netlify/functions/api.mjs'), 'utf8')), 'API function must serve /api/*');
check(!existsSync(join(SITE, '.env')), 'public/.env must never exist');
check(existsSync(join(ROOT, '.env.example')), '.env.example missing');
check(/^\.env$/m.test(readFileSync(join(ROOT, '.gitignore'), 'utf8')), '.gitignore must list .env');
for (const f of siteFiles.filter(f => f.endsWith('.js'))) {
  const s = readFileSync(f, 'utf8');
  check(!/TRAVELPAYOUTS_TOKEN|RAPIDAPI_KEY|X-Access-Token|X-RapidAPI-Key/.test(s), `${relative(SITE, f)}: API key names belong on the server only`);
  check(!/https:\/\/(api\.travelpayouts|aerodatabox|nominatim|routing\.openstreetmap|api\.frankfurter)/.test(s), `${relative(SITE, f)}: browser code must call /api, not providers directly`);
}
const idx = readFileSync(join(SITE, 'index.html'), 'utf8');
check(/OpenStreetMap contributors/.test(idx) && /openstreetmap\.org\/copyright/.test(idx), 'index.html: OpenStreetMap attribution required');
check(/assets\/api\.js/.test(idx), 'index.html: api.js not loaded');

console.log('8. Unit tests');
try {
  const testFiles = readdirSync(join(ROOT, 'tests')).filter(n => /\.test\.(c|m)?js$/.test(n)).map(n => join(ROOT, 'tests', n));
  execFileSync(process.execPath, ['--test', ...testFiles], { stdio: 'pipe' });
  check(true, '');
} catch (e) {
  check(false, 'unit tests failed:\n' + (e.stdout || '').toString().split('\n').filter(l => /not ok|Error/.test(l)).join('\n'));
}

console.log(failures ? `\n${failures} check(s) failed, ${passes} passed.` : `\nAll ${passes} checks passed. Ready to deploy.`);
process.exit(failures ? 1 : 0);
