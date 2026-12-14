import { parseBookFrontmatter } from '$lib/book-frontmatter';
import { adminClient } from './signatures';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The user's own `secret: true` document (`ref` is the UUID or slug), or null */
export async function ownSecretBook(userId: string, ref: string) {
    const admin = adminClient();
    const { data, error } = await admin.from('books').select('id, markdown_content')
        .eq(UUID.test(ref) ? 'id' : 'slug', ref).eq('user_id', userId).maybeSingle();
    if (error) throw error;
    const fm = parseBookFrontmatter(data?.markdown_content || '');
    return data && fm.secret ? { admin, id: data.id as string, markdown: data.markdown_content as string, fm } : null;
}
