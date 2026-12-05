import test from 'node:test';
import assert from 'node:assert/strict';
import { cardStyles, renderCardHtml } from '../src/lib/card-html.ts';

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
