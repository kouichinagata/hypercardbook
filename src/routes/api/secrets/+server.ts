import { json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import type { RequestHandler } from './$types';
import { isSecretName, secretFields } from '$lib/secret-doc';
import { ownSecretBook } from '$lib/server/secret-book';
import { decryptSecret, encryptSecret } from '$lib/server/secret-crypto';
import { secretContext, secretGrant } from '$lib/server/secret-grant';

const reply = (body: object, status = 200) => json(body, { status, headers: { 'Cache-Control': 'no-store' } });

// The secret boxes of the owner's `secret: true` document.
// reveal returns a {{MarkdownAIsecret}} value only. A Card's script on this origin could call it too, so what must stay safe
// is a {{MarkdownAIsecretConfirm}}: no action returns one.
export const POST: RequestHandler = async ({ request, locals, url }) => {
    if (request.headers.get('origin') !== url.origin) return reply({ error: 'Forbidden.' }, 403);
    if (!locals.session) return reply({ error: 'Please log in.' }, 401);
    const { action, ref, name, value, grant, shown } = await request.json().catch(() => ({}));
    if (typeof ref !== 'string' || !ref || !['list', 'set', 'reveal'].includes(action) ||
        (action !== 'list' && (typeof name !== 'string' || !isSecretName(name))) ||
        (action === 'set' && (typeof value !== 'string' || !value || value.length > 4000))) {
        return reply({ error: 'Invalid request.' }, 400);
    }
    const key = env.SECRET_DB_KEY;
    if (!key) return reply({ error: 'Secret storage is not configured.' }, 503);

    try {
        const book = await ownSecretBook(locals.session.user.id, ref);
        if (!book) return reply({ error: 'Secret document not found.' }, 404);
        const current = await secretGrant(locals.supabase, locals.session.user.id, book.fm);
        const fields = secretFields(book.markdown);
        const table = () => book.admin.from('document_secrets');
        const { data, error } = await table().select('name, value').eq('book_id', book.id);
        if (error) throw error;
        // The saved value as the field is now written; null when there is none, or when it was saved for something else
        const open = (n: string): string | null => {
            const row = data.find((r) => r.name === n);
            try {
                return row ? decryptSecret(row.value, secretContext(book.id, n, !!fields.get(n), current.grant), key) : null;
            } catch {
                return null;
            }
        };

        if (action === 'list') {
            // A line taken out of the Markdown (or renamed) takes its value with it. Done when the document is opened, not on
            // each autosave, which also runs halfway through an edit. `shown`: the names on screen, whose save may be on its way
            const kept = new Set([...fields.keys(), ...(Array.isArray(shown) ? shown : [])]);
            const names = data.map((row) => row.name as string);
            const gone = names.filter((n) => !kept.has(n));
            if (gone.length) {
                const { error: deleteError } = await table().delete().eq('book_id', book.id).in('name', gone);
                if (deleteError) throw deleteError;
            }
            const usable = names.filter((n) => fields.has(n) && open(n) !== null);
            const retype = names.filter((n) => fields.has(n) && !usable.includes(n));
            return reply({ names: usable, retype, skill: current.skill, hosts: current.hosts, grant: current.grant, problem: current.problem });
        }

        const confirm = fields.get(name);
        if (confirm === undefined) return reply({ error: 'This document has no field with that name.' }, 400);
        if (action === 'reveal') {
            if (confirm) return reply({ error: 'A confirmed value is never shown.' }, 403);
            const saved = open(name);
            return saved === null ? reply({ error: 'No saved value.' }, 404) : reply({ value: saved });
        }
        if (confirm) {
            if (current.problem) return reply({ error: current.problem }, 400);
            // What the owner was shown is what the value is tied to
            if (grant !== current.grant) return reply({ error: 'The Skill or hosts changed. Reload the page and check them.' }, 409);
            if (open(name) !== null) return reply({ error: `${name} is already confirmed.` }, 409);
        }
        const { error: saveError } = await table().upsert(
            { book_id: book.id, name, value: encryptSecret(value, secretContext(book.id, name, confirm, current.grant), key), updated_at: new Date().toISOString() },
            { onConflict: 'book_id,name' });
        if (saveError) throw saveError;
        return reply({ ok: true });
    } catch (err) {
        console.error('Secret storage failed:', err);
        return reply({ error: 'Could not access secret storage.' }, 500);
    }
};
