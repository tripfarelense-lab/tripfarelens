// Netlify Function: serves every /api/* request using the shared handler.
// Set API keys in Netlify → Site configuration → Environment variables (see .env.example).
import { handle } from '../../server/handlers.mjs';

export default async (request, context) => handle(request, { ip: (context && context.ip) || 'unknown' });

export const config = { path: '/api/*' };
