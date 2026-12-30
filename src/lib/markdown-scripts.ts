// A <script> block is code, not Markdown text. As export-html does, it is taken out before blank lines become <br>,
// and the caller puts it back after the rendered HTML. Scripts shown inside code blocks or inline code stay as they are.
// One pattern, read from the start: whichever of a code block, a <script> block or inline code begins first wins,
// so backticks inside a script (template literals) do not cut it, and `<script>` written as inline code stays text.
const TOKEN = /(```[\s\S]*?```|~~~[\s\S]*?~~~)|([ \t]*<script\b[^>]*>[\s\S]*?<\/script>[ \t]*\r?\n?)|(`[^`\n]*`)/gi;

export function takeScripts(markdown: string): { markdown: string; scripts: string } {
    const scripts: string[] = [];
    const rest = markdown.replace(TOKEN, (match: string, _fence: string | undefined, script: string | undefined) =>
        script ? (scripts.push(script.trim()), '') : match
    );
    return { markdown: rest, scripts: scripts.join('\n') };
}

// The text of a code block as HTML: < and > shown as text, not as tags. An & that already starts a character
// reference is kept, so Cards that wrote &lt; by hand inside code blocks still show <.
const CHAR_REF = /^&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i;

export function escapeCode(text: string): string {
    return text.replace(/[&<>]/g, (ch: string, offset: number) => {
        if (ch === '<') return '&lt;';
        if (ch === '>') return '&gt;';
        return CHAR_REF.test(text.slice(offset)) ? '&' : '&amp;';
    });
}
