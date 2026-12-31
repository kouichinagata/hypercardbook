import { loadCardSource } from '$lib/server/card-source';
import { isCardMarkdown, isMiniApp } from '$lib/play-mode';
import { dev } from '$app/environment';
import { servedOnMarkdown, viewerRedirect } from '$lib/content-origin';
import { parseBookFrontmatter } from '$lib/book-frontmatter';
import { isContract, isTemplate } from '$lib/signature/contract';
import { createContract } from '$lib/server/contracts';
import { adminClient } from '$lib/server/signatures';
import { effectivePlanFromUser, isPaidPlan } from '$lib/plan';
import { isBookUuid } from '$lib/unlisted-mini-app';
import type { PageServerLoad } from './$types';
import { redirect } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { hyperAiShellForPage } from '$lib/server/hyperaishell';

export const load: PageServerLoad = async ({ params, locals, url, fetch, setHeaders }) => {
    const { id } = params;
    const supabase = locals.supabase;
    const booksParam = url.searchParams.get('books');
    const titleParam = url.searchParams.get('title');
    const logoParam = url.searchParams.get('logo');
    const fromParam = url.searchParams.get('from');

    const shareToken = url.searchParams.get('paperobo_share');
    if (shareToken) setHeaders({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
    const { markdownContent, ownerId, row } = await loadCardSource(id, url, supabase, fetch);

        // Check if markdown is actually a "Book" instead of a "Card" (/hyperbook picks the domain itself)
        const isCard = isCardMarkdown(markdownContent) || (!markdownContent.includes('play_mode: book') && !/Page\s*\d+:/i.test(markdownContent) && !/(?:^|\n)\s*\*\*\*\s*(?:\n|$)/.test(markdownContent));
        if (!isCard) {
            const redirectParams = new URLSearchParams(url.searchParams);
            throw redirect(302, `/hyperbook/${id}?${redirectParams.toString()}`);
        }

        // The owner opening their own template here (not in the workspace) gets a contract (Standard or above); a contract with variables left is opened as it is.
        // Before the domain redirect: the markdown domain has no session, so a link-shared template opened by its UUID would never be copied there.
        const ownerUserId = locals.session?.user.id;
        if (row && !shareToken && ownerUserId && row.user_id === ownerUserId && isTemplate(markdownContent) && isPaidPlan(effectivePlanFromUser(locals.session?.user))) {
            const contractId = await createContract(adminClient(), ownerUserId, row.id);
            if (contractId) throw redirect(302, `/hypercard/${contractId}${url.search}`);
        }

        // Public content created from the cutover (and the standard MiniApps) is served from the markdown domain
        // A link-shared document is not for search engines, caches or referrers
        if ((row?.link_access || isContract(markdownContent)) && !row?.is_public) setHeaders({ 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'private, no-store' });
        const target = viewerRedirect(url, shareToken ? true : row ? servedOnMarkdown(row, undefined, isBookUuid(id)) : false, dev);
        if (target) throw redirect(302, target);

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
        // The author's HyperAIShell server and a ticket for it, when the Card calls an hsh command (/run/)
        const hyperAiShell = markdownContent.includes('/run/') ? await hyperAiShellForPage(adminClient, ownerId, row?.id ?? id, env.SECRET_DB_KEY).catch(() => null) : null;
        return {
            markdown: markdownContent,
            id,
            backUrl,
            isEmbed,
            // A system Card (a file, not in the books table) has nowhere to save: its fields work on screen only
            isSystem: !row,
            // Only MiniApps get the PapeRobo Ask API (paperobo.ask)
            isMiniApp: isMiniApp(parseBookFrontmatter(markdownContent).playMode),
            currentUserId: ownerId,
            // Sent back with signatures so the signer is known (see ticketViewer in sign/+server.ts)
            shareTicket: shareToken || '',
            hyperAiShell
        };
};
