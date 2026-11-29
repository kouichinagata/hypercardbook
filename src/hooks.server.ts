import { createServerClient } from '@supabase/ssr';
import { type Handle, redirect } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { env as publicEnv } from '$env/dynamic/public';
import { dev } from '$app/environment';
import { contentOrigins, isMarkdownHost } from '$lib/content-origin';

// Paths the markdown (content) domain serves: the viewers, the signing endpoint of a card, and the static files they read.
// The Verify API is anonymous and reads no cookies, so a card there can call it. So is the HyperBook DB API (the owner's card or an API key).
const MARKDOWN_PATHS = /^\/(hypercard|hyperbook)\/[^/]+\/?$|^\/hypercard\/[^/]+\/sign\/?$|^\/hyperbook\/[^/]+\/db\/?$|^\/(samples|books|js)\/|^\/api\/verify\/check\/?$/;

export const handle: Handle = async ({ event, resolve }) => {
    // The content domain never signs anyone in: no session cookies are read or written there.
    const markdownHost = isMarkdownHost(event.url.hostname, dev);
    if (markdownHost && !MARKDOWN_PATHS.test(event.url.pathname) && event.url.pathname !== '/paperobo/cover') {
        if (event.url.pathname.startsWith('/api/')) return new Response(JSON.stringify({ error: 'Not found.' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
        throw redirect(302, `${contentOrigins(event.url, dev).www}${event.url.pathname}${event.url.search}#`);
    }
    event.locals.supabase = createServerClient(
        publicEnv.PUBLIC_SUPABASE_URL || env.PUBLIC_SUPABASE_URL || '',
        publicEnv.PUBLIC_SUPABASE_ANON_KEY || env.PUBLIC_SUPABASE_ANON_KEY || '',
        {
            cookies: markdownHost ? { getAll: () => [], setAll() {} } : {
                getAll() {
                    return event.cookies.getAll();
                },
                setAll(cookiesToSet) {
                    cookiesToSet.forEach(({ name, value, options }) => {
                        event.cookies.set(name, value, { ...options, path: '/' });
                    });
                }
            }
        }
    );

    event.locals.safeGetSession = async () => {
        const {
            data: { session }
        } = await event.locals.supabase.auth.getSession();
        if (!session) {
            return { session: null, user: null };
        }

        const {
            data: { user },
            error
        } = await event.locals.supabase.auth.getUser();
        if (error || !user) {
            return { session: null, user: null };
        }

        // Hand out the user getUser() verified, not the one read from the cookie, so every session.user is trustworthy.
        return { session: { ...session, user }, user };
    };

    const { session, user } = await event.locals.safeGetSession();
    event.locals.session = session;
    event.locals.user = user;

    const pathname = event.url.pathname;
    const isProtectedRoute = pathname.startsWith('/workspace');
    const isApiRoute = pathname.startsWith('/api/') &&
                       !pathname.startsWith('/api/public-books') &&
                       !pathname.startsWith('/api/paperobo/published-notification') &&
                       !pathname.startsWith('/api/paperobo/call-history') &&
                       !pathname.startsWith('/api/paperobo/mini-app') &&
                       pathname !== '/api/paperobo/documents' &&
                       !pathname.startsWith('/api/biography') &&
                       !pathname.startsWith('/api/verify/check') &&
                       !pathname.startsWith('/api/hypertv/scenario');

    if ((isProtectedRoute || isApiRoute) && !session) {
        if (isApiRoute) {
            return new Response(JSON.stringify({ error: 'Unauthorized. Please login first.' }), {
                status: 401,
                headers: { 'Content-Type': 'application/json' }
            });
        }
        throw redirect(303, '/login');
    }

    if (pathname === '/login' && session) {
        throw redirect(303, '/');
    }

    return resolve(event, {
        filterSerializedResponseHeaders(name) {
            return name === 'content-range' || name === 'x-supabase-api-version';
        }
    });
};
