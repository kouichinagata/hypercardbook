import { sharedDocument } from '$lib/server/paperoboDocuments';
import { isCardMarkdown } from '$lib/play-mode';
import { dev } from '$app/environment';
import { servedOnMarkdown, viewerRedirect, type ContentRow } from '$lib/content-origin';
import { contractBook, linkSharedBooks } from '$lib/server/link-access';
import { isBookUuid } from '$lib/unlisted-mini-app';
import { isContract, isTemplate } from '$lib/signature/contract';
import { createContract } from '$lib/server/contracts';
import { adminClient } from '$lib/server/signatures';
import { effectivePlanFromUser, isPaidPlan } from '$lib/plan';
import type { PageServerLoad } from './$types';
import { error, redirect } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { hyperAiShellForPage } from '$lib/server/hyperaishell';
import fs from 'fs';
import path from 'path';

export const load: PageServerLoad = async ({ params, locals, url, fetch, setHeaders }) => {
    const { id } = params;
    const supabase = locals.supabase;
    const booksParam = url.searchParams.get('books');
    const titleParam = url.searchParams.get('title');
    const logoParam = url.searchParams.get('logo');
    const fromParam = url.searchParams.get('from');
    const pageParam = Number(url.searchParams.get('page'));
    const callParam = url.searchParams.get('call');

    let markdownContent = '';
    let ownerId = 'global';
    // The DB row, when the content came from the books table (samples and static books stay on www)
    let row: ContentRow | null = null;

    // Check if the book ID matches a file in the 'samples' directory (sample books)
    const shareToken = url.searchParams.get('paperobo_share');
    if (shareToken) setHeaders({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
    // Samples have names, never UUIDs: a UUID goes straight to the books table (no 404 for /samples/<uuid>.md)
    const sampleFilename = id.endsWith('.md') ? id : `${id}.md`;
    const res = isBookUuid(id) ? null : await fetch(`/samples/${sampleFilename}`);
    
    if (shareToken) {
        const shared = await sharedDocument(shareToken, 'preview', id);
        markdownContent = shared.markdown_content;
        ownerId = shared.user_id;
        row = shared;
    } else if (res?.ok) {
        try {
            markdownContent = await res.text();
        } catch (err) {
            console.error(`Failed to read fetched sample file ${sampleFilename}:`, err);
            throw error(500, { message: 'Failed to read sample file' });
        }
    } else if (booksParam) {
        // 1. If books parameter is specified in the URL, load directly from filesystem, bypass DB
        const booksDir = path.resolve('static/books');
        const filename = id.endsWith('.md') ? id : `${id}.md`;
        const filePath = path.join(booksDir, filename);

        if (fs.existsSync(filePath)) {
            try {
                markdownContent = fs.readFileSync(filePath, 'utf-8');
            } catch (err) {
                console.error(`Failed to read file ${filename}:`, err);
                throw error(500, { message: 'Failed to read book file' });
            }
        } else {
            // Fallback to database lookup if filesystem file does not exist
            const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
            const query = supabase.from('books').select('id, markdown_content, user_id, created_at, is_public');
            if (isUuid) {
                query.eq('id', id);
            } else {
                query.eq('slug', id);
            }

            const { data, error: dbError } = await query.single();

            if (dbError || !data) {
                console.error(`Book not found in DB or file for "${id}":`, dbError);
                throw error(404, { message: 'Book file not found' });
            }
            markdownContent = data.markdown_content;
            ownerId = data.user_id || 'global';
            row = data;
        }
    } else {
        // 2. Otherwise, query Supabase database as usual
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
        const query = supabase.from('books').select('id, markdown_content, user_id, created_at, is_public, link_access');
        if (isUuid) {
            query.eq('id', id);
        } else {
            query.eq('slug', id);
        }

        let { data, error: dbError } = await query.single();
        // RLS hides a link-shared document from everyone but its owner: read it by UUID with the server key
        if (!data && isUuid) data = (await linkSharedBooks([id], 'id, markdown_content, user_id, created_at, is_public, link_access'))[0] ?? null;
        if (!data && isUuid) data = await contractBook(id, 'id, user_id, created_at, is_public, link_access');

        if (!data) {
            console.error(`Book not found in DB for ID/slug "${id}":`, dbError);
            throw error(404, { message: 'Book not found' });
        }
        markdownContent = data.markdown_content;
        ownerId = data.user_id || 'global';
        row = data;
    }

        // The owner opening their own template here (not in the workspace) gets a contract (Standard or above), as with a card.
        // Before the domain redirect: the markdown domain has no session. A card goes to /hypercard, which does the same.
        const isCardContent = isCardMarkdown(markdownContent) || (!markdownContent.includes('play_mode: book') && !/Page\s*\d+:/i.test(markdownContent) && !/(?:^|\n)\s*\*\*\*\s*(?:\n|$)/.test(markdownContent));
        const ownerUserId = locals.session?.user.id;
        if (!isCardContent && row && !shareToken && ownerUserId && (row as ContentRow & { user_id?: string }).user_id === ownerUserId && isTemplate(markdownContent) && isPaidPlan(effectivePlanFromUser(locals.session?.user))) {
            const contractId = await createContract(adminClient(), ownerUserId, row.id);
            if (contractId) throw redirect(302, `/hyperbook/${contractId}${url.search}`);
        }

        // Public content created from the cutover (and the standard MiniApps) is served from the markdown domain
        // A link-shared document is not for search engines, caches or referrers
        if ((row?.link_access || isContract(markdownContent)) && !row?.is_public) setHeaders({ 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'private, no-store' });
        const target = viewerRedirect(url, shareToken ? true : row ? servedOnMarkdown(row, undefined, isBookUuid(id)) : false, dev);
        if (target) throw redirect(302, target);

        // Check if markdown is actually a "Card" instead of a "Book"
        const isCard = isCardMarkdown(markdownContent) || (!markdownContent.includes('play_mode: book') && !/Page\s*\d+:/i.test(markdownContent) && !/(?:^|\n)\s*\*\*\*\s*(?:\n|$)/.test(markdownContent));
        if (isCard) {
            const redirectParams = new URLSearchParams(url.searchParams);
            throw redirect(302, `/hypercard/${id}?${redirectParams.toString()}`);
        }

        // Compute back URL with query parameters
        let backUrl = '/';
        if (fromParam === 'hyperbookshelf') {
            const backParams = new URLSearchParams();
            if (booksParam) backParams.set('books', booksParam);
            if (titleParam) backParams.set('title', titleParam);
            if (logoParam) backParams.set('logo', logoParam);
            const queryStr = backParams.toString();
            backUrl = queryStr ? `/hyperbookshelf?${queryStr}` : '/hyperbookshelf';
        }

        const isEmbed = url.searchParams.get('embed') === 'true';
        // The author's HyperAIShell server and a ticket for it, when the Book calls an hsh command (/run/)
        const hyperAiShell = markdownContent.includes('/run/') ? await hyperAiShellForPage(adminClient, ownerId, row?.id ?? id, env.SECRET_DB_KEY).catch(() => null) : null;
        const initialPageIndex = callParam
            ? initialSpreadIndexForCall(markdownContent, callParam)
            : Number.isInteger(pageParam) && pageParam > 0 ? pageParam - 1 : -1;

        return {
            markdown: markdownContent,
            id,
            backUrl,
            isEmbed,
            currentUserId: ownerId,
            initialPageIndex,
            // Sent back with signatures so the signer is known (see ticketViewer in hypercard/[id]/sign/+server.ts)
            shareTicket: shareToken || '',
            hyperAiShell
        };
};

function initialSpreadIndexForCall(markdown: string, callId: string) {
    const marker = `<!-- paperobo_call_id: ${callId} -->`;
    const pageIndex = splitMarkdownPages(markdown).findIndex((page) => page.includes(marker));
    return pageIndex >= 0 ? Math.floor(pageIndex / 2) : -1;
}

function splitMarkdownPages(markdown: string) {
    const body = markdown.replace(/^---\s*([\s\S]*?)\s*---/, '').trim();
    return body
        .split(/(?:Page\s*\d+:|(?:^|\n)\s*\*\*\*\s*(?:\n|$))/i)
        .map((page) => page.trim())
        .filter(Boolean);
}
