import test from 'node:test';
import assert from 'node:assert/strict';
import { cardStyles, renderCardHtml } from '../src/lib/card-html.ts';
import { escapeCode, takeScripts } from '../src/lib/markdown-scripts.ts';

const card = `---
title: Part
---
<style>
.a { color: red; }
</style>

## Title

\`\`\`mermaid
graph TD; A-->B;
\`\`\`

<script type="module">
window.x = 1;
</script>`;

test('renderCardHtml drops the front matter and style blocks, keeps scripts last', () => {
    const html = renderCardHtml(card);
    assert.ok(!html.includes('title: Part'));
    assert.ok(!html.includes('<style>'));
    assert.ok(html.includes('<h2>Title</h2>'));
    assert.ok(html.includes('<div class="mermaid">graph TD; A-->B;</div>'));
    assert.ok(html.trimEnd().endsWith('</script>'));
});

test('cardStyles collects every style block', () => {
    assert.equal(cardStyles(card), '\n.a { color: red; }\n\n');
    assert.equal(cardStyles('# none'), '');
});

test('renderCardHtml turns video lines into embeds and books/ paths into absolute ones', () => {
    const html = renderCardHtml('video: https://youtu.be/abc\n\n![x](books/a.png)');
    assert.ok(html.includes('<iframe src="https://www.youtube.com/embed/abc" allowfullscreen>'));
    assert.ok(html.includes('src="/books/a.png"'));
});

test('Book blank lines: <br> as before, but after a table they stand alone so the table ends', async () => {
    const { blankLineBreaks, endsWithTable } = await import('../src/lib/card-html.ts');
    const table = 'Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |';
    assert.equal(endsWithTable(table), true);
    assert.equal(endsWithTable('Some | text'), false);
    assert.equal(endsWithTable('| a | b |'), false);
    assert.equal(blankLineBreaks('Text', 1), '<br>\n');
    assert.equal(blankLineBreaks('Text', 2), '<br><br>\n');
    assert.equal(blankLineBreaks(table, 1), '\n\n<br>\n\n');
});

test('takeScripts keeps a script whole when it uses template literals', () => {
    const md = 'Text\n\n<script>\nconst a = `x ${1}`;\nout.textContent = `y`;\n</script>\nAfter';
    const taken = takeScripts(md);
    assert.equal(taken.scripts, '<script>\nconst a = `x ${1}`;\nout.textContent = `y`;\n</script>');
    assert.ok(!taken.markdown.includes('<script>'));
    assert.ok(taken.markdown.includes('After'));
});

test('takeScripts leaves <script> in inline code and code blocks as text', () => {
    const md = 'Use `<script src="a.js"></script>` here.\n\n```html\n<script>x()</script>\n```\n';
    const taken = takeScripts(md);
    assert.equal(taken.scripts, '');
    assert.equal(taken.markdown, md);
});

test('code blocks show HTML as text, and a hand-written &lt; is not escaped twice', () => {
    const html = renderCardHtml('```html\n<b>bold</b> &lt;script> a && b\n```');
    assert.ok(html.includes('<pre><code>&lt;b&gt;bold&lt;/b&gt; &lt;script&gt; a &amp;&amp; b</code></pre>'), html);
});

test('escapeCode keeps character references and escapes the rest', () => {
    assert.equal(escapeCode('<a href="x">&amp; &#60; &#x3c; & ;</a>'), '&lt;a href="x"&gt;&amp; &#60; &#x3c; &amp; ;&lt;/a&gt;');
});

