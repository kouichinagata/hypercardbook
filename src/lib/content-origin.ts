// Content domain: Book/Card/MiniApp scripts run as the page, so content that anyone can open is served from
// markdown.hypercardbook.org, which has no sign-in, cookies or stored API keys. www keeps the editor and accounts.
// Existing content stays on www (mostly our own); the standard MiniApps and everything created from the cutover move.
// Exported HTML files (/published/…) have a domain of their own, html.hypercardbook.org, under the same rules: files first
// published before its cutover stay on www, also when they are published again.
// In development, http://markdown.localhost:<port> and http://html.localhost:<port> stand in for these domains.
import { parseBookFrontmatter } from './book-frontmatter.ts';
import { STANDARD_MINI_APP_REFS } from './mini-app.ts';

export const WWW_ORIGIN = 'https://www.hypercardbook.org';
export const MARKDOWN_ORIGIN = 'https://markdown.hypercardbook.org';
export const HTML_ORIGIN = 'https://html.hypercardbook.org';
const MARKDOWN_HOST = 'markdown.hypercardbook.org';
const DEV_MARKDOWN_HOST = 'markdown.localhost';
const HTML_HOST = 'html.hypercardbook.org';
const DEV_HTML_HOST = 'html.localhost';
// 2026-10-18 19:30 JST, when markdown.hypercardbook.org went live
export const MARKDOWN_CUTOVER = '2026-10-18T10:30:00Z';
// 2027-01-02 21:45 JST, when html.hypercardbook.org went live
export const HTML_CUTOVER = '2027-01-02T12:45:00Z';
// Existing content moved to the markdown domain (books.id)
export const MOVED_TO_MARKDOWN: readonly string[] = [...STANDARD_MINI_APP_REFS];

export type ContentRow = { id: string; created_at?: string | null; is_public?: boolean | null; link_access?: boolean | null; markdown_content?: string | null };

export function isMarkdownHost(hostname: string, dev = false): boolean {
    return hostname === (dev ? DEV_MARKDOWN_HOST : MARKDOWN_HOST);
}

export function isHtmlHost(hostname: string, dev = false): boolean {
    return hostname === (dev ? DEV_HTML_HOST : HTML_HOST);
}

/** A domain where author scripts run: nobody signs in there, and no API keys are stored. */
export function isContentHost(hostname: string, dev = false): boolean {
    return isMarkdownHost(hostname, dev) || isHtmlHost(hostname, dev);
}

/** www, markdown and html origins for this deployment; development keeps the dev server's port. */
export function contentOrigins(url: URL, dev = false): { www: string; markdown: string; html: string } {
    if (!dev) return { www: WWW_ORIGIN, markdown: MARKDOWN_ORIGIN, html: HTML_ORIGIN };
    const port = url.port ? `:${url.port}` : '';
    return { www: `${url.protocol}//localhost${port}`, markdown: `${url.protocol}//${DEV_MARKDOWN_HOST}${port}`, html: `${url.protocol}//${DEV_HTML_HOST}${port}` };
}

/**
 * Moved content, and content created from the cutover that can be opened without signing in
 * (public, or a MiniApp, which is served by its UUID link). Private content stays on www, where only its owner can open it.
 */
export function servedOnMarkdown(row: ContentRow, miniApp?: boolean, byUuid = true): boolean {
    if (MOVED_TO_MARKDOWN.includes(row.id)) return true;
    // Link-shared (not listed): on the markdown domain whatever its age, when opened by its UUID.
    // Opened by slug it is the owner's own view and stays on www.
    if (row.link_access && !row.is_public) return byUuid;
    const created = Date.parse(row.created_at || '');
    if (!Number.isFinite(created) || created < Date.parse(MARKDOWN_CUTOVER)) return false;
    return Boolean(row.is_public) || (miniApp ?? parseBookFrontmatter(row.markdown_content || '').playMode === 'miniapp');
}

/**
 * Where a viewer request for this content belongs, or null when it is already there.
 * The trailing '#' drops any fragment, so sign-in tokens some www pages put there never reach the markdown domain.
 */
export function viewerRedirect(url: URL, onMarkdown: boolean, dev = false): string | null {
    const origins = contentOrigins(url, dev);
    const here = isMarkdownHost(url.hostname, dev);
    if (onMarkdown === here) return null;
    return `${onMarkdown ? origins.markdown : origins.www}${url.pathname}${url.search}#`;
}

/**
 * Where a request for an exported HTML file belongs, or null when it is already there. `createdAt` is when the file was
 * first published (publishing again keeps it). The trailing '#' drops any fragment, as in viewerRedirect.
 */
export function publishedHtmlRedirect(url: URL, createdAt: string | null | undefined, dev = false): string | null {
    const origins = contentOrigins(url, dev);
    const onHtml = Date.parse(createdAt || '') >= Date.parse(HTML_CUTOVER);
    if (onHtml ? isHtmlHost(url.hostname, dev) : !isContentHost(url.hostname, dev)) return null;
    return `${onHtml ? origins.html : origins.www}${url.pathname}${url.search}#`;
}
