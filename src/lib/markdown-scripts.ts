// A <script> block is code, not Markdown text. As export-html does, it is taken out before blank lines become <br>,
// and the caller puts it back after the rendered HTML. Scripts shown inside code blocks or inline code stay as they are.
const CODE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/;
const SCRIPT = /[ \t]*<script\b[^>]*>[\s\S]*?<\/script>[ \t]*\r?\n?/gi;

export function takeScripts(markdown: string): { markdown: string; scripts: string } {
    const scripts: string[] = [];
    const rest = markdown
        .split(CODE)
        .map((part, i) => (i % 2 === 1 ? part : part.replace(SCRIPT, (block) => (scripts.push(block.trim()), ''))))
        .join('');
    return { markdown: rest, scripts: scripts.join('\n') };
}
