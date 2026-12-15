import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { adminClient, applyField, applyPageAction, applySignature, applySkillMarkdown } from '$lib/server/signatures';
import { isSkillApplyToken, runSkillForButton, skillApplyToken, skillEventStream } from '$lib/server/skill-run';
import { scanFields } from '$lib/signature/fields';
import { fieldView } from '$lib/hyperbook-db';
import { resolveTextAi } from '$lib/server/ai-text';
import { effectivePlanFromUser, isProPlan } from '$lib/plan';
import { isTemplate, mayFillDocument } from '$lib/signature/contract';
import { documentSecret } from '$lib/server/paperoboDocuments';
import { verifyDocumentTicket } from '$lib/server/paperoboDocumentTicket';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function findBook(id: string) {
    const admin = adminClient();
    const query = admin.from('books').select('id, user_id, version, slug, is_public, link_access');
    const { data } = await (UUID.test(id) ? query.eq('id', id) : query.eq('slug', id)).maybeSingle();
    return { admin, book: data as { id: string; user_id: string; version: number; slug?: string; is_public?: boolean; link_access?: boolean } | null };
}

/** Who opened the document from PapeRobo: the viewer in a valid preview ticket for this document, so a signature can be traced to a HyperCardBook user */
function ticketViewer(request: Request, bookId: string): string | undefined {
    const grant = verifyDocumentTicket(request.headers.get('x-paperobo-share') || '', documentSecret(), 'preview');
    return grant && grant.id === bookId ? grant.viewer : undefined;
}

// Whoever has the card's link can sign its your / MarkdownAIverify slots, logged in or not. `my` is the owner's.
export const GET: RequestHandler = async ({ params, locals }) => {
    const { book } = await findBook(params.id);
    if (!book) return json({ error: 'Not found' }, { status: 404 });
    return json({ bookId: book.id, version: book.version, isOwner: locals.session?.user.id === book.user_id });
};

export const POST: RequestHandler = async ({ params, request, locals }) => {
    const { admin, book } = await findBook(params.id);
    if (!book) return json({ error: 'Not found' }, { status: 404 });
    const body = await request.json();
    const { slot, kind, baseVersion, svg, changeable, fields } = body;
    const userId = locals.session?.user.id;
    // A template is edited in the workspace only, even by its owner: here it can be tried but not filled or signed
    const { data: row } = await admin.from('books').select('markdown_content').eq('id', book.id).maybeSingle();
    if (isTemplate(row?.markdown_content || '')) return json({ error: 'Templates can only be edited in the workspace.' }, { status: 403 });
    // A document with fields only is changed as itself: by its owner, or by anyone with the UUID link when it is link-shared (slugs are guessable)
    const linkShared = book.link_access === true && !book.is_public && UUID.test(params.id);
    if (!mayFillDocument(row?.markdown_content || '', { owner: !!userId && userId === book.user_id, linkShared })) return json({ error: 'Only the owner can change this document.' }, { status: 403 });
    // Form fields are for the person the card is handed to: anyone with the link fills them, logged in or not
    if (body.field) {
        const actor = userId && userId === book.user_id ? ({ type: 'owner', userId } as const) : ({ type: 'guest' } as const);
        const done = await applyField(admin, { bookId: book.id, index: body.index, value: body.value, actor });
        return done.ok ? json(done) : json({ error: done.error }, { status: done.status });
    }
    // A HyperBook's New / Delete page buttons: used by the same people as the fields
    if (body.pageAction) {
        const actor = userId && userId === book.user_id ? ({ type: 'owner', userId } as const) : ({ type: 'guest' } as const);
        const done = await applyPageAction(admin, { bookId: book.id, action: body.pageAction, page: body.page, actor });
        return done.ok ? json(done) : json({ error: done.error }, { status: done.status });
    }
    // A skill button: used by the same people as the fields, logged in, since it runs the pressing user's own Skill.
    // Run: the Skill (named in the stored document) gets the prompt from the dialog and the whole stored document; the
    // result comes back with a token, and Apply writes it only with that token, while the document is still that version.
    if (body.skill === 'run' || body.skill === 'apply') {
        const session = locals.session;
        if (!session) return json({ error: 'Log in to use this button.' }, { status: 401 });
        const actor = session.user.id === book.user_id ? ({ type: 'owner', userId: session.user.id } as const) : ({ type: 'guest' } as const);
        if (body.skill === 'apply') {
            const done = await applySkillMarkdown(admin, {
                bookId: book.id,
                markdown: body.markdown,
                baseVersion: body.baseVersion,
                actor,
                allowed: (markdown, version) => isSkillApplyToken(body.token, book.id, version, markdown)
            });
            return done.ok ? json(done) : json({ error: done.error }, { status: done.status });
        }
        const markdown = row?.markdown_content || '';
        const field = Number.isInteger(body.index) ? scanFields(fieldView(markdown))[body.index] : undefined;
        if (field?.kind !== 'skill') return json({ error: 'That is not a Skill button.' }, { status: 400 });
        const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
        if (!prompt || prompt.length > 8000) return json({ error: 'Enter a prompt.' }, { status: 400 });
        let ai;
        try {
            ai = resolveTextAi(request);
        } catch (err: any) {
            return json({ error: err.message }, { status: 500 });
        }
        const pro = isProPlan(effectivePlanFromUser(session.user));
        const version = book.version;
        return skillEventStream(async (emit) => {
            const result = await runSkillForButton({
                supabase: locals.supabase,
                userId: session.user.id,
                pro,
                ai,
                name: field.skill!,
                prompt,
                variable: field.variable ?? null,
                markdown,
                emit,
                signal: request.signal
            });
            if (result) emit({ type: 'result', ...result, ...(result.markdown !== null ? { token: skillApplyToken(book.id, version, result.markdown) } : {}), version });
        });
    }
    const viewer = ticketViewer(request, book.id);
    const actor = userId && userId === book.user_id ? ({ type: 'owner', userId } as const) : ({ type: 'guest', ...(viewer ? { userId: viewer } : {}) } as const);
    const outcome = await applySignature(admin, { bookId: book.id, slot, kind, baseVersion, svg, changeable, fields, actor });
    return outcome.ok ? json(outcome) : json({ error: outcome.error }, { status: outcome.status });
};
