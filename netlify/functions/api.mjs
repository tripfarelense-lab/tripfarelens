// Netlify Function: serves every /api/* request using the shared handler.
// Set API keys in Netlify → Site configuration → Environment variables (see .env.example).
import { handle } from '../../server/handlers.mjs';

// hosted: true tells the API it is serving the public site, so it never shows
// sample flights in place of real prices (see TFL_ALLOW_DEMO in .env.example).
export default async (request, context) => handle(request, { ip: (context && context.ip) || 'unknown', hosted: true });

export const config = { path: '/api/*' };
