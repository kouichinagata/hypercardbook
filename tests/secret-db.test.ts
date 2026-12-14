import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBookFrontmatter } from '../src/lib/book-frontmatter.ts';
import { holdTags, isAllowedHost, isSecretName, renderSecretMarkdown, secretFields } from '../src/lib/secret-doc.ts';
import { hasConfirmFields, scanFields, setFieldInMarkdown } from '../src/lib/signature/fields.ts';
import { isTemplate } from '../src/lib/signature/contract.ts';
import { decryptSecret, encryptSecret } from '../src/lib/server/secret-crypto.ts';

test('secret values round-trip and stay bound to what they were saved with', () => {
    const key = Buffer.alloc(32, 1).toString('base64');
    const stored = encryptSecret('p@ss', 'book:KEY:grant', key);
    assert.ok(!stored.includes('p@ss'));
    assert.equal(decryptSecret(stored, 'book:KEY:grant', key), 'p@ss');
    assert.throws(() => decryptSecret(stored, 'book:KEY:changed', key));
});

test('a secret field is one of the MarkdownAI fields and keeps no value in the Markdown', () => {
    const md = '---\nsecret: true\nskill: s\nhosts: api.example.com, B.example.com\n---\n$api_key={{MarkdownAIsecret}}\n{{MarkdownAIinput}}\n```\n$NOT={{MarkdownAIsecret}}\n```';
    const fm = parseBookFrontmatter(md);
    assert.equal(fm.skill, 's');
    assert.deepEqual(fm.hosts, ['api.example.com', 'b.example.com']);
    assert.deepEqual([...secretFields(md)], [['api_key', false]]);
    assert.deepEqual(scanFields(md).map((f) => f.kind), ['secret', 'input']);
    assert.equal(setFieldInMarkdown(md, 0, 'x'), null);
    assert.equal(isTemplate(md), false);
});

test('a Confirm secret is a field of its own, keeps its marker, and wins when a name is written both ways', () => {
    const md = '$A={{MarkdownAIsecret}}\n$B={{MarkdownAIsecretConfirm}}\n$A={{MarkdownAIsecretConfirm}}\n$C={{MarkdownAIsecretConfirm=x}}';
    assert.deepEqual([...secretFields(md)], [['A', true], ['B', true]]);
    assert.equal(setFieldInMarkdown(md, 1, 'x'), null);
    assert.equal(hasConfirmFields(md), false);
});

test('a secret is written as in .env: $NAME=, and the name holds no other sign', () => {
    const names = (label: string) => [...secretFields(`${label}{{MarkdownAIsecret}}`).keys()];
    assert.deepEqual(names('$API_KEY='), ['API_KEY']);
    assert.deepEqual(names('| $API_KEY = '), ['API_KEY']);
    for (const label of ['$API_KEY:', '$A=B=', '$A-B=', '$1A=', '$A==', 'API_KEY=']) assert.deepEqual(names(label), []);
});

test('nothing in a secret document becomes a tag or a script link', () => {
    const html = renderSecretMarkdown(holdTags('<script>x()</script>\n\n[a](javascript:x())\n\n`<b>`\n\nvideo: javascript:x()\n\n<javascript:x()>'));
    assert.ok(!/<script|<b>|<iframe|href="javascript/i.test(html));
    assert.ok(html.includes('&lt;script'));
});

test('names that steer the interpreter and hosts that are not host names are refused', () => {
    assert.ok(isSecretName('OPENAI_API_KEY'));
    assert.ok(!isSecretName('NODE_OPTIONS') && !isSecretName('PATH') && !isSecretName('https_proxy'));
    assert.ok(isAllowedHost('api.openai.com') && isAllowedHost('*.example.com'));
    assert.ok(!isAllowedHost('*') && !isAllowedHost('example.com/x'));
});
