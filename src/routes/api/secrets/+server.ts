import { json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import type { RequestHandler } from './$types';
import { parseBookFrontmatter } from '$lib/book-frontmatter';
import { SECRET_NAME } from '$lib/secret-doc';
import { decryptSecret, encryptSecret } from '$lib/server/secret-crypto';
import { adminClient } from '$lib/server/signatures';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reply = (body: object, status = 200) => json(body, { status, headers: { 'Cache-Control': 'no-store' } });

// The owner's secret values of a `secret: true` document. `ref` is the book's UUID or slug.
export const POST: RequestHandler = async ({ request, locals, url }) => {
    if (request.headers.get('origin') !== url.origin) return reply({ error: 'Forbidden.' }, 403);
    if (!locals.session) return reply({ error: 'Please log in.' }, 401);
    const { action, ref, name, value } = await request.json().catch(() => ({}));
    if (typeof ref !== 'string' || !ref || !['list', 'reveal', 'set', 'delete'].includes(action) ||
        (action !== 'list' && (typeof name !== 'string' || !SECRET_NAME.test(name))) ||
        (action === 'set' && (typeof value !== 'string' || !value || value.length > 4000))) {
        return reply({ error: 'Invalid request.' }, 400);
    }
    if (!env.SECRET_DB_KEY) return reply({ error: 'Secret storage is not configured.' }, 503);

    const admin = adminClient();
    const { data: book, error: bookError } = await admin.from('books').select('id, markdown_content')
        .eq(UUID.test(ref) ? 'id' : 'slug', ref).eq('user_id', locals.session.user.id).maybeSingle();
    if (bookError) return reply({ error: 'Could not read the document.' }, 500);
    if (!book || !parseBookFrontmatter(book.markdown_content || '').secret) return reply({ error: 'Secret document not found.' }, 404);

    const table = () => admin.from('document_secrets');
    const context = `${book.id}:${name}`;
    if (action === 'list') {
        const { data, error } = await table().select('name').eq('book_id', book.id);
        return error ? reply({ error: 'Could not load.' }, 500) : reply({ names: data.map((row) => row.name) });
    }
    if (action === 'reveal') {
        const { data, error } = await table().select('value').eq('book_id', book.id).eq('name', name).maybeSingle();
        if (error || !data) return reply({ error: 'No saved value.' }, 404);
        return reply({ value: decryptSecret(data.value, context, env.SECRET_DB_KEY) });
    }
    const { error } = action === 'set'
        ? await table().upsert({ book_id: book.id, name, value: encryptSecret(value, context, env.SECRET_DB_KEY), updated_at: new Date().toISOString() }, { onConflict: 'book_id,name' })
        : await table().delete().eq('book_id', book.id).eq('name', name);
    return error ? reply({ error: 'Could not save.' }, 500) : reply({ ok: true });
};
