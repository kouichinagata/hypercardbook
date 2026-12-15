import { isBookUuid } from '../unlisted-mini-app.ts';
import { isContract } from '../signature/contract.ts';

/** Link-shared books by UUID only (slugs are guessable), read with the server key. RLS is not widened, so they cannot be listed. */
export async function linkSharedBooks(ids: string[], columns: string): Promise<any[]> {
    const uuids = ids.filter(isBookUuid);
    if (!uuids.length) return [];
    // Loaded here so that modules importing this file stay free of SvelteKit-only imports (node tests)
    const { documentClient } = await import('./paperoboDocuments');
    const { data } = await documentClient().from('books').select(columns).in('id', uuids).eq('link_access', true);
    return (data as any[] | null) || [];
}

/** Adds to `found` the link-shared books that RLS hid from the caller */
export async function addLinkShared(found: any[], refs: string[], columns: string): Promise<void> {
    const missing = refs.filter((ref) => isBookUuid(ref) && !found.some((b) => b.id === ref));
    if (missing.length) found.push(...(await linkSharedBooks(missing, columns)));
}

/** A contract being signed is opened by its UUID (the owner sends the link to the other signers); a signed copy (slug signed-...) is its holder's own */
export function isOpenContract(row: { slug?: string | null; markdown_content?: string | null }): boolean {
    return !String(row.slug || '').startsWith('signed-') && isContract(row.markdown_content || '');
}

/** A contract by UUID, read with the server key; the row always carries slug and markdown_content. Only the Card/HyperBook viewers use it: RLS stays closed, and MiniApp lookups do not see contracts. */
export async function contractBook(id: string, columns: string, client?: { from: (table: string) => any }): Promise<any | null> {
    if (!isBookUuid(id)) return null;
    const db = client ?? (await import('./paperoboDocuments')).documentClient();
    const { data } = await db.from('books').select(`slug, markdown_content, ${columns}`).eq('id', id).maybeSingle();
    return data && isOpenContract(data as any) ? data : null;
}
