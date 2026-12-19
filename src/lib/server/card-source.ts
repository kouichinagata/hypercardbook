import type { SupabaseClient } from '@supabase/supabase-js';
import { error } from '@sveltejs/kit';
import fs from 'fs';
import path from 'path';
import type { ContentRow } from '$lib/content-origin';
import { sharedDocument } from '$lib/server/paperoboDocuments';
import { contractBook, linkSharedBooks } from '$lib/server/link-access';

export type CardSource = {
    markdownContent: string;
    ownerId: string;
    // The DB row, when the content came from the books table (samples and static books stay on www)
    row: (ContentRow & { user_id?: string | null }) | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The source of /hypercard/{id}, read with the caller's access: a sample, a PapeRobo share ticket,
 * a static book (?books=), or the books table (RLS, plus link-shared documents by UUID).
 * Used by the Card viewer and by hooks.server.ts, which serves a Card loaded as a script or stylesheet.
 */
export async function loadCardSource(
    id: string,
    url: URL,
    supabase: SupabaseClient,
    fetch: typeof globalThis.fetch
): Promise<CardSource> {
    const booksParam = url.searchParams.get('books');
    const shareToken = url.searchParams.get('paperobo_share');

    // Check if the book ID matches a file in the 'samples' directory (sample books).
    // Samples have names, never UUIDs: a UUID goes straight to the books table (no 404 for /samples/<uuid>.md)
    const sampleFilename = id.endsWith('.md') ? id : `${id}.md`;
    const res = UUID.test(id) ? null : await fetch(`/samples/${sampleFilename}`);

    if (shareToken) {
        const shared = await sharedDocument(shareToken, 'preview', id);
        return { markdownContent: shared.markdown_content, ownerId: shared.user_id, row: shared };
    }
    if (res?.ok) {
        try {
            return { markdownContent: await res.text(), ownerId: 'global', row: null };
        } catch (err) {
            console.error(`Failed to read fetched sample file ${sampleFilename}:`, err);
            throw error(500, { message: 'Failed to read sample file' });
        }
    }
    if (booksParam) {
        // 1. If books parameter is specified in the URL, load directly from filesystem, bypass DB
        const booksDir = path.resolve('static/books');
        const filename = id.endsWith('.md') ? id : `${id}.md`;
        const filePath = path.join(booksDir, filename);

        if (fs.existsSync(filePath)) {
            try {
                return { markdownContent: fs.readFileSync(filePath, 'utf-8'), ownerId: 'global', row: null };
            } catch (err) {
                console.error(`Failed to read file ${filename}:`, err);
                throw error(500, { message: 'Failed to read book file' });
            }
        }
        // Fallback to database lookup if filesystem file does not exist
        const query = supabase.from('books').select('id, markdown_content, user_id, created_at, is_public');
        if (UUID.test(id)) {
            query.eq('id', id);
        } else {
            query.eq('slug', id);
        }

        const { data, error: dbError } = await query.single();

        if (dbError || !data) {
            console.error(`Book not found in DB or file for "${id}":`, dbError);
            throw error(404, { message: 'Book file not found' });
        }
        return { markdownContent: data.markdown_content, ownerId: data.user_id || 'global', row: data };
    }

    // 2. Otherwise, query Supabase database as usual
    const isUuid = UUID.test(id);
    const query = supabase.from('books').select('id, markdown_content, user_id, created_at, is_public, link_access');
    if (isUuid) {
        query.eq('id', id);
    } else {
        query.eq('slug', id);
    }

    // A non-public document is for its owner only (PapeRobo opens it with a ticket, see sharedDocument)
    let { data, error: dbError } = await query.single();
    // RLS hides a link-shared document from everyone but its owner: read it by UUID with the server key
    if (!data && isUuid) data = (await linkSharedBooks([id], 'id, markdown_content, user_id, created_at, is_public, link_access'))[0] ?? null;
    if (!data && isUuid) data = await contractBook(id, 'id, user_id, created_at, is_public, link_access');

    if (!data) {
        console.error(`Book not found in DB for ID/slug "${id}":`, dbError);
        throw error(404, { message: 'Book not found' });
    }
    return { markdownContent: data.markdown_content, ownerId: data.user_id || 'global', row: data };
}
