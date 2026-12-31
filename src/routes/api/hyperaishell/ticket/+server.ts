import { json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import type { RequestHandler } from './$types';
import { adminClient } from '$lib/server/signatures';
import { hyperAiShellForPage } from '$lib/server/hyperaishell';

// A ticket for the signed-in author's own HyperAIShell server, for the editor preview. It is made exactly as for a
// saved Card page (hypercard/hyperbook +page.server.ts), so what works in the preview works for others too.
// { url, ticket }, or { url: null } when the author has no settings.
export const GET: RequestHandler = async ({ locals }) => {
    const headers = { 'Cache-Control': 'no-store' };
    if (!locals.session) return json({ error: 'Please log in.' }, { status: 401, headers });
    const page = await hyperAiShellForPage(adminClient, locals.session.user.id, 'preview', env.SECRET_DB_KEY).catch(() => null);
    return json(page ?? { url: null }, { headers });
};
