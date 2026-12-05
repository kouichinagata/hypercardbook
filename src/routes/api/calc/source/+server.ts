import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createRateLimiter } from '$lib/server/rate-limit';
import { calcSourceTables } from '$lib/server/calc-source';

// The tables an XLOOKUP reads in another Card or Book (see calc-source.ts for who may read what).
//   GET ?url=<the URL written in the formula>&from=<the id of the document with the formula>[&paperobo_share=<ticket>]
//   → { tables: [[[cell, …], …], …] }, or 404 { error } when the document cannot be read (the formula shows #REF!).
// Served on the markdown domain too, where no one is signed in.
const limiter = createRateLimiter(120, 60_000);
const NO_STORE = { 'Cache-Control': 'private, no-store' };

export const GET: RequestHandler = async ({ url, locals, fetch, getClientAddress }) => {
    const limit = limiter.take(`ip:${getClientAddress()}`);
    if (!limit.allowed) return json({ error: 'Too many requests. Please wait and try again.' }, { status: 429, headers: { ...NO_STORE, 'Retry-After': String(limit.retryAfter) } });
    const target = url.searchParams.get('url') || '';
    const from = url.searchParams.get('from') || '';
    if (!target || target.length > 2000 || from.length > 200) return json({ error: 'Give the URL of a Card or Book.' }, { status: 400, headers: NO_STORE });
    const tables = await calcSourceTables(target, from, url, locals.supabase, fetch);
    if (!tables) return json({ error: 'This Card or Book cannot be read.' }, { status: 404, headers: NO_STORE });
    return json({ tables }, { headers: NO_STORE });
};
