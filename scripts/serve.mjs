#!/usr/bin/env node
// Zero-dependency local server for TripFareLens: serves public/ and the /api/* layer.
// Usage: node scripts/serve.mjs [port] [--demo]     (default 8080; --demo = sample data, works offline)
// Reads API keys from .env in the project root (see .env.example).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const ROOT = join(PROJECT, 'public');

// Minimal .env loader (KEY=value lines; existing environment wins).
const envFile = join(PROJECT, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
if (process.argv.includes('--demo')) process.env.TFL_DEMO = '1';
const { handle, status } = await import('../server/handlers.mjs');

const PORT = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a)) || process.env.PORT || 8080);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon'
};

async function resolveFile(urlPath) {
  const clean = normalize(decodeURIComponent(urlPath.split('?')[0])).replace(/^(\.\.[/\\])+/, '');
  let file = join(ROOT, clean);
  if (!file.startsWith(ROOT)) return null;
  try {
    const s = await stat(file);
    if (s.isDirectory()) file = join(file, 'index.html');
    await stat(file);
    return file;
  } catch { return null; }
}

async function handleApi(req, res) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request(`http://localhost:${PORT}${req.url}`, {
    method: req.method,
    headers: { 'content-type': req.headers['content-type'] || '' },
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body
  });
  const response = await handle(request, { ip: req.socket.remoteAddress || 'local' });
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}

createServer(async (req, res) => {
  try {
    if (req.url.startsWith('/api/')) return await handleApi(req, res);
    const file = await resolveFile(req.url);
    if (!file) {
      res.writeHead(404, { 'Content-Type': TYPES['.html'] });
      res.end(await readFile(join(ROOT, '404.html')));
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(await readFile(file));
  } catch (e) {
    console.error(e);
    res.writeHead(500); res.end('Server error');
  }
}).listen(PORT, () => {
  const s = status();
  console.log(`TripFareLens running at http://localhost:${PORT}`);
  console.log(`  Example:      http://localhost:${PORT}/?example=jfk-ewr`);
  console.log(`  Event counts: http://localhost:${PORT}/?debug=1`);
  console.log(`  Data: airports ${s.airports}, fares ${s.fares}, currency ${s.fx}, rides ${s.drive}, delays ${s.delays}${s.demo ? ' (TFL_DEMO=1)' : ''}`);
  if (s.fares === 'demo' || s.delays === 'demo') console.log('  Add keys to .env for live fares/delays (see .env.example).');
  console.log('Press Ctrl+C to stop.');
});
