import { createServerClient } from '@supabase/ssr';
import { type Handle, redirect } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { env as publicEnv } from '$env/dynamic/public';
import { dev } from '$app/environment';
import { contentOrigins, isContentHost, isHtmlHost } from '$lib/content-origin';
import { loadCardSource } from '$lib/server/card-source';
import { stripFrontmatter } from '$lib/book-frontmatter';
import { cardStyles, renderCardHtml } from '$lib/card-html';
import { isVerifyDocument } from '$lib/signature/contract';
import { calcUrls, evaluateCalcs, replaceConfirmedCalcs } from '$lib/signature/calc';
import { calcSourceTables } from '$lib/server/calc-source';

// A Card loaded with <script src>, import or <link rel="stylesheet"> is served as its source, as JavaScript or CSS,
// without its YAML front matter (slug, title, is_public... stay usable on such a Card).
// The browser says how it loads a URL in Sec-Fetch-Dest; opened as a page, a Card is shown as before.
// htmx (HX-Request) gets the Card body as an HTML fragment; hx-boost and history restore want the whole page, as before.
const CARD_PATH = /^\/hypercard\/([^/]+)\/?$/;
const CARD_SOURCE_TYPES: Record<string, string> = {
    script: 'text/javascript; charset=utf-8',
    style: 'text/css; charset=utf-8'
};
// The same Card URL answers with a page, its source or a fragment, so caches keep them apart
const CARD_VARY = 'Sec-Fetch-Dest, HX-Request, HX-Boosted, HX-History-Restore-Request';

function cardSourceKind(request: Request): 'script' | 'style' | 'fragment' | null {
    const dest = request.headers.get('sec-fetch-dest') || '';
    if (dest === 'script' || dest === 'style') return dest;
    const htmx = request.headers.get('hx-request') === 'true';
    if (htmx && request.headers.get('hx-boosted') !== 'true' && request.headers.get('hx-history-restore-request') !== 'true') return 'fragment';
    return null;
}

/** An htmx fragment: the Card body as its own page shows it, with its <style> blocks; its scripts run when htmx swaps it in */
async function cardFragment(markdown: string, id: string, event: Parameters<Handle>[0]['event']): Promise<string | null> {
    // Fields and signatures work with the Card viewer only
    if (isVerifyDocument(markdown)) return null;
    const styles = cardStyles(markdown);
    // A confirmed calc ({{MarkdownAIcalcConfirm:…}}) is not a field: its result is shown here too, with the documents its XLOOKUPs read
    const urls = calcUrls(markdown);
    const tables = new Map(await Promise.all(urls.map(async (u) => [u, await calcSourceTables(u, id, event.url, event.locals.supabase, event.fetch)] as const)));
    const results = evaluateCalcs(markdown, (u, t) => tables.get(u)?.[t - 1] ?? null);
    return (styles ? `<style>\n${styles}</style>\n` : '') + renderCardHtml(replaceConfirmedCalcs(markdown, results));
}

async function cardSourceResponse(event: Parameters<Handle>[0]['event']): Promise<Response | null> {
    const match = CARD_PATH.exec(event.url.pathname);
    const kind = cardSourceKind(event.request);
    if (!match || !kind || (event.request.method !== 'GET' && event.request.method !== 'HEAD')) return null;
    let id: string;
    try {
        id = decodeURIComponent(match[1]);
    } catch {
        return null;
    }
    const plain = (status: number, text: string) =>
        new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', Vary: CARD_VARY } });
    let source;
    try {
        source = await loadCardSource(id, event.url, event.locals.supabase, event.fetch);
    } catch {
        // Not found or not allowed: the same 404 a script, stylesheet or fragment gets anywhere else
        return plain(404, 'Not found.');
    }
    const { markdownContent, row } = source;
    let body: string;
    let contentType: string;
    if (kind === 'fragment') {
        const fragment = await cardFragment(markdownContent, id, event);
        if (fragment === null) return plain(422, 'This document has fields or signatures. Open it as a Card instead.');
        body = fragment;
        contentType = 'text/html; charset=utf-8';
    } else {
        body = stripFrontmatter(markdownContent);
        contentType = CARD_SOURCE_TYPES[kind];
    }
    const isPublic = !row || (row.is_public && !event.url.searchParams.has('paperobo_share'));
    return new Response(event.request.method === 'HEAD' ? null : body, {
        headers: {
            'Content-Type': contentType,
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': isPublic ? 'no-cache' : 'private, no-store',
            Vary: CARD_VARY,
            ...(isPublic ? {} : { 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' })
        }
    });
}

// Paths the markdown (content) domain serves: the viewers, the signing endpoint of a card, and the static files they read.
// The Verify API is anonymous and reads no cookies, so a card there can call it. So is the HyperBook DB API (the owner's card or an API key),
// and the tables an XLOOKUP reads in another document (read there with no one signed in).
const MARKDOWN_PATHS = /^\/(hypercard|hyperbook)\/[^/]+\/?$|^\/hypercard\/[^/]+\/sign\/?$|^\/hyperbook\/[^/]+\/db\/?$|^\/(samples|books|js)\/|^\/api\/verify\/check\/?$|^\/api\/calc\/source\/?$|^\/published\//;
// Paths the html domain serves: the exported files, the static files and the anonymous APIs they may call.
// A Card loaded there as a script, stylesheet or fragment is served too; a Card or Book opened as a page is not.
const HTML_PATHS = /^\/published\/|^\/hyperbook\/[^/]+\/db\/?$|^\/(samples|books|js|css)\/|^\/api\/verify\/check\/?$|^\/api\/calc\/source\/?$/;

export const handle: Handle = async ({ event, resolve }) => {
    // The content domains never sign anyone in: no session cookies are read or written there.
    const contentHost = isContentHost(event.url.hostname, dev);
    const served = isHtmlHost(event.url.hostname, dev)
        ? HTML_PATHS.test(event.url.pathname) || (CARD_PATH.test(event.url.pathname) && cardSourceKind(event.request) !== null)
        : MARKDOWN_PATHS.test(event.url.pathname) || event.url.pathname === '/paperobo/cover';
    if (contentHost && !served) {
        if (event.url.pathname.startsWith('/api/')) return new Response(JSON.stringify({ error: 'Not found.' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
        throw redirect(302, `${contentOrigins(event.url, dev).www}${event.url.pathname}${event.url.search}#`);
    }
    event.locals.supabase = createServerClient(
        publicEnv.PUBLIC_SUPABASE_URL || env.PUBLIC_SUPABASE_URL || '',
        publicEnv.PUBLIC_SUPABASE_ANON_KEY || env.PUBLIC_SUPABASE_ANON_KEY || '',
        {
            cookies: contentHost ? { getAll: () => [], setAll() {} } : {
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
                       !pathname.startsWith('/api/calc/source') &&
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
    if (CARD_PATH.test(pathname)) {
        try {
            response.headers.append('Vary', CARD_VARY);
        } catch {
            // Immutable headers (a response passed through as it is): leave them
        }
    }
    return response;
};
