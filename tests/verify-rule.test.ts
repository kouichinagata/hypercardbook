import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { stripFrontmatter } from '../src/lib/book-frontmatter.ts';
import { contractMarkdown, isTemplate, mayFillDocument, usesVerify } from '../src/lib/signature/contract.ts';

const doc = (fm: string, body: string) => `---\nid: a\nplay_mode: card\n${fm}---\n${body}`;
const SIGNED = '![MarkdownAIverify:my](https://x.test/a.webp)';
const GUEST = { owner: false, linkShared: false };

test('a document with a signature slot is a template with the Verify styles, whatever its db_mode', () => {
    for (const slot of ['{{MarkdownAIverify}}', '{{MarkdownAIverifyConfirm}}', '{{myMarkdownAIverify}}', '{{your MarkdownAIverifyConfirm}}', `${SIGNED} {{MarkdownAIinput}}`])
        for (const fm of ['', 'db_mode: template\n']) {
            const md = doc(fm, `{{MarkdownAIinputConfirm}} ${slot}`);
            assert.deepEqual([isTemplate(md), usesVerify(md), mayFillDocument(md, GUEST)], [true, true, true], md);
        }
});

test('a contract keeps the Verify styles and is filled by whoever has its link, with or without slots left', () => {
    for (const body of [SIGNED, 'All fields are confirmed', '{{MarkdownAIinput}}']) {
        const md = doc('contract_source_id: t\n', body);
        assert.deepEqual([isTemplate(md), usesVerify(md), mayFillDocument(md, GUEST)], [false, true, true], md);
    }
});

test('a document with fields only is filled in as itself, without the Verify styles', () => {
    for (const body of ['{{MarkdownAIinput}}', '{{MarkdownAIinputConfirm}}', '{{MarkdownAIcheck=x}}', '`{{MarkdownAIverify}}` {{MarkdownAIinput}}'])
        for (const fm of ['', 'db_mode: true\n']) {
            const md = doc(fm, body);
            assert.deepEqual([isTemplate(md), usesVerify(md)], [false, false], md);
            assert.equal(mayFillDocument(md, GUEST), false);
            assert.equal(mayFillDocument(md, { owner: true, linkShared: false }), true);
            assert.equal(mayFillDocument(md, { owner: false, linkShared: true }), true);
        }
});

test('db_mode: template makes a fields-only document a template; its copy is filled in, without the Verify styles', () => {
    const md = doc('db_mode: template\n', '{{MarkdownAIinput}}');
    assert.deepEqual([isTemplate(md), usesVerify(md)], [true, false]);
    const copy = contractMarkdown(md, { id: 'contract-1', sourceId: 'T1', title: 'T' });
    assert.deepEqual([isTemplate(copy), usesVerify(copy), mayFillDocument(copy, GUEST)], [false, false, true]);
});

test('the shared Verify CSS Card has the same rules as the app', () => {
    const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
    const card = stripFrontmatter(read('static/samples/markdownai-verify-css.md'));
    const fields = read('src/lib/components/verify-fields.css').replaceAll('.verify-styled', '.markdown-verify');
    assert.equal(card.trim(), `${read('src/lib/components/markdown-verify.css').trimEnd()}\n\n${fields.trimEnd()}`);
});
