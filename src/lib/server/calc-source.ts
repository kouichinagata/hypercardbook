// The tables an XLOOKUP reads in another Card or Book: XLOOKUP(A2,"URL",1,A2:A100,C2:C100) (see formula.ts).
// Who may read a document's tables:
//   1. whoever may open it: the viewer's own access, as the Card and Book viewers read it (RLS, link sharing, samples);
//   2. otherwise, a document the viewer may open (the one with the formula) whose owner also owns the document at the URL:
//      then only the ranges its saved formulas read there are given, so a document someone opens never shows more of the
//      owner's private documents than its own formulas read. A copy (a template's DB, a contract) belongs to whoever it
//      was made for, so it reads only what that person may open.
import type { SupabaseClient } from '@supabase/supabase-js';
import { dev } from '$app/environment';
import { loadCardSource } from '$lib/server/card-source';
import { adminClient } from '$lib/server/signatures';
import { documentGrids, fieldView } from '$lib/hyperbook-db';
import { scanCalcMarkers } from '$lib/signature/fields';
import { remoteLookups, type CalcValue } from '$lib/signature/formula';

const DOC_PATH = /^\/(?:hypercard|hyperbook)\/([^/]+)\/?$/;
const HOSTS = new Set(['hypercardbook.org', 'www.hypercardbook.org', 'markdown.hypercardbook.org']);
// In development the www and markdown domains are localhost and markdown.localhost (see content-origin.ts)
const DEV_HOSTS = new Set(['localhost', 'markdown.localhost']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The id (UUID or slug) of a Card or Book URL of this site (/hypercard/… or /hyperbook/…, here or on hypercardbook.org), or null */
export function calcDocumentId(text: string, here: URL): string | null {
    let url: URL;
    try {
        url = new URL(text, here);
    } catch {
        return null;
    }
    if (url.host !== here.host && !HOSTS.has(url.hostname) && !(dev && DEV_HOSTS.has(url.hostname))) return null;
    const m = DOC_PATH.exec(url.pathname);
    if (!m) return null;
    try {
        return decodeURIComponent(m[1]);
    } catch {
        return null;
    }
}

/**
 * The tables of the document at `urlText` for a formula in document `sourceId`, or null when it cannot be read.
 * `here` is the request's URL (its `paperobo_share` ticket opens the source document, as in the viewer).
 */
export async function calcSourceTables(
    urlText: string,
    sourceId: string,
    here: URL,
    supabase: SupabaseClient,
    fetch: typeof globalThis.fetch
): Promise<CalcValue[][][] | null> {
    const targetId = calcDocumentId(urlText, here);
    if (!targetId) return null;
    const bare = new URL('/', here);
    try {
        const target = await loadCardSource(targetId, bare, supabase, fetch);
        return documentGrids(target.markdownContent || '');
    } catch {
        // Not open to the viewer: maybe the owner's own document, read by the owner's document the viewer has open
    }
    if (!sourceId) return null;
    let source;
    try {
        const sourceUrl = new URL('/', here);
        const share = here.searchParams.get('paperobo_share');
        if (share) sourceUrl.searchParams.set('paperobo_share', share);
        source = await loadCardSource(sourceId, sourceUrl, supabase, fetch);
    } catch {
        return null;
    }
    if (!source.row || !source.ownerId || source.ownerId === 'global') return null;
    const query = adminClient().from('books').select('markdown_content').eq('user_id', source.ownerId);
    const { data } = await (UUID.test(targetId) ? query.eq('id', targetId) : query.eq('slug', targetId)).limit(1).maybeSingle();
    if (!data) return null;
    // Only the ranges the source's saved formulas read at this URL (a template DB's pages hold page 1's formulas)
    const allowed = new Map<number, { c1: number; r1: number; c2: number; r2: number }[]>();
    for (const c of scanCalcMarkers(fieldView(source.markdownContent || ''))) {
        for (const r of remoteLookups(c.formula)) {
            if (r.url !== urlText || r.table === null) continue;
            allowed.set(r.table, [...(allowed.get(r.table) ?? []), ...r.ranges]);
        }
    }
    if (!allowed.size) return null;
    return documentGrids(data.markdown_content || '').map((rows, t) => {
        const ranges = allowed.get(t + 1) ?? [];
        return rows.map((cells, r) => cells.map((v, c) => (ranges.some((g) => c >= g.c1 && c <= g.c2 && r + 1 >= g.r1 && r + 1 <= g.r2) ? v : null)));
    });
}
