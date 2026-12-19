import { effectivePlanFromUser, isPaidPlan } from '$lib/plan';
import { hasSignMarkers, signSlotKinds } from '$lib/signature/markers';
import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { adminClient, applyStamp } from '$lib/server/signatures';
import { createContract } from '$lib/server/contracts';
import { validMiniAppConversation } from '$lib/server/paperoboDocumentTicket';
import { isContract } from '$lib/signature/contract';
import { documentSecret, documentClient, accessibleDocument, documentKind, documentLinks } from '$lib/server/paperoboDocuments';
import { fromHyperRoboAppKind, toHyperRoboAppKind } from '$lib/paperobo-document-selection';
/** A private copy of a document on the user's shelf; the copy has its own id, so editing it never changes the original */
async function addToShelf(client: ReturnType<typeof documentClient>, userId: string, doc: { title: string; markdown_content: string; author?: string; cover_image?: string; theme_color?: string }): Promise<string> {
    const slug = `chat-${randomUUID()}`;
    let markdown = doc.markdown_content;
    if (/^---\s*\n/.test(markdown)) markdown = markdown.replace(/^---\s*\n([\s\S]*?)\n---/, (_, fm: string) => `---\nid: ${slug}\nis_public: false\n${fm.split('\n').filter(line => !/^(id|is_public|link_access|published_at):/.test(line)).join('\n')}\n---`);
    else markdown = `---\nid: ${slug}\nplay_mode: book\nis_public: false\n---\n${markdown}`;
    const { data, error: dbError } = await client.from('books').insert({ user_id: userId, slug, title: doc.title, author: doc.author || null, cover_image: doc.cover_image || null, theme_color: doc.theme_color || null, markdown_content: markdown, is_public: false, published_at: null }).select('id').single();
    if (dbError || !data) throw error(502, 'HyperCardBookに追加できませんでした。');
    return data.id;
}
export const POST: RequestHandler = async ({ request, url }) => {
    const expected = Buffer.from(documentSecret());
    const received = Buffer.from((request.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''));
    if (!expected.length || expected.length !== received.length || !timingSafeEqual(expected, received)) throw error(401, 'Unauthorized');
    const body = await request.json();
    if (!body || typeof body.userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.userId)) throw error(400, 'Invalid user');
    const client = documentClient();
    if (body.action === 'list') {
        const kind = fromHyperRoboAppKind(body.kind);
        if (!['card','book','miniapp','robobook','paperobo','scenariobook'].includes(kind as string)) throw error(400, 'Invalid kind');
        const offset = Number.isSafeInteger(body.offset) && body.offset >= 0 ? body.offset : 0;
        // Filter before paginating so other document kinds never hide a matching item.
        const items: any[] = []; let matching = 0; let more = false;
        for (let start = 0; !more; start += 200) {
            const { data, error: dbError } = await client.from('books').select('*').or(`user_id.eq.${body.userId},is_public.eq.true`).order('updated_at', { ascending: false }).order('id').range(start,start + 199);
            if (dbError) throw error(502, '本棚を読み込めませんでした。');
            for (const row of data || []) {
                if (documentKind(row.markdown_content || '') !== kind || (typeof body.query === 'string' && !String(row.title).normalize('NFKC').toLocaleLowerCase().includes(body.query.normalize('NFKC').toLocaleLowerCase().slice(0,100)))) continue;
                if (matching++ < offset) continue;
                if (items.length === 24) { more = true; break; }
                items.push({ id: row.id, title: row.title, kind: body.kind, isPublic: row.is_public === true, ...documentLinks(row,body.userId,url) });
            }
            if (!data || data.length < 200) break;
        }
        return json({ ok: true, items, more }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (typeof body.id !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(body.id)) throw error(400, 'Invalid id');
    // selectedBy is supplied only by PapeRobo after it verifies the saved attachment and chat membership.
    const selectedBy = ['open', 'stamp', 'download'].includes(body.action) ? (body.selectedBy || body.userId) : body.userId;
    if (typeof selectedBy !== 'string' || !/^[0-9a-f-]{36}$/i.test(selectedBy)) throw error(400, 'Invalid sharing user');
    // "Add" saves the copy that was sent. PapeRobo checked the attachment and the chat membership, so the original is not read:
    // it may have changed or be gone, and it may be private
    if (body.action === 'add' && typeof body.source === 'string') {
        if (body.source.length > 1_000_000 || body.source.includes('\0') || !documentKind(body.source)) throw error(400, 'Invalid document.');
        const title = typeof body.title === 'string' ? body.title.trim().slice(0, 255) : '';
        return json({ ok: true, id: await addToShelf(client, body.userId, { title: title || 'Untitled', markdown_content: body.source }) });
    }
    const row = await accessibleDocument(body.id, selectedBy);
    if (body.action === 'read-contract') {
        const { data, error: userError } = await adminClient().auth.admin.getUserById(body.userId);
        if (userError || !data.user) throw error(503, 'Could not confirm your plan.');
        if (!isPaidPlan(effectivePlanFromUser(data.user))) throw error(403, 'Contract issuance requires Standard or above.');
        if (documentKind(row.markdown_content) !== 'card') throw error(400, 'Only HyperCards can be used.');
        if (!signSlotKinds(row.markdown_content).length) throw error(400, 'This card has no MarkdownUIverifyConfirm or MarkdownAIverifyConfirm fields.');
        // The template is never sent: the sender's own contract is made from it, and that is what the recipient signs
        if (row.markdown_content.length > 1_000_000) throw error(413, '資料の本文は100万文字以内にしてください。');
        if (isContract(row.markdown_content)) return json({ ok: true, document: { id: row.id, title: row.title, kind: 'card', source: row.markdown_content, isPublic: false } });
        const contractId = await createContract(adminClient(), body.userId, row.id);
        const { data: contract } = contractId ? await client.from('books').select('id, title, markdown_content').eq('id', contractId).single() : { data: null };
        if (!contract) throw error(503, 'Could not create the contract.');
        return json({ ok: true, document: { id: contract.id, title: contract.title, kind: 'card', source: contract.markdown_content, isPublic: false } });
    }
    if (body.action === 'read') {
        if (row.markdown_content.length > 1_000_000) throw error(413, '資料の本文は100万文字以内にしてください。');
        return json({ ok: true, document: { id: row.id, title: row.title, kind: toHyperRoboAppKind(documentKind(row.markdown_content)), source: row.markdown_content, isPublic: row.is_public === true } });
    }
    if (body.action === 'open') {
        const conversation = body.conversation;
        if (conversation !== undefined && (documentKind(row.markdown_content) !== 'miniapp' ||
            !validMiniAppConversation(conversation) || !conversation.members.includes(body.userId))) throw error(400, 'Invalid Mini App conversation.');
        return json({
            ok: true,
            ...documentLinks(row, selectedBy, url, true, body.userId, conversation),
            isPublic: row.is_public === true,
            hasSignMarkers: documentKind(row.markdown_content) === 'card' && hasSignMarkers(row.markdown_content)
        }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (body.action === 'stamp') {
        // PapeRobo has already checked that body.userId may see this document (a chat participant); the seal is pressed as that user
        if (documentKind(row.markdown_content) !== 'card') throw error(400, 'Only cards can be stamped.');
        const outcome = await applyStamp(adminClient(), { bookId: row.id, svg: body.svg, mode: body.mode, userId: body.userId });
        if (!outcome.ok) throw error(outcome.status, outcome.error);
        const { ok, markdown: _markdown, ...result } = outcome;
        return json({ ok, ...result });
    }
    if (body.action === 'download' || body.action === 'add') {
        if (row.is_public !== true) throw error(403, '公開資料のみ保存できます。');
        if (body.action === 'download') return json({ ok: true, source: row.markdown_content, title: row.title });
        return json({ ok: true, id: await addToShelf(client, body.userId, row) });
    }
    throw error(400, 'Invalid action');
};
