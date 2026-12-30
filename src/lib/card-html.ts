// A Card's Markdown as HTML: used by the Card viewer (Card.svelte) and by the htmx fragment of /hypercard/{id}
// (hooks.server.ts), so a Card loaded into another one looks as it does on its own page.
import { marked } from 'marked';
import { escapeCode, takeScripts } from './markdown-scripts.ts';

const FRONTMATTER = /^---\s*[\s\S]*?\s*---/;
const STYLE_BLOCK = /<style>([\s\S]*?)<\/style>/gi;
// The whole line of a style block, so no blank line is left inside an HTML block (it would end the block)
const STYLE_LINE = /^[ \t]*<style>[\s\S]*?<\/style>[ \t]*\r?\n?/gim;

/** The CSS of every <style> block in the Card */
export function cardStyles(markdown: string): string {
    let styles = '';
    for (const match of markdown.matchAll(STYLE_BLOCK)) styles += match[1] + '\n';
    return styles;
}

const TABLE_SEPARATOR = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/** True when the text ends with the last row of a Markdown table (lines with |, one of them a separator line |---|) */
export function endsWithTable(text: string): boolean {
    const lines = text.split('\n');
    let i = lines.length - 1;
    while (i >= 0 && lines[i].trim() !== '' && lines[i].includes('|')) {
        if (i < lines.length - 1 && lines[i].includes('-') && TABLE_SEPARATOR.test(lines[i])) return true;
        i--;
    }
    return false;
}

/**
 * Book: the <br> that stand for blank lines, placed after `before`. After a table they stand on their own
 * between blank lines (as a Card always places them), so the table ends there and the text after it is not
 * read as more table rows.
 */
export function blankLineBreaks(before: string, count: number): string {
    const breaks = '<br>'.repeat(count);
    return endsWithTable(before) ? `\n\n${breaks}\n\n` : `${breaks}\n`;
}

export function getEmbedUrl(url: string): string {
    if (!url) return '';
    if (url.includes('tiktok.com')) {
        const parts = url.split('/');
        const videoId = parts[parts.length - 1].split('?')[0];
        return `https://www.tiktok.com/embed/v2/${videoId}`;
    }
    if (url.includes('youtube.com') || url.includes('youtu.be')) {
        let videoId = '';
        if (url.includes('/shorts/')) {
            videoId = url.split('/shorts/')[1].split('?')[0];
        } else if (url.includes('v=')) {
            videoId = url.split('v=')[1].split('&')[0];
        } else if (url.includes('youtu.be/')) {
            videoId = url.split('youtu.be/')[1].split('?')[0];
        }
        return `https://www.youtube.com/embed/${videoId}`;
    }
    if (url.includes('instagram.com/reel/') || url.includes('instagram.com/p/')) {
        const keyword = url.includes('/reel/') ? '/reel/' : '/p/';
        const parts = url.split(keyword);
        const postId = parts[1].split('/')[0].split('?')[0];
        return `https://www.instagram.com/${keyword === '/reel/' ? 'reel' : 'p'}/${postId}/embed`;
    }
    return url;
}

/**
 * The Card body as HTML, without its front matter and <style> blocks (see cardStyles); its scripts come last.
 * `slots` turns the signature markers into HTML (Verify documents, in the viewer).
 */
export function renderCardHtml(markdown: string, options: { slots?: (md: string) => string } = {}): string {
    if (!markdown) return '';
    let cleanMd = markdown.replace(FRONTMATTER, '').trim();
    cleanMd = cleanMd.replace(STYLE_LINE, '').replace(STYLE_BLOCK, '');
    if (options.slots) cleanMd = options.slots(cleanMd);
    const taken = takeScripts(cleanMd);
    cleanMd = taken.markdown;

    let processed = cleanMd.split('\n').map(line => {
        const trimmed = line.trim();
        const videoMatch = trimmed.match(/^video:\s*(.*)/);
        if (videoMatch) {
            const videoUrl = videoMatch[1].trim();
            return `<div class="video-container"><iframe src="${getEmbedUrl(videoUrl)}" allowfullscreen></iframe></div>`;
        }
        return line;
    }).join('\n');

    // Blank lines become <br>, in every Card (a Verify document too)
    processed = processed.replace(/\n{2,}/g, (match: string, offset: number, string: string) => {
        if (((string.substring(0, offset).match(/^\s*(```|~~~)/gm) || []).length % 2) === 1 || /(```|~~~)$/.test(string.substring(0, offset).trimEnd())) return match;
        const before = string.substring(0, offset).trimEnd();
        const after = string.substring(offset + match.length).trimStart();
        if (before.endsWith('>') || after.startsWith('<') || after === '') {
            return match;
        }
        return '\n\n' + '<br>'.repeat(match.length - 1) + '\n\n';
    });

    // Mermaid code blocks become diagrams
    const renderer = new marked.Renderer();
    (renderer as any).code = function(code: any, lang: any) {
        let codeText = typeof code === 'object' ? code.text : code;
        let codeLang = typeof code === 'object' ? code.lang : lang;
        if (codeLang === 'mermaid') {
            return `<div class="mermaid">${codeText}</div>`;
        }
        return `<pre><code>${escapeCode(codeText)}</code></pre>`;
    };

    let html = marked.parse(processed, { renderer, breaks: true }) as string;
    html = html.replace(/src="books\//g, 'src="/books/') + taken.scripts;
    return html;
}
