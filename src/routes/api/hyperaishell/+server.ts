import { json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import type { RequestHandler } from './$types';
import { adminClient } from '$lib/server/signatures';
import { normalizeServerUrl, sealSettings } from '$lib/server/hyperaishell';

const reply = (body: object, status = 200) => json(body, { status, headers: { 'Cache-Control': 'no-store' } });

// The signed-in user's HyperAIShell API settings (Settings > API Key). The key is never returned.
// GET: { url } (null when not set). POST { url, key }: save. DELETE: remove.
export const GET: RequestHandler = async ({ locals }) => {
    if (!locals.session) return reply({ error: 'Please log in.' }, 401);
    const { data, error } = await adminClient().auth.admin.getUserById(locals.session.user.id);
    if (error || !data.user) return reply({ error: 'Could not read the settings.' }, 500);
    const stored = data.user.app_metadata?.hyperaishell;
    return reply({ url: typeof stored?.url === 'string' ? stored.url : null });
};

export const POST: RequestHandler = async ({ request, locals, url }) => {
    if (request.headers.get('origin') !== url.origin) return reply({ error: 'Forbidden.' }, 403);
    if (!locals.session) return reply({ error: 'Please log in.' }, 401);
    const secret = env.SECRET_DB_KEY;
    if (!secret) return reply({ error: 'Secret storage is not configured.' }, 503);
    const body = await request.json().catch(() => ({}));
    const serverUrl = normalizeServerUrl(body.url);
    if (!serverUrl) return reply({ error: 'Enter the server URL starting with https://.' }, 400);
    if (typeof body.key !== 'string' || !body.key.trim() || body.key.length > 500) return reply({ error: 'Enter the API key.' }, 400);
    const userId = locals.session.user.id;
    const { error } = await adminClient().auth.admin.updateUserById(userId, {
        app_metadata: { hyperaishell: sealSettings(userId, serverUrl, body.key.trim(), secret) }
    });
    if (error) return reply({ error: 'Could not save the settings.' }, 500);
    return reply({ url: serverUrl });
};

export const DELETE: RequestHandler = async ({ request, locals, url }) => {
    if (request.headers.get('origin') !== url.origin) return reply({ error: 'Forbidden.' }, 403);
    if (!locals.session) return reply({ error: 'Please log in.' }, 401);
    const { error } = await adminClient().auth.admin.updateUserById(locals.session.user.id, { app_metadata: { hyperaishell: null } });
    if (error) return reply({ error: 'Could not remove the settings.' }, 500);
    return reply({ url: null });
};
