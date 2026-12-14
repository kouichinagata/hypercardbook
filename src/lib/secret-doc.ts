import { Marked } from 'marked';
import { scanFields } from './signature/fields.ts';

export const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
// Variables that change how the interpreter or its connections behave: never taken from a secret
const RESERVED_NAME = /^(NODE_|PYTHON|LD_|DYLD_|BASH|SSL_|ENV$|IFS$|PATH$|HOME$|(HTTPS?|NO|ALL)_PROXY$)/i;
const HOST = /^(\*\.)?([a-z0-9-]+\.)+[a-z]{2,}$/;

export const isSecretName = (name: string) => SECRET_NAME.test(name) && !RESERVED_NAME.test(name);
export const isAllowedHost = (host: string) => HOST.test(host);

/** The document's secret fields by name: true for a {{MarkdownAIsecretConfirm}} (also when the name is written both ways) */
export function secretFields(markdown: string): Map<string, boolean> {
    const fields = new Map<string, boolean>();
    for (const f of scanFields(markdown)) if (f.kind === 'secret') fields.set(f.name!, f.confirm || !!fields.get(f.name!));
    return fields;
}

// A secret document runs nothing: every "<" of its own text is set aside while the fields are turned into HTML, so no
// tag can come from the document, and is shown as text afterwards
export const holdTags = (markdown: string) => markdown.replace(/\u0002/g, '').replace(/</g, '\u0002');
const safe = new Marked({
    breaks: true,
    walkTokens(token: any) {
        if ((token.type === 'link' || token.type === 'image') && !/^(https?:|mailto:|#|\/)/i.test(token.href)) token.href = '#';
    }
});
/** Markdown (held by holdTags, with the field HTML in it) as the page shows it */
export const renderSecretMarkdown = (markdown: string) => (safe.parse(markdown) as string).replace(/\u0002/g, '&lt;');
