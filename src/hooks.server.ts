import { createServerClient } from '@supabase/ssr';
import { type Handle, redirect } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { env as publicEnv } from '$env/dynamic/public';
import { dev } from '$app/environment';
import { contentOrigins, isMarkdownHost } from '$lib/content-origin';
import { loadCardSource } from '$lib/server/card-source';
import { stripFrontmatter } from '$lib/book-frontmatter';

// A Card loaded with <script src>, import or <link rel="stylesheet"> is served as its source, as JavaScript or CSS,
// without its YAML front matter (slug, title, is_public... stay usable on such a Card).
// The browser says how it loads a URL in Sec-Fetch-Dest; opened as a page, a Card is shown as before.
const CARD_PATH = /^\/hypercard\/([^/]+)\/?$/;
const CARD_SOURCE_TYPES: Record<string, string> = {
    script: 'text/javascript; charset=utf-8',
    style: 'text/css; charset=utf-8'
};

async function cardSourceResponse(event: Parameters<Handle>[0]['event']): Promise<Response | null> {
    const match = CARD_PATH.exec(event.url.pathname);
    const contentType = CARD_SOURCE_TYPES[event.request.headers.get('sec-fetch-dest') || ''];
    if (!match || !contentType || (event.request.method !== 'GET' && event.request.method !== 'HEAD')) return null;
    let id: string;
    try {
        id = decodeURIComponent(match[1]);
    } catch {
        return null;
    }
    try {
        const { markdownContent, row } = await loadCardSource(id, event.url, event.locals.supabase, event.fetch);
        const isPublic = !row || (row.is_public && !event.url.searchParams.has('paperobo_share'));
        return new Response(event.request.method === 'HEAD' ? null : stripFrontmatter(markdownContent), {
            headers: {
                'Content-Type': contentType,
                'X-Content-Type-Options': 'nosniff',
                'Cache-Control': isPublic ? 'no-cache' : 'private, no-store',
                Vary: 'Sec-Fetch-Dest',
                ...(isPublic ? {} : { 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' })
            }
        });
    } catch {
        // Not found or not allowed: the same 404 a script or stylesheet gets anywhere else
        return new Response('Not found.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', Vary: 'Sec-Fetch-Dest' } });
    }
}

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

    const cardSource = await cardSourceResponse(event);
    if (cardSource) return cardSource;

    const response = await resolve(event, {
        filterSerializedResponseHeaders(name) {
            return name === 'content-range' || name === 'x-supabase-api-version';
        }
    });
    // The same Card URL answers with a page or with its source, so caches keep them apart
    if (CARD_PATH.test(pathname)) {
        try {
            response.headers.append('Vary', 'Sec-Fetch-Dest');
        } catch {
            // Immutable headers (a response passed through as it is): leave them
        }
    }
    return response;
};
