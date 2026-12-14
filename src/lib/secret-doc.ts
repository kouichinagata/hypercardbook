import { Marked } from 'marked';
import { stripFrontmatter } from './book-frontmatter.ts';

export const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
// A secret field stands on its own line: $NAME:{{MarkdownAIsecret}}
const FIELD = /^\$([A-Za-z_][A-Za-z0-9_]{0,63})[ \t]*:[ \t]*\{\{[ \t]*MarkdownAIsecret[ \t]*\}\}[ \t]*\r?$/;

export type SecretPart = { text: string } | { name: string };

export function secretParts(markdown: string): SecretPart[] {
    const parts: SecretPart[] = [];
    let text: string[] = [];
    let fence = '';
    for (const line of stripFrontmatter(markdown).split('\n')) {
        const mark = line.match(/^\s*(```|~~~)/)?.[1];
        if (mark) fence = !fence ? mark : fence === mark ? '' : fence;
        const name = !fence && line.match(FIELD)?.[1];
        if (!name) { text.push(line); continue; }
        parts.push({ text: text.join('\n') }, { name });
        text = [];
    }
    parts.push({ text: text.join('\n') });
    return parts;
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// No raw HTML and no script links: nothing in a secret document can run
const safe = new Marked({
    breaks: true,
    renderer: { html: (token: any) => escapeHtml(token.text) },
    walkTokens(token: any) {
        if ((token.type === 'link' || token.type === 'image') && !/^(https?:|mailto:|#|\/)/i.test(token.href)) token.href = '#';
    }
});
export const renderSafeMarkdown = (text: string) => safe.parse(text) as string;
