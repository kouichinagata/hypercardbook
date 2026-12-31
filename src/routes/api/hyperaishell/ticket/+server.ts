import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { previewHyperAiShell } from '$lib/server/hyperaishell-preview';

// The editor preview asks again here after the author saves or removes the HyperAIShell API settings
// (the pages first get it with their data). { url, ticket }, or { url: null } when there are no settings.
export const GET: RequestHandler = async ({ locals }) => {
    const headers = { 'Cache-Control': 'no-store' };
    if (!locals.session) return json({ error: 'Please log in.' }, { status: 401, headers });
    return json((await previewHyperAiShell(locals.session.user.id)) ?? { url: null }, { headers });
};
