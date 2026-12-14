import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBookFrontmatter } from '../src/lib/book-frontmatter.ts';
import { renderSafeMarkdown, secretParts } from '../src/lib/secret-doc.ts';
import { decryptSecret, encryptSecret } from '../src/lib/server/secret-crypto.ts';

test('secret values round-trip and stay bound to their document and name', () => {
    const key = Buffer.alloc(32, 1).toString('base64');
    const stored = encryptSecret('p@ss', 'book:KEY', key);
    assert.ok(!stored.includes('p@ss'));
    assert.equal(decryptSecret(stored, 'book:KEY', key), 'p@ss');
    assert.throws(() => decryptSecret(stored, 'other:KEY', key));
});

test('secret fields are found outside code, and nothing in the text can run', () => {
    const md = '---\nsecret: true\n---\n$API_KEY:{{MarkdownAIsecret}}\n```\n$NOT:{{MarkdownAIsecret}}\n```';
    assert.equal(parseBookFrontmatter(md).secret, true);
    assert.deepEqual(secretParts(md).flatMap((p) => ('name' in p ? [p.name] : [])), ['API_KEY']);
    const html = renderSafeMarkdown('<script>x()</script>\n\n[a](javascript:x())');
    assert.ok(!html.includes('<script') && !html.includes('javascript:'));
});
