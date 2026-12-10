import { loadPublicBooks, matchesPublicBookType } from '$lib/server/publicBooks';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url, locals }) => {
    try {
        const offset = Math.max(0, Number.parseInt(url.searchParams.get('offset') || '0', 10) || 0);
        const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '100', 10) || 100));
        const type = url.searchParams.get('type') || 'all';
        const ddc = (url.searchParams.get('ddc') || '').trim();
        const titleKeyword = normalizeSearchText(url.searchParams.get('title') || '');
        const authorKeyword = normalizeSearchText(url.searchParams.get('author') || '');
        const matchingBooks = (await loadPublicBooks(locals.supabase))
            .filter((book) => matchesPublicBookType(book, type))
            .filter((book) => !ddc || book.ddcCode.startsWith(ddc))
            .filter((book) => !titleKeyword || normalizeSearchText(book.title).includes(titleKeyword))
            .filter((book) => !authorKeyword || normalizeSearchText(book.author).includes(authorKeyword));
        const books = matchingBooks.slice(offset, offset + limit);

        return json({
            books,
            hasMore: offset + books.length < matchingBooks.length,
            total: matchingBooks.length
        });
    } catch (err: any) {
        console.error('Public books API error:', err);
        return json({ error: err.message || 'Failed to load public books.' }, { status: 500 });
    }
};

function normalizeSearchText(value: unknown) {
    return String(value || '').normalize('NFKC').toLocaleLowerCase();
}
