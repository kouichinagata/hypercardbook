import { json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import type { RequestHandler } from './$types';
import { effectivePlanFromUser, isProPlan } from '$lib/plan';
import { isSecretName, secretFields } from '$lib/secret-doc';
import { createRateLimiter } from '$lib/server/rate-limit';
import { ownSecretBook } from '$lib/server/secret-book';
import { decryptSecret } from '$lib/server/secret-crypto';
import { secretContext, secretGrant } from '$lib/server/secret-grant';
import { runSkillScript } from '$lib/server/skill-sandbox';

const limiter = createRateLimiter(30, 60_000);
const reply = (body: object, status = 200) => json(body, { status, headers: { 'Cache-Control': 'no-store' } });

// POST /api/skill-exec { doc, script, args } from the owner's Card: runs a script of the Skill named in the secret
// document `doc`, with the document's secrets as environment variables. No AI. The caller gets only what it prints.
export const POST: RequestHandler = async ({ request, locals, url }) => {
    if (request.headers.get('origin') !== url.origin) return reply({ error: 'Forbidden.' }, 403);
    const user = locals.session?.user;
    if (!user) return reply({ error: 'Please log in.' }, 401);
    if (!isProPlan(effectivePlanFromUser(user))) return reply({ error: 'This needs the Pro plan.' }, 403);
    const { doc, script, args = [] } = await request.json().catch(() => ({}));
    if (typeof doc !== 'string' || !doc || typeof script !== 'string' || !Array.isArray(args) || args.some((a) => typeof a !== 'string')) {
        return reply({ error: 'Invalid request.' }, 400);
    }
    if (!env.SECRET_DB_KEY) return reply({ error: 'Secret storage is not configured.' }, 503);
    if (!limiter.take(user.id).allowed) return reply({ error: 'Too many runs. Wait a minute.' }, 429);

    const values: Record<string, string> = {};
    let current;
    try {
        const book = await ownSecretBook(user.id, doc);
        if (!book) return reply({ error: 'Secret document not found.' }, 404);
        current = await secretGrant(locals.supabase, user.id, book.fm);
        if (!current.skill) return reply({ error: current.problem || 'The secret document names no Skill (skill: …).' }, 400);
        const { data, error } = await book.admin.from('document_secrets').select('name, value').eq('book_id', book.id);
        if (error) throw error;
        const fields = secretFields(book.markdown);
        for (const row of data) {
            const confirm = fields.get(row.name);
            if (confirm === undefined || !isSecretName(row.name)) continue;
            try {
                values[row.name] = decryptSecret(row.value, secretContext(book.id, row.name, confirm, current.grant), env.SECRET_DB_KEY);
            } catch {
                return reply({ error: `The Skill, the hosts or the kind of field changed after ${row.name} was saved. Type it again in the secret document.` }, 409);
            }
        }
    } catch (err) {
        console.error('Skill run with secrets failed:', err);
        return reply({ error: 'Could not prepare the run.' }, 500);
    }

    const result = await runSkillScript(current.files, script, args, { env: values, hosts: current.hosts });
    // A script that prints a value by mistake does not hand it to the Card
    const hide = (text: string) => Object.values(values).reduce((out, v) => out.split(v).join('********'), text);
    return reply({ ...result, stdout: hide(result.stdout), stderr: hide(result.stderr), ...(result.error ? { error: hide(result.error) } : {}) });
};
