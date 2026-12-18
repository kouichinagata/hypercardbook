import { isCardLike, normalizePlayMode } from '$lib/play-mode';
import { isTemplate } from '$lib/signature/contract';

const PUBLIC_BOOK_COLUMNS =
    'id, user_id, slug, title, author, cover_image, theme_color, markdown_content, created_at, updated_at, is_public, published_at, ddc_code';
const FETCH_BATCH_SIZE = 1000;

export async function loadPublicBooks(supabase: App.Locals['supabase']) {
    const rawBooks: any[] = [];

    for (let batchOffset = 0; ; batchOffset += FETCH_BATCH_SIZE) {
        const { data: batch, error } = await supabase
            .from('books')
            .select(PUBLIC_BOOK_COLUMNS)
            .eq('is_public', true)
            .order('published_at', { ascending: false, nullsFirst: false })
            .order('id', { ascending: false })
            .range(batchOffset, batchOffset + FETCH_BATCH_SIZE - 1);

        if (error) throw error;

        rawBooks.push(...(batch || []));
        if (!batch || batch.length < FETCH_BATCH_SIZE) break;
    }
    return rawBooks.map(formatPublicBook);
}

function formatPublicBook(book: any) {
    let playMode = 'book';
    let pageLayout = 'standard';
    let launchUrl = '';
    let paperoboSlug = '';
    let paperoboAgentId = '';
    let paperoboPublicId = '';
    let hyperbookId = '';
    let description = '';
    let subTitle = '';
    let hideHyperbook = false;
    let sourceApp = '';
    const markdownContent = book.markdown_content || '';
    const frontmatter = markdownContent.match(/^---\s*([\s\S]*?)\s*---/);

    if (frontmatter) {
        for (const line of frontmatter[1].split('\n')) {
            const parts = line.split(':');
            if (parts.length < 2) continue;
            const key = parts[0].trim();
            const value = parts.slice(1).join(':').trim();
            if (key === 'play_mode') playMode = normalizePlayMode(value);
            if (/^\S/.test(line) && (key === 'layout' || key === 'mode' || key === 'page_mode')) pageLayout = value.toLowerCase();
            if (key === 'launch_url') launchUrl = value;
            if (key === 'paperobo_slug') paperoboSlug = value;
            if (key === 'paperobo_agent_id') paperoboAgentId = value;
            if (key === 'paperobo_public_id') paperoboPublicId = value;
            if (key === 'hyperbook_id') hyperbookId = value;
            if (key === 'sub_title') subTitle = value;
            if (key === 'description') description = value.replace(/^["']|["']$/g, '');
            if (key === 'hide_hyperbook') hideHyperbook = value === 'true';
            if (key === 'source_app') sourceApp = value;
        }
    }

    return {
        id: book.id,
        userId: book.user_id,
        slug: book.slug,
        title: book.title || '',
        author: book.author || '',
        coverImage: book.cover_image,
        themeColor: book.theme_color,
        markdownContent,
        createdAt: book.created_at,
        updatedAt: book.updated_at,
        isPublic: book.is_public,
        publishedAt: book.published_at,
        playMode,
        pageLayout,
        launchUrl,
        paperoboSlug,
        paperoboAgentId,
        paperoboPublicId,
        hyperbookId,
        description,
        subTitle,
        hideHyperbook,
        sourceApp,
        isCard: isCardLike(playMode),
        isTemplate: isTemplate(markdownContent),
        isMiniApp: playMode === 'miniapp',
        isStack: playMode === 'stack',
        isGraphicBook: /(?:^|\n)\s*(?:layout|mode|page_mode):\s*(fill|full)\s*(?:\n|$)/i.test(markdownContent),
        ddcCode: book.ddc_code || ''
    };
}

export function matchesPublicBookType(book: ReturnType<typeof formatPublicBook>, type: string) {
    if (type === 'book') {
        return !book.isCard && book.playMode !== 'paperobo' && book.playMode !== 'robobook' &&
            book.playMode !== 'stack' && book.sourceApp !== 'hypertv';
    }
    if (type === 'graphic') return book.isGraphicBook;
    if (type === 'paperobo') return book.playMode === 'paperobo';
    if (type === 'robobook' || type === 'hyperrobo') return book.playMode === 'robobook';
    if (type === 'hypertv') return book.sourceApp === 'hypertv';
    if (type === 'card') return book.playMode === 'card';
    if (type === 'miniapp') return book.isMiniApp;
    return true;
}
